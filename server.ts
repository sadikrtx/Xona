import 'dotenv/config';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const MAX_HTML_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 6500;
const MAX_REDIRECTS = 3;

function isPrivateOrBlockedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) {
      return isPrivateOrBlockedIp(v4);
    }
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // Link-local fe80::/10
    }
    if (normalized.startsWith('ff')) return true; // Multicast
    return false;
  }

  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_PROTOCOL');
  }

  const host = parsed.hostname.trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('BLOCKED_HOST');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('BLOCKED_IP');
    }
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('DNS_FAILED');
  }

  if (!resolved.length) {
    throw new Error('DNS_FAILED');
  }

  for (const entry of resolved) {
    if (isPrivateOrBlockedIp(entry.address)) {
      throw new Error('BLOCKED_IP');
    }
  }

  return parsed;
}

function analyzeWidgetHtml(html: string, expectedWidgetKey?: string) {
  const foundSet = new Set<string>();
  const dataKeyRegex = /data-xona-key\s*=\s*["']([a-zA-Z0-9_-]{5,128})["']/gi;
  let match: RegExpExecArray | null;
  while ((match = dataKeyRegex.exec(html)) !== null) {
    if (match[1]) foundSet.add(match[1].trim());
  }

  const iframeKeyRegex = /\/widget\?(?:[^"'#\s]*&)?key=([a-zA-Z0-9_-]{5,128})/gi;
  while ((match = iframeKeyRegex.exec(html)) !== null) {
    if (match[1]) foundSet.add(match[1].trim());
  }

  const hasWidgetScript =
    /<script\b[^>]*src\s*=\s*["'][^"']*\/widget\.js(?:\?[^"']*)?["']/i.test(html);
  const hasWidgetIframeLink = /\/widget\?(?:[^"'#\s]*&)?key=/i.test(html);
  const foundKeys = Array.from(foundSet);
  const cleanExpected = (expectedWidgetKey || '').trim();
  const keyMatchesExpected = cleanExpected
    ? foundKeys.includes(cleanExpected)
    : foundKeys.length > 0;

  const detected =
    (hasWidgetScript && foundKeys.length > 0) ||
    (cleanExpected ? keyMatchesExpected : foundKeys.length > 0);

  return {
    detected,
    keyMatchesExpected,
    foundKeys,
    hasWidgetScript,
    hasWidgetIframeLink,
  };
}

async function fetchExternalHtmlSafely(startUrl: string): Promise<{ finalUrl: string; html: string; status: number }> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'XonaInstallChecker/1.0 (+https://xona.bd)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          throw new Error('TOO_MANY_REDIRECTS');
        }
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const text = (await res.text()).slice(0, MAX_HTML_BYTES);
        return { finalUrl: safeUrl.toString(), html: text, status: res.status };
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          chunks.push(value);
          if (total >= MAX_HTML_BYTES) {
            await reader.cancel().catch(() => undefined);
            break;
          }
        }
      }
      const html = Buffer.concat(chunks).toString('utf8').slice(0, MAX_HTML_BYTES);
      return { finalUrl: safeUrl.toString(), html, status: res.status };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('TOO_MANY_REDIRECTS');
}

function isSameOriginTestPageRequest(rawUrl: string, reqHostHeader?: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed === '/widget-test.html') return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname !== '/widget-test.html') return false;
    const targetHost = parsed.host.toLowerCase();
    const reqHost = (reqHostHeader || '').trim().toLowerCase();
    return Boolean(reqHost && targetHost === reqHost);
  } catch {
    return false;
  }
}

function buildContentSecurityPolicy(frameAncestors: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "connect-src 'self' https: wss:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}

async function startServer() {
  const app = express();
  app.use((req, res, next) => {
    const isEmbeddableWidget =
      req.path === '/widget' || req.path.startsWith('/widget/') || req.path === '/widget.js';
    const reqHost = (req.get('host') || '').toLowerCase();
    const isAiStudioPreview =
      !IS_PRODUCTION ||
      reqHost.endsWith('.run.app') ||
      reqHost.includes('localhost') ||
      reqHost.includes('127.0.0.1');

    const frameAncestors = isEmbeddableWidget
      ? '*'
      : isAiStudioPreview
        ? "'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.run.app"
        : "'none'";

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    res.setHeader('Content-Security-Policy', buildContentSecurityPolicy(frameAncestors));
    if (!isEmbeddableWidget && !isAiStudioPreview) {
      res.setHeader('X-Frame-Options', 'DENY');
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  app.post('/api/check-widget', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const expectedWidgetKey =
      typeof req.body?.expectedWidgetKey === 'string'
        ? req.body.expectedWidgetKey.trim().slice(0, 128)
        : '';

    if (!rawUrl || rawUrl.length > 500) {
      res.status(400).json({
        ok: false,
        message: 'সঠিক ওয়েবসাইটের https:// ঠিকানা দিন।',
      });
      return;
    }

    try {
      // Handle local test fixture /widget-test.html safely from disk without loopback HTTP request
      if (isSameOriginTestPageRequest(rawUrl, req.get('host'))) {
        const testHtmlPath = path.resolve(process.cwd(), 'public', 'widget-test.html');
        const html = await fs.readFile(testHtmlPath, 'utf8');
        const check = analyzeWidgetHtml(html, expectedWidgetKey);
        res.json({
          ok: true,
          isTestFixture: true,
          finalUrl: '/widget-test.html',
          httpStatus: 200,
          ...check,
          message: check.keyMatchesExpected
            ? 'উইজেট স্ক্রিপ্ট ও আপনার key সঠিকভাবে শনাক্ত হয়েছে।'
            : check.detected
              ? `টেস্ট পেজে উইজেট স্ক্রিপ্ট পাওয়া গেছে (key: ${check.foundKeys[0] || 'demo'})।`
              : 'টেস্ট পেজে Xona উইজেট স্ক্রিপ্ট পাওয়া যায়নি।',
        });
        return;
      }

      const normalizedInput =
        rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
          ? rawUrl
          : `https://${rawUrl}`;

      const { finalUrl, html, status } = await fetchExternalHtmlSafely(normalizedInput);
      const check = analyzeWidgetHtml(html, expectedWidgetKey);

      if (status >= 400) {
        res.status(200).json({
          ok: true,
          finalUrl,
          httpStatus: status,
          ...check,
          message: `ওয়েবসাইট থেকে HTTP ${status} উত্তর এসেছে — HTML সম্পূর্ণ পাওয়া যায়নি।`,
        });
        return;
      }

      let message = 'ওয়েবসাইটে Xona উইজেট স্ক্রিপ্ট পাওয়া যায়নি।';
      if (check.detected && expectedWidgetKey && check.keyMatchesExpected) {
        message = 'দারুণ! আপনার ওয়েবসাইটে Xona উইজেট স্ক্রিপ্ট ও সঠিক key পাওয়া গেছে।';
      } else if (check.detected && expectedWidgetKey && !check.keyMatchesExpected) {
        message = `উইজেট স্ক্রিপ্ট পাওয়া গেছে, তবে ভিন্ন key (${check.foundKeys.join(', ')}) বসানো আছে। আপনার সঠিক key বসান।`;
      } else if (check.detected) {
        message = 'Xona উইজেট স্ক্রিপ্ট সফলভাবে শনাক্ত হয়েছে।';
      }

      res.json({
        ok: true,
        finalUrl,
        httpStatus: status,
        ...check,
        message,
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'FETCH_FAILED';
      const isValidation =
        code === 'INVALID_URL' ||
        code === 'INVALID_PROTOCOL' ||
        code === 'BLOCKED_HOST' ||
        code === 'BLOCKED_IP';

      const status = isValidation ? 400 : 502;
      const message =
        code === 'BLOCKED_HOST' || code === 'BLOCKED_IP'
          ? 'লোকাল বা প্রাইভেট নেটওয়ার্ক ঠিকানা যাচাই করা অনুমোদিত নয়। পাবলিক https:// ঠিকানা বা টেস্ট পেজ ব্যবহার করুন।'
          : code === 'INVALID_URL' || code === 'INVALID_PROTOCOL'
            ? 'সঠিক http:// বা https:// ওয়েবসাইট ঠিকানা লিখুন।'
            : code === 'DNS_FAILED'
              ? 'ডোমেইনটি খুঁজে পাওয়া যায়নি। বানান যাচাই করুন।'
              : 'ওয়েবসাইটটি লোড করা যায়নি বা সংযোগ সময় শেষ হয়েছে।';

      res.status(status).json({
        ok: false,
        code,
        message,
      });
    }
  });

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Xona server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
