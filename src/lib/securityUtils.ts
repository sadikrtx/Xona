import type {
  TenantAbuseSettings,
  TenantCallRecord,
  TenantSecuritySettings,
} from '../types/xona';
import { getLocalDateKey } from './campaignUtils';
import { parseDateValue } from './callHistoryUtils';

/* ---------- Constants & Defaults ---------- */

export const DEFAULT_TRIAL_MINUTES = 5;
export const OWNER_BOOTSTRAP_ADMIN_EMAIL = 'muktasadik8@gmail.com';
export const DEFAULT_SESSION_IDLE_MINUTES = 60;
export const MIN_SESSION_IDLE_MINUTES = 5;
export const MAX_SESSION_IDLE_MINUTES = 1440;

export const DEFAULT_ABUSE_SETTINGS: TenantAbuseSettings = {
  widgetRateLimitPerMinute: 6,
  maxCallDurationMinutes: 10,
  dailyMinuteCap: 0, // 0 means unlimited
  blockedPhones: [],
  blockedOrigins: [],
};

export const DEFAULT_SECURITY_SETTINGS: TenantSecuritySettings = {
  totpEnabled: false,
  sessionIdleMinutes: DEFAULT_SESSION_IDLE_MINUTES,
};

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/* ---------- Brute-Force Login Lockout ---------- */

export interface LockoutRecord {
  failures: number;
  lockUntilMs: number;
  lastAttemptMs: number;
}

export interface LockoutState {
  locked: boolean;
  remainingSeconds: number;
  failures: number;
  lockUntilMs: number;
}

const LOCKOUT_KEY_PREFIX = 'xona-login-lockout:';

function normalizeLockKey(scope: 'merchant' | 'admin', identifier?: string): string {
  const cleanId = (identifier || 'global').trim().toLowerCase().slice(0, 120) || 'global';
  return `${LOCKOUT_KEY_PREFIX}${scope}:${cleanId}`;
}

export function computeLockoutCooldownSeconds(failures: number): number {
  if (failures < 5) return 0;
  // 5-7 failures: 60s, 8-9: 180s, 10+: 300s (5 minutes)
  if (failures <= 7) return 60;
  if (failures <= 9) return 180;
  return 300;
}

export function getLockoutState(
  scope: 'merchant' | 'admin',
  identifier?: string,
  nowMs = Date.now(),
): LockoutState {
  if (typeof window === 'undefined') {
    return { locked: false, remainingSeconds: 0, failures: 0, lockUntilMs: 0 };
  }
  const key = normalizeLockKey(scope, identifier);
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { locked: false, remainingSeconds: 0, failures: 0, lockUntilMs: 0 };
    const parsed = JSON.parse(raw) as Partial<LockoutRecord>;
    const failures = typeof parsed.failures === 'number' ? Math.max(0, parsed.failures) : 0;
    const lockUntilMs = typeof parsed.lockUntilMs === 'number' ? parsed.lockUntilMs : 0;
    const remainingMs = Math.max(0, lockUntilMs - nowMs);
    return {
      locked: remainingMs > 0,
      remainingSeconds: Math.ceil(remainingMs / 1000),
      failures,
      lockUntilMs,
    };
  } catch {
    return { locked: false, remainingSeconds: 0, failures: 0, lockUntilMs: 0 };
  }
}

export function recordLoginFailure(
  scope: 'merchant' | 'admin',
  identifier?: string,
  nowMs = Date.now(),
): LockoutState {
  const prev = getLockoutState(scope, identifier, nowMs);
  const failures = prev.failures + 1;
  const cooldownSec = computeLockoutCooldownSeconds(failures);
  const lockUntilMs = cooldownSec > 0 ? nowMs + cooldownSec * 1000 : 0;

  if (typeof window !== 'undefined') {
    const key = normalizeLockKey(scope, identifier);
    try {
      const payload: LockoutRecord = {
        failures,
        lockUntilMs,
        lastAttemptMs: nowMs,
      };
      window.localStorage.setItem(key, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }

  return {
    locked: cooldownSec > 0,
    remainingSeconds: cooldownSec,
    failures,
    lockUntilMs,
  };
}

export function clearLoginFailures(scope: 'merchant' | 'admin', identifier?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(normalizeLockKey(scope, identifier));
    if (identifier) {
      window.localStorage.removeItem(normalizeLockKey(scope, 'global'));
    }
  } catch {
    // Ignore storage unavailability
  }
}

/* ---------- RFC 6238 Web Crypto TOTP & Backup Codes ---------- */

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, '');
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error('অবৈধ Base32 সিক্রেট কী');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export function generateBase32Secret(byteLength = 20): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return encodeBase32(bytes);
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountEmail: string;
  secretBase32: string;
}): string {
  const issuer = params.issuer.trim() || 'Xona';
  const account = params.accountEmail.trim() || 'user';
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export async function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
): Promise<string> {
  const keyBytes = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / TOTP_PERIOD_SECONDS);

  const counterBuffer = new ArrayBuffer(8);
  const view = new DataView(counterBuffer);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);

  const rawKey = new Uint8Array(keyBytes.length);
  rawKey.set(keyBytes);

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', cryptoKey, counterBuffer));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);

  const otp = binCode % 10 ** TOTP_DIGITS;
  return String(otp).padStart(TOTP_DIGITS, '0');
}

export async function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  timestampMs = Date.now(),
  windowSteps = 1,
): Promise<boolean> {
  const normalized = candidateCode.replace(/[\s-]+/g, '').trim();
  if (!/^\d{6}$/.test(normalized)) return false;

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const checkMs = timestampMs + delta * TOTP_PERIOD_SECONDS * 1000;
    const expected = await generateTotpCode(secretBase32, checkMs);
    if (expected === normalized) {
      return true;
    }
  }
  return false;
}

export function generateBackupCodes(count = 6): string[] {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const buf = new Uint8Array(8);
    globalThis.crypto.getRandomValues(buf);
    let raw = '';
    for (let j = 0; j < 8; j++) {
      raw += alphabet[buf[j] % alphabet.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export async function hashSecretCode(code: string): Promise<string> {
  const normalized = code.trim().toUpperCase().replace(/[\s-]+/g, '');
  const bytes = new TextEncoder().encode(normalized);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/* ---------- Export Sanitization & Backup Diff ---------- */

const SECRET_KEY_PATTERN =
  /^(?:sipPassword|secretValue|apiKey|hashedBackupCodes|totpSecret|privateKey|fcmToken|paymentSessionId|secret|password|token|webhookSecret|storeKey|accessToken|refreshToken|authToken|clientSecret|apiSecret)$/i;

export function sanitizeForExport<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeForExport(item)) as unknown as T;
  }
  if (typeof input !== 'object') return input;

  // Handle Firestore Timestamp-like values safely
  const maybeTs = input as { toDate?: () => Date; seconds?: number };
  if (typeof maybeTs.toDate === 'function') {
    try {
      return maybeTs.toDate().toISOString() as unknown as T;
    } catch {
      return null as unknown as T;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(k)) continue;
    if (k === 'liveData' && v && typeof v === 'object') {
      const ld = { ...(v as Record<string, unknown>) };
      delete ld.apiKey;
      out[k] = sanitizeForExport(ld);
      continue;
    }
    if (k === 'mobileApp' && v && typeof v === 'object') {
      const ma = { ...(v as Record<string, unknown>) };
      delete ma.fcmToken;
      out[k] = sanitizeForExport(ma);
      continue;
    }
    out[k] = sanitizeForExport(v);
  }
  return out as T;
}

export interface BackupCollectionDiff {
  add: number;
  update: number;
  remove: number;
  unchanged: number;
}

export interface PlatformBackupBundle {
  schemaVersion: number;
  exportedAt: string;
  exportedByEmail?: string;
  settings: {
    site?: Record<string, unknown>;
    plans?: Record<string, unknown>;
    launch?: Record<string, unknown>;
    security?: Record<string, unknown>;
    payment?: Record<string, unknown>;
  };
  billingPlans: Array<Record<string, unknown> & { id: string }>;
  tenants: Array<Record<string, unknown> & { id: string }>;
}

export interface PlatformRestoreDiffSummary {
  plans: BackupCollectionDiff;
  tenants: BackupCollectionDiff;
  settingsKeysCount: number;
}

export function computeCollectionRestoreDiff(
  existingIds: string[],
  incomingIds: string[],
  mode: 'merge' | 'replace',
): BackupCollectionDiff {
  const existingSet = new Set(existingIds.filter(Boolean));
  const incomingSet = new Set(incomingIds.filter(Boolean));

  let add = 0;
  let update = 0;
  let remove = 0;

  for (const id of incomingSet) {
    if (existingSet.has(id)) {
      update += 1;
    } else {
      add += 1;
    }
  }

  if (mode === 'replace') {
    for (const id of existingSet) {
      if (!incomingSet.has(id)) {
        remove += 1;
      }
    }
  }

  return { add, update, remove, unchanged: 0 };
}

export function computePlatformRestoreDiff(params: {
  existingPlanIds: string[];
  existingTenantIds: string[];
  bundle: PlatformBackupBundle;
  mode: 'merge' | 'replace';
}): PlatformRestoreDiffSummary {
  const plans = computeCollectionRestoreDiff(
    params.existingPlanIds,
    params.bundle.billingPlans.map((p) => p.id),
    params.mode,
  );
  const tenants = computeCollectionRestoreDiff(
    params.existingTenantIds,
    params.bundle.tenants.map((t) => t.id),
    params.mode,
  );
  const settingsKeysCount = Object.values(params.bundle.settings || {}).filter(
    (entry) => entry && typeof entry === 'object' && Object.keys(entry).length > 0,
  ).length;
  return { plans, tenants, settingsKeysCount };
}

export function validatePlatformBackupBundle(raw: unknown): PlatformBackupBundle {
  if (!raw || typeof raw !== 'object') {
    throw new Error('ফাইলটি বৈধ Xona ব্যাকআপ JSON নয়।');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.schemaVersion !== 'number' || !obj.settings || typeof obj.settings !== 'object') {
    throw new Error('ব্যাকআপ ফাইলে schemaVersion বা settings অংশ পাওয়া যায়নি।');
  }
  const billingPlans = Array.isArray(obj.billingPlans)
    ? obj.billingPlans.filter(
        (p): p is Record<string, unknown> & { id: string } =>
          Boolean(p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string'),
      )
    : [];
  const tenants = Array.isArray(obj.tenants)
    ? obj.tenants.filter(
        (t): t is Record<string, unknown> & { id: string } =>
          Boolean(t && typeof t === 'object' && typeof (t as { id?: unknown }).id === 'string'),
      )
    : [];

  return {
    schemaVersion: obj.schemaVersion,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    exportedByEmail: typeof obj.exportedByEmail === 'string' ? obj.exportedByEmail : undefined,
    settings: sanitizeForExport(obj.settings as PlatformBackupBundle['settings']),
    billingPlans: sanitizeForExport(billingPlans),
    tenants: sanitizeForExport(tenants),
  };
}

export function triggerJsonDownload(filename: string, payload: unknown): void {
  const json = JSON.stringify(sanitizeForExport(payload), null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Abuse & Cost Protection Helpers ---------- */

export function normalizeAbuseSettings(
  raw?: Partial<TenantAbuseSettings> | null,
  defaults?: Partial<TenantAbuseSettings>,
): TenantAbuseSettings {
  const defRate = defaults?.widgetRateLimitPerMinute ?? DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute;
  const defDur = defaults?.maxCallDurationMinutes ?? DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes;
  const defDaily = defaults?.dailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap;

  const rate = Number(raw?.widgetRateLimitPerMinute);
  const dur = Number(raw?.maxCallDurationMinutes);
  const daily = Number(raw?.dailyMinuteCap);

  const blockedPhones = Array.isArray(raw?.blockedPhones)
    ? Array.from(
        new Set(
          raw.blockedPhones
            .map((p) => (typeof p === 'string' ? p.trim().slice(0, 40) : ''))
            .filter(Boolean),
        ),
      ).slice(0, 200)
    : [];

  const blockedOrigins = Array.isArray(raw?.blockedOrigins)
    ? Array.from(
        new Set(
          raw.blockedOrigins
            .map((o) => (typeof o === 'string' ? o.trim().toLowerCase().slice(0, 180) : ''))
            .filter(Boolean),
        ),
      ).slice(0, 100)
    : [];

  return {
    widgetRateLimitPerMinute:
      Number.isFinite(rate) && rate >= 1 && rate <= 60 ? Math.round(rate) : defRate,
    maxCallDurationMinutes:
      Number.isFinite(dur) && dur >= 1 && dur <= 60 ? Math.round(dur) : defDur,
    dailyMinuteCap: Number.isFinite(daily) && daily >= 0 && daily <= 100000 ? Math.round(daily) : defDaily,
    blockedPhones,
    blockedOrigins,
  };
}

export function normalizePhoneComparable(phone?: string | null): string {
  const digits = (phone || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('880') && digits.length === 13) return `0${digits.slice(3)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  return digits;
}

export function isPhoneBlocked(phone: string, blockedPhones?: string[] | null): boolean {
  if (!Array.isArray(blockedPhones) || blockedPhones.length === 0) return false;
  const target = normalizePhoneComparable(phone);
  if (!target) return false;
  return blockedPhones.some((entry) => normalizePhoneComparable(entry) === target);
}

export function isOriginBlocked(origin: string, blockedOrigins?: string[] | null): boolean {
  if (!origin || !Array.isArray(blockedOrigins) || blockedOrigins.length === 0) return false;
  const cleanOrigin = origin.trim().toLowerCase().replace(/\/+$/, '');
  let hostname = cleanOrigin;
  try {
    if (cleanOrigin.includes('://')) {
      hostname = new URL(cleanOrigin).hostname.toLowerCase();
    }
  } catch {
    hostname = cleanOrigin;
  }
  return blockedOrigins.some((entry) => {
    const rule = entry.trim().toLowerCase().replace(/\/+$/, '');
    if (!rule) return false;
    return cleanOrigin === rule || hostname === rule || hostname.endsWith(`.${rule}`);
  });
}

const WIDGET_RATE_PREFIX = 'xona-widget-rl:';

export function checkWidgetCallRateLimit(
  widgetKey: string,
  limitPerMinute: number,
  nowMs = Date.now(),
): { allowed: boolean; retryAfterSeconds: number; countInWindow: number } {
  const safeLimit = Math.max(1, Math.min(60, Math.round(limitPerMinute || 6)));
  if (typeof window === 'undefined' || !widgetKey) {
    return { allowed: true, retryAfterSeconds: 0, countInWindow: 0 };
  }
  const storageKey = `${WIDGET_RATE_PREFIX}${widgetKey}`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    const prev: number[] = raw ? (JSON.parse(raw) as number[]).filter((n) => typeof n === 'number') : [];
    const recent = prev.filter((ts) => nowMs - ts < 60_000);
    if (recent.length >= safeLimit) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((60_000 - (nowMs - oldest)) / 1000));
      return { allowed: false, retryAfterSeconds, countInWindow: recent.length };
    }
    return { allowed: true, retryAfterSeconds: 0, countInWindow: recent.length };
  } catch {
    return { allowed: true, retryAfterSeconds: 0, countInWindow: 0 };
  }
}

export function recordWidgetCallAttempt(widgetKey: string, nowMs = Date.now()): void {
  if (typeof window === 'undefined' || !widgetKey) return;
  const storageKey = `${WIDGET_RATE_PREFIX}${widgetKey}`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    const prev: number[] = raw ? (JSON.parse(raw) as number[]).filter((n) => typeof n === 'number') : [];
    const next = prev.filter((ts) => nowMs - ts < 60_000);
    next.push(nowMs);
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Ignore storage unavailability
  }
}

export function resolveEffectiveDurationCapSeconds(
  tenantMaxCallDurationMinutes?: number | null,
  explicitMaxCapSeconds?: number | null,
): number | undefined {
  const tenantSec =
    typeof tenantMaxCallDurationMinutes === 'number' &&
    Number.isFinite(tenantMaxCallDurationMinutes) &&
    tenantMaxCallDurationMinutes > 0
      ? Math.round(tenantMaxCallDurationMinutes * 60)
      : undefined;

  const explicitSec =
    typeof explicitMaxCapSeconds === 'number' &&
    Number.isFinite(explicitMaxCapSeconds) &&
    explicitMaxCapSeconds > 0
      ? Math.round(explicitMaxCapSeconds)
      : undefined;

  if (tenantSec && explicitSec) return Math.min(tenantSec, explicitSec);
  return explicitSec ?? tenantSec;
}

export function computeTodayMinutesUsed(calls: TenantCallRecord[], nowDate = new Date()): number {
  const todayKey = getLocalDateKey(nowDate);
  let total = 0;
  for (const c of calls) {
    const dt = parseDateValue(c.startedAt) ?? parseDateValue(c.endedAt);
    if (!dt || getLocalDateKey(dt) !== todayKey) continue;
    if (typeof c.minutesUsed === 'number' && Number.isFinite(c.minutesUsed) && c.minutesUsed > 0) {
      total += c.minutesUsed;
    } else if (typeof c.durationSeconds === 'number' && c.durationSeconds > 0) {
      total += Math.ceil(c.durationSeconds / 60);
    }
  }
  return Math.round(total * 10) / 10;
}

export function validateSessionIdleMinutes(val: number): number {
  const n = Math.round(Number(val) || DEFAULT_SESSION_IDLE_MINUTES);
  return Math.max(MIN_SESSION_IDLE_MINUTES, Math.min(MAX_SESSION_IDLE_MINUTES, n));
}
