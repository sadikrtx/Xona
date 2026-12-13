import {
  doc,
  runTransaction,
  serverTimestamp,
  type Firestore,
} from 'firebase/firestore';
import { UA, WebSocketInterface } from 'jssip';
import { getTimestampMs } from './staffUtils';
import type { OutboundLockRecord, SipSettingsRecord } from '../types/xona';

export const OUTBOUND_LOCK_STALE_MS = 30 * 60 * 1000;

export const PROVIDER_QUESTIONS_COPY_TEXT = `০৯৬ (096) IPTSP ব্রাউজার কলিং চালু করতে প্রোভাইডারের কাছে নিচের তথ্যগুলো লিখিতভাবে জেনে নিন:
১) SIP Username, SIP Password এবং SIP Server / Domain ঠিকানা কী?
২) WebSocket (WSS) URL (যেমন: wss://sip.provider.com:8089/ws) চালু আছে কি না?
৩) একই সাথে কয়টি কল করা যাবে (Channel সংখ্যা)?
৪) লোকাল ও মোবাইল নাম্বারে প্রতি মিনিট কল রেট কত?`;

export interface NormalizedPhoneResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * Validates and normalises Bangladeshi mobile phone numbers:
 * - Auto-normalises +8801XXXXXXXXX / 8801XXXXXXXXX / 008801XXXXXXXXX -> 01XXXXXXXXX
 * - Accepts valid 11-digit BD mobile format (01[3-9]XXXXXXXX)
 */
export function normalizeBdPhone(raw: string): NormalizedPhoneResult {
  const stripped = raw.trim().replace(/[\s\-().]/g, '');
  if (!stripped) {
    return { valid: false, normalized: '', error: 'মোবাইল নাম্বার লিখুন' };
  }

  let candidate = stripped;
  if (candidate.startsWith('+')) {
    candidate = candidate.slice(1);
  }
  if (candidate.startsWith('00880')) {
    candidate = `0${candidate.slice(5)}`;
  } else if (candidate.startsWith('880') && candidate.length === 13) {
    candidate = `0${candidate.slice(3)}`;
  }

  if (!/^\d+$/.test(candidate)) {
    return {
      valid: false,
      normalized: candidate,
      error: 'শুধু সংখ্যা ব্যবহার করে সঠিক নাম্বার দিন (01XXXXXXXXX)',
    };
  }

  if (!/^01[3-9]\d{8}$/.test(candidate)) {
    return {
      valid: false,
      normalized: candidate,
      error: 'সঠিক বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)',
    };
  }

  return { valid: true, normalized: candidate };
}

export function isValidWssUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('wss://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'wss:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isSipSoftphoneReady(
  sip: SipSettingsRecord | null | undefined,
): { ready: true } | { ready: false; reason: string } {
  if (!sip || !sip.sipNumber?.trim() || !sip.sipServer?.trim() || !sip.sipUsername?.trim()) {
    return {
      ready: false,
      reason: 'নাম্বার ট্যাব থেকে আগে আপনার 096 IPTSP নাম্বার ও SIP তথ্য সেভ করুন।',
    };
  }
  if (!sip.sipPassword?.trim()) {
    return {
      ready: false,
      reason: 'SIP পাসওয়ার্ড সেভ করা নেই। নাম্বার ট্যাব থেকে সেভ করুন।',
    };
  }
  if (!sip.wssUrl?.trim()) {
    return {
      ready: false,
      reason:
        'WSS ঠিকানা নেই — ব্রাউজার থেকে কল করার জন্য প্রোভাইডারের কাছে WebSocket SIP (wss://) চাইতে হবে।',
    };
  }
  if (!isValidWssUrl(sip.wssUrl)) {
    return {
      ready: false,
      reason: 'সঠিক wss:// ঠিকানা দিন (যেমন: wss://sip.example.com:8089/ws)।',
    };
  }
  return { ready: true };
}

export function extractSipHost(sipServer: string): { hostWithPort: string; domain: string } {
  const cleaned = sipServer.trim().replace(/^sip:/i, '').replace(/\/.*$/, '');
  const domain = cleaned.split(':')[0]?.trim() || cleaned;
  return { hostWithPort: cleaned, domain };
}

export function buildSipUri(username: string, sipServer: string): {
  uri: string;
  registrarServer: string;
} {
  const { hostWithPort, domain } = extractSipHost(sipServer);
  const cleanUser = username.trim();
  const uri = cleanUser.includes('@')
    ? cleanUser.startsWith('sip:')
      ? cleanUser
      : `sip:${cleanUser}`
    : `sip:${cleanUser}@${domain}`;
  const registrarServer = `sip:${hostWithPort}`;
  return { uri, registrarServer };
}

export function buildSipTargetUri(normalizedPhone: string, sipServer: string): string {
  const { domain } = extractSipHost(sipServer);
  const clean = normalizedPhone.trim().replace(/[^+\d]/g, '');
  return `sip:${clean}@${domain}`;
}

export type SipRegistrationTestCode =
  | 'registered'
  | 'auth_failed'
  | 'unreachable'
  | 'no_wss';

export interface SipRegistrationTestResult {
  ok: boolean;
  code: SipRegistrationTestCode;
  message: string;
  detail?: string;
}

export async function testSipWssRegistration(params: {
  wssUrl: string;
  sipServer: string;
  sipUsername: string;
  sipPassword: string;
  callerIdName?: string;
}): Promise<SipRegistrationTestResult> {
  const wssUrl = params.wssUrl.trim();
  if (!wssUrl) {
    return {
      ok: false,
      code: 'no_wss',
      message: 'WSS ঠিকানা নেই — প্রোভাইডারের কাছে WebSocket SIP চাইতে হবে',
    };
  }

  if (!isValidWssUrl(wssUrl)) {
    return {
      ok: false,
      code: 'no_wss',
      message: 'সঠিক wss:// ঠিকানা দিন — প্রোভাইডারের কাছে WebSocket SIP চাইতে হবে',
    };
  }

  if (!params.sipServer.trim() || !params.sipUsername.trim() || !params.sipPassword.trim()) {
    return {
      ok: false,
      code: 'auth_failed',
      message: 'SIP সার্ভার, ইউজারনেম ও পাসওয়ার্ড সঠিকভাবে দিন',
    };
  }

  return new Promise<SipRegistrationTestResult>((resolve) => {
    let settled = false;
    let ua: UA | null = null;
    let timeoutId: number | null = null;

    const finish = (result: SipRegistrationTestResult) => {
      if (settled) return;
      settled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (ua) {
        try {
          ua.stop();
        } catch {
          // Ignore cleanup errors
        }
        ua = null;
      }
      resolve(result);
    };

    try {
      const socket = new WebSocketInterface(wssUrl);
      const { uri, registrarServer } = buildSipUri(params.sipUsername, params.sipServer);

      ua = new UA({
        sockets: [socket],
        uri,
        password: params.sipPassword,
        registrar_server: registrarServer,
        display_name: params.callerIdName?.trim() || undefined,
        register: true,
        register_expires: 60,
        connection_recovery_min_interval: 60,
        connection_recovery_max_interval: 60,
      });

      ua.on('registered', () => {
        finish({
          ok: true,
          code: 'registered',
          message: 'নিবন্ধন সফল',
        });
      });

      ua.on('registrationFailed', (evt) => {
        const statusCode = evt?.response?.status_code;
        const cause = typeof evt?.cause === 'string' ? evt.cause : '';
        const lower = cause.toLowerCase();

        if (
          statusCode === 401 ||
          statusCode === 403 ||
          statusCode === 407 ||
          lower.includes('authentication') ||
          lower.includes('forbidden')
        ) {
          finish({
            ok: false,
            code: 'auth_failed',
            message: 'পাসওয়ার্ড মেলেনি',
            detail: cause || (statusCode ? `SIP ${statusCode}` : undefined),
          });
          return;
        }

        finish({
          ok: false,
          code: 'unreachable',
          message: 'সার্ভারে পৌঁছানো যাচ্ছে না',
          detail: cause || (statusCode ? `SIP ${statusCode}` : undefined),
        });
      });

      ua.on('disconnected', (evt) => {
        if (!settled && evt?.error) {
          finish({
            ok: false,
            code: 'unreachable',
            message: 'সার্ভারে পৌঁছানো যাচ্ছে না',
            detail: evt.reason || undefined,
          });
        }
      });

      timeoutId = window.setTimeout(() => {
        finish({
          ok: false,
          code: 'unreachable',
          message: 'সার্ভারে পৌঁছানো যাচ্ছে না',
        });
      }, 12_000);

      ua.start();
    } catch {
      finish({
        ok: false,
        code: 'unreachable',
        message: 'সার্ভারে পৌঁছানো যাচ্ছে না',
      });
    }
  });
}

export function mapSipFailureCauseToBangla(cause?: string, statusCode?: number): string {
  const c = (cause || '').toLowerCase();

  if (statusCode === 486 || statusCode === 600 || c.includes('busy')) {
    return 'লাইনে ব্যস্ত';
  }
  if (
    statusCode === 480 ||
    statusCode === 408 ||
    c.includes('unavailable') ||
    c.includes('timeout') ||
    c.includes('no answer')
  ) {
    return 'উত্তর মেলেনি';
  }
  if (statusCode === 603 || c.includes('rejected') || c.includes('declin')) {
    return 'কল কেটে দেওয়া হয়েছে';
  }
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 407 ||
    c.includes('auth') ||
    c.includes('forbidden')
  ) {
    return 'SIP পাসওয়ার্ড বা অনুমতি মেলেনি';
  }
  if (
    statusCode === 404 ||
    statusCode === 484 ||
    c.includes('not found') ||
    c.includes('address incomplete')
  ) {
    return 'নাম্বারটি পাওয়া যায়নি বা সঠিক নয়';
  }
  if (c.includes('connection') || c.includes('websocket') || c.includes('network')) {
    return 'সার্ভারে পৌঁছানো যাচ্ছে না';
  }
  if (c.includes('canceled') || c.includes('terminated') || c.includes('bye')) {
    return 'কল শেষ হয়েছে';
  }
  if (c.includes('usermedia') || c.includes('webrtc')) {
    return 'অডিও বা মাইক্রোফোন সংযোগ ব্যর্থ হয়েছে';
  }

  return statusCode ? `সংযোগ ব্যর্থ (SIP ${statusCode})` : 'কল সংযোগ ব্যর্থ হয়েছে';
}

export function mapSipFailureToRecordStatus(
  cause?: string,
  statusCode?: number,
): 'busy' | 'no-answer' | 'failed' {
  const c = (cause || '').toLowerCase();
  if (statusCode === 486 || statusCode === 600 || c.includes('busy')) {
    return 'busy';
  }
  if (
    statusCode === 480 ||
    statusCode === 408 ||
    statusCode === 603 ||
    c.includes('unavailable') ||
    c.includes('timeout') ||
    c.includes('rejected') ||
    c.includes('canceled')
  ) {
    return 'no-answer';
  }
  return 'failed';
}

export function isOutboundLockActive(
  lock: Pick<OutboundLockRecord, 'startedAt'>,
  nowMs: number = Date.now(),
): boolean {
  const startedMs = getTimestampMs(lock.startedAt);
  if (startedMs <= 0) return true;
  return nowMs - startedMs < OUTBOUND_LOCK_STALE_MS;
}

export type ClaimLockResult =
  | { ok: true }
  | { ok: false; lockedByName: string };

export async function claimOutboundLockTx(
  firestore: Firestore,
  tenantId: string,
  normalizedPhone: string,
  staffId: string,
  staffName: string,
  mode: 'staff' | 'ai' | 'sim',
  nowMs: number = Date.now(),
): Promise<ClaimLockResult> {
  const lockRef = doc(firestore, 'tenants', tenantId, 'outboundLocks', normalizedPhone);

  return runTransaction(firestore, async (tx) => {
    const snap = await tx.get(lockRef);
    if (snap.exists()) {
      const existing = snap.data() as OutboundLockRecord;
      if (existing.staffId !== staffId && isOutboundLockActive(existing, nowMs)) {
        return {
          ok: false,
          lockedByName: existing.staffName?.trim() || 'অন্য স্টাফ',
        };
      }
    }

    tx.set(lockRef, {
      phone: normalizedPhone,
      staffId,
      staffName: staffName.trim() || 'স্টাফ',
      mode,
      startedAt: serverTimestamp(),
    });

    return { ok: true };
  });
}

export async function releaseOutboundLockTx(
  firestore: Firestore,
  tenantId: string,
  normalizedPhone: string,
  staffId: string,
  isOwner: boolean,
): Promise<void> {
  const lockRef = doc(firestore, 'tenants', tenantId, 'outboundLocks', normalizedPhone);

  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(lockRef);
    if (!snap.exists()) return;
    const data = snap.data() as OutboundLockRecord;
    if (data.staffId === staffId || isOwner) {
      tx.delete(lockRef);
    }
  });
}

export function checkChannelCapacity(
  activeLocks: OutboundLockRecord[],
  channelCount: number,
  myStaffId?: string,
  myTargetPhone?: string,
  nowMs: number = Date.now(),
): { available: boolean; activeCount: number; maxChannels: number } {
  const safeMax = Math.max(1, Math.trunc(channelCount || 1));
  const currentActive = activeLocks.filter((lock) => {
    if (!isOutboundLockActive(lock, nowMs)) return false;
    // Don't double-count our own pre-existing stale lock for the same target phone
    if (myStaffId && myTargetPhone && lock.staffId === myStaffId && lock.phone === myTargetPhone) {
      return false;
    }
    return true;
  });

  return {
    available: currentActive.length < safeMax,
    activeCount: currentActive.length,
    maxChannels: safeMax,
  };
}
