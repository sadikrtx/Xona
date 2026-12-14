import type { IntegrationEventKey, IntegrationProviderId } from '../types/xona';

export interface IntegrationProviderMeta {
  id: IntegrationProviderId;
  name: string;
  tagline: string;
  description: string;
  endpointLabel: string;
  endpointPlaceholder: string;
  storeDomainLabel?: string;
  storeDomainPlaceholder?: string;
  defaultEvents: IntegrationEventKey[];
  docsHint: string;
}

export const INTEGRATION_EVENT_OPTIONS: {
  key: IntegrationEventKey;
  label: string;
  description: string;
}[] = [
  {
    key: 'call.ended',
    label: 'কল শেষ হলে',
    description: 'AI বা স্টাফ কল শেষ হলে সারাংশ ও সময়কাল পাঠাবে',
  },
  {
    key: 'call.missed',
    label: 'কল মিস হলে',
    description: 'মিসড কল হলে তাৎক্ষণিক অ্যালার্ট পাঠাবে',
  },
  {
    key: 'callback.created',
    label: 'কলব্যাক টিকেট তৈরি হলে',
    description: 'নতুন কলব্যাক রিকোয়েস্ট যুক্ত হলে নোটিফাই করবে',
  },
  {
    key: 'order.confirmed',
    label: 'অর্ডার কনফার্ম হলে',
    description: 'কলে কাস্টমার অর্ডার নিশ্চিত করলে সিঙ্ক হবে',
  },
  {
    key: 'campaign.completed',
    label: 'ক্যাম্পেইন সম্পন্ন হলে',
    description: 'আউটবাউন্ড ক্যাম্পেইন শেষ হলে রিপোর্ট পাঠাবে',
  },
];

export const INTEGRATION_PROVIDERS: IntegrationProviderMeta[] = [
  {
    id: 'kenax',
    name: 'KenaX',
    tagline: 'ই-কমার্স ও অর্ডার অটোমেশন',
    description:
      'KenaX স্টোরের অর্ডার স্ট্যাটাস, কাস্টমার কল কনফার্মেশন এবং লাইভ স্টক সিঙ্ক করুন।',
    endpointLabel: 'KenaX ওয়েববুক URL',
    endpointPlaceholder: 'https://api.kenax.io/webhooks/xona-call',
    storeDomainLabel: 'KenaX স্টোর ডোমেইন / আইডি (ঐচ্ছিক)',
    storeDomainPlaceholder: 'myshop.kenax.io',
    defaultEvents: ['order.confirmed', 'call.ended', 'callback.created'],
    docsHint: 'Xona প্রতিটি রিকোয়েস্টে X-Xona-Signature হেডার পাঠাবে।',
  },
  {
    id: 'payverify',
    name: 'PayVerify',
    tagline: 'পেমেন্ট যাচাই ও কল ফলো-আপ',
    description:
      'PayVerify পেমেন্ট কনফার্মেশন এবং ইনভয়েস ভেরিফিকেশন ইভেন্ট আপনার সার্ভারে সিঙ্ক রাখুন।',
    endpointLabel: 'PayVerify কলব্যাক / সিঙ্ক URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/payverify/xona-sync',
    defaultEvents: ['order.confirmed', 'call.ended'],
    docsHint: 'মিনিট রিচার্জের PayVerify গেটওয়ে আলাদাভাবে সক্রিয় আছে; এটি আপনার ব্যবসায়িক ওয়েববুক সিঙ্ক।',
  },
  {
    id: 'wordpress',
    name: 'WordPress / WooCommerce',
    tagline: 'WooCommerce অর্ডার ও কাস্টমার সিঙ্ক',
    description:
      'WooCommerce REST এন্ডপয়েন্টে কল কনফার্মেশন, অর্ডার নোট এবং মিসড-কল ফলো-আপ পাঠান।',
    endpointLabel: 'WooCommerce ওয়েববুক URL',
    endpointPlaceholder: 'https://yourshop.com.bd/wp-json/xona/v1/events',
    storeDomainLabel: 'WordPress সাইট URL (ঐচ্ছিক)',
    storeDomainPlaceholder: 'https://yourshop.com.bd',
    defaultEvents: ['order.confirmed', 'call.ended', 'call.missed'],
    docsHint: 'WooCommerce REST API অথবা কাস্টম প্লাগইন হুকে JSON POST পাঠানো হবে।',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    tagline: 'Shopify স্টোর ও অর্ডার ফলো-আপ',
    description:
      'Shopify স্টোরের অর্ডার কনফার্মেশন কল, কাস্টমার ট্যাগ এবং কলব্যাক লগ সিঙ্ক করুন।',
    endpointLabel: 'Shopify অ্যাপ / ফ্লো ওয়েববুক URL',
    endpointPlaceholder: 'https://apps.yourshop.com.bd/shopify/xona-webhook',
    storeDomainLabel: 'Shopify স্টোর ডোমেইন',
    storeDomainPlaceholder: 'your-store.myshopify.com',
    defaultEvents: ['order.confirmed', 'call.ended', 'callback.created'],
    docsHint: 'Shopify Flow বা কাস্টম অ্যাপ এন্ডপয়েন্ট দিয়ে সুরক্ষিত HTTPS সিঙ্ক চালু করুন।',
  },
  {
    id: 'pathao',
    name: 'Pathao Courier',
    tagline: 'কনফার্মড অর্ডার সরাসরি পাঠাও পার্সেলে পাঠান',
    description:
      'AI বা স্টাফ কলে অর্ডার কনফার্ম হলেই আপনার Pathao ব্রিজ / মিডলওয়্যার ওয়েববুকে ঠিকানা, ফোন ও ক্যাশ-অন-ডেলিভারি তথ্য পাঠান।',
    endpointLabel: 'Pathao ওয়েববুক / ব্রিজ URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/courier/pathao-booking',
    storeDomainLabel: 'Pathao স্টোর আইডি (ঐচ্ছিক)',
    storeDomainPlaceholder: 'store_12345',
    defaultEvents: ['order.confirmed'],
    docsHint: 'সরাসরি পার্সেল বুকিংয়ের জন্য আপনার Pathao Merchant API ব্রিজ URL দিন।',
  },
  {
    id: 'steadfast',
    name: 'Steadfast Courier',
    tagline: 'অর্ডার কনফার্ম হলেই স্টেডফাস্ট এন্ট্রি',
    description:
      'Steadfast Courier পার্সেল এন্ট্রি এবং ডেলিভারি ট্র্যাকিং আপডেট সিঙ্ক করতে আপনার HTTPS ব্রিজ এন্ডপয়েন্ট সংযুক্ত করুন।',
    endpointLabel: 'Steadfast ব্রিজ / ওয়েববুক URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/courier/steadfast-entry',
    storeDomainLabel: 'Steadfast মার্চেন্ট কোড (ঐচ্ছিক)',
    storeDomainPlaceholder: 'SF-BD-001',
    defaultEvents: ['order.confirmed'],
    docsHint: 'কনফার্ম হওয়া অর্ডারের JSON পেলোড নিরাপদ সাইনিং হেডারসহ পাঠানো হবে।',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    tagline: 'মিসড কল ও অর্ডারে তাৎক্ষণিক WhatsApp মেসেজ',
    description:
      'WhatsApp Cloud API বা আপনার মেসেজিং গেটওয়ে এন্ডপয়েন্টের মাধ্যমে মিসড কল ফলো-আপ, লোকেশন ও অর্ডার কনফার্মেশন মেসেজ পাঠান।',
    endpointLabel: 'WhatsApp গেটওয়ে / ক্লাউড ব্রিজ URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/whatsapp/send-template',
    storeDomainLabel: 'WhatsApp বিজনেস নম্বর (ঐচ্ছিক)',
    storeDomainPlaceholder: '+8801XXXXXXXXX',
    defaultEvents: ['call.missed', 'order.confirmed', 'callback.created'],
    docsHint: 'আপনার WhatsApp Cloud API ব্রিজ বা n8n/Make এন্ডপয়েন্ট যুক্ত করে টেস্ট পিং করুন।',
  },
  {
    id: 'sms',
    name: 'বাল্ক SMS গেটওয়ে (BD)',
    tagline: 'SSL Wireless / BulkSMSBD / কাস্টম SMS',
    description:
      'মিসড কল, কলব্যাক টিকেট বা অর্ডার নিশ্চিত হলেই বাংলা/ইংরেজি SMS পাঠাতে আপনার SMS গেটওয়ে ব্রিজ URL যুক্ত করুন।',
    endpointLabel: 'SMS গেটওয়ে ওয়েববুক URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/sms/dispatch',
    storeDomainLabel: 'Sender ID / মাস্কিং নাম (ঐচ্ছিক)',
    storeDomainPlaceholder: 'YOURSHOP',
    defaultEvents: ['call.missed', 'order.confirmed'],
    docsHint: 'সকল রিকোয়েস্টে কাস্টমার ফোন, ইভেন্ট ও কল সারাংশ JSON আকারে পাঠানো হবে।',
  },
  {
    id: 'google_sheets',
    name: 'Google Sheets',
    tagline: 'প্রতিটি কল, লিড ও অর্ডার স্বয়ংক্রিয়ভাবে শিটে সেভ',
    description:
      'Google Apps Script Web App URL যুক্ত করে প্রতিটি কল সারাংশ, কলব্যাক ও কনফার্মড অর্ডার সরাসরি আপনার Google Sheet-এ সারি হিসেবে জমা রাখুন।',
    endpointLabel: 'Google Apps Script Web App URL',
    endpointPlaceholder: 'https://script.google.com/macros/s/AKfycb.../exec',
    storeDomainLabel: 'শিট ট্যাবের নাম (ঐচ্ছিক)',
    storeDomainPlaceholder: 'Xona_Calls_Log',
    defaultEvents: ['call.ended', 'order.confirmed', 'callback.created'],
    docsHint: 'Google Sheet → Extensions → Apps Script থেকে Deploy as Web App (Anyone) করে HTTPS URL বসান।',
  },
  {
    id: 'webhook',
    name: 'কাস্টম Webhook',
    tagline: 'যেকোনো ERP, CRM বা নিজস্ব সার্ভার',
    description:
      'আপনার নিজস্ব ব্যাকএন্ড, Zapier, Make বা n8n এন্ডপয়েন্টে রিয়েল-টাইম কল ইভেন্ট পাঠান।',
    endpointLabel: 'কাস্টম HTTPS এন্ডপয়েন্ট URL',
    endpointPlaceholder: 'https://api.yourbusiness.com.bd/xona/webhook',
    defaultEvents: ['call.ended', 'call.missed', 'callback.created', 'campaign.completed'],
    docsHint: 'কেবল HTTPS এন্ডপয়েন্ট অনুমোদিত; রিকোয়েস্টে সাইনিং সিক্রেট হেডার যুক্ত থাকবে।',
  },
];

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  // Block IPv6 link-local / unique-local literals
  if (host.includes(':')) {
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
  }

  const ipv4 = IPV4_PATTERN.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    const d = Number(ipv4[4]);
    if ([a, b, c, d].some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
      return true;
    }
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }

  return false;
}

/**
 * Strict SSRF-safe HTTPS validator for merchant webhooks and live-data endpoints.
 * Rejects non-HTTPS schemes, embedded credentials, localhost, RFC1918, and cloud metadata IPs.
 */
export function isSafeIntegrationHttpsUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    if (isPrivateOrBlockedHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function generateOneTimeApiKey(prefix = 'xona_live_'): {
  rawKey: string;
  keyPrefix: string;
  last4: string;
} {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20) || 'xona_live_';
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let body = '';
  for (let i = 0; i < bytes.length; i++) {
    body += alphabet[bytes[i] % alphabet.length];
  }
  const rawKey = `${cleanPrefix}${body}`;
  return {
    rawKey,
    keyPrefix: cleanPrefix,
    last4: body.slice(-4),
  };
}

export async function hashIntegrationSecret(rawSecret: string): Promise<string> {
  const normalized = rawSecret.trim();
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(hashBuffer);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic non-plaintext fingerprint (should not be hit in modern browser/Node 20+)
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

export function maskIntegrationSecret(
  prefix?: string | null,
  last4?: string | null,
): string {
  const safePrefix = (prefix || 'xona_live_').trim();
  const safeLast4 = (last4 || '••••').trim().slice(-4);
  return `${safePrefix}••••••••${safeLast4}`;
}

export function generateIntegrationDocId(prefix: 'key' | 'whlog'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function buildWebhookTestPayload(params: {
  tenantId: string;
  businessName: string;
  providerId: IntegrationProviderId;
}): {
  body: Record<string, unknown>;
  preview: string;
} {
  const body = {
    event: 'test.ping',
    provider: params.providerId,
    tenantId: params.tenantId,
    businessName: params.businessName,
    sentAt: new Date().toISOString(),
    sample: {
      callId: 'test_call_001',
      status: 'ended',
      durationSeconds: 42,
    },
  };
  return {
    body,
    preview: JSON.stringify(body).slice(0, 260),
  };
}

export function getProviderLabel(providerId: IntegrationProviderId | 'general'): string {
  if (providerId === 'general') return 'সকল API (সাধারণ)';
  const found = INTEGRATION_PROVIDERS.find((p) => p.id === providerId);
  return found ? found.name : providerId;
}

export function getEventLabel(event: IntegrationEventKey | 'test.ping'): string {
  if (event === 'test.ping') return 'টেস্ট পিং';
  const found = INTEGRATION_EVENT_OPTIONS.find((e) => e.key === event);
  return found ? found.label : event;
}
