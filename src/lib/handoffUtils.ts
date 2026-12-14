import type { TranscriptEntry } from './geminiLiveSession';
import type { TenantOfficeHours, WeekdayKey } from '../types/xona';

export const RTC_CONFIGURATION: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export const WEBRTC_CONNECT_TIMEOUT_MS = 15_000;
export const HANDOFF_POLL_INTERVAL_MS = 1_000;

export interface OfficeHoursEvaluation {
  isOpen: boolean;
  isConfigured: boolean;
  label: string;
  detail: string;
  openTime: string;
  closeTime: string;
  holidays: WeekdayKey[];
  currentWeekday: WeekdayKey;
}

const WEEKDAY_MAP: Record<string, WeekdayKey> = {
  Sat: 'sat',
  Sun: 'sun',
  Mon: 'mon',
  Tue: 'tue',
  Wed: 'wed',
  Thu: 'thu',
  Fri: 'fri',
};

function parseHmToMinutes(hm: string | undefined, fallbackMinutes: number): number {
  if (!hm || typeof hm !== 'string') return fallbackMinutes;
  const match = hm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallbackMinutes;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallbackMinutes;
  }
  return hh * 60 + mm;
}

function getDhakaWeekdayAndMinutes(date: Date): {
  weekday: WeekdayKey;
  minutesSinceMidnight: number;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const weekdayRaw = parts.find((p) => p.type === 'weekday')?.value ?? '';
    const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minuteRaw = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

    const safeHour = hourRaw === 24 ? 0 : hourRaw;
    const weekday = WEEKDAY_MAP[weekdayRaw] ?? 'sat';
    return {
      weekday,
      minutesSinceMidnight: safeHour * 60 + minuteRaw,
    };
  } catch {
    const days: WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    return {
      weekday: days[date.getDay()] ?? 'sat',
      minutesSinceMidnight: date.getHours() * 60 + date.getMinutes(),
    };
  }
}

export function evaluateOfficeHours(
  officeHours?: TenantOfficeHours | null,
  nowDate: Date = new Date(),
): OfficeHoursEvaluation {
  const isConfigured = Boolean(
    officeHours &&
      (officeHours.openTime ||
        officeHours.closeTime ||
        Array.isArray(officeHours.holidays)),
  );
  const openTime = officeHours?.openTime?.trim() || '09:00';
  const closeTime = officeHours?.closeTime?.trim() || '21:00';
  const holidays: WeekdayKey[] = Array.isArray(officeHours?.holidays)
    ? officeHours.holidays
    : ['fri'];

  const { weekday, minutesSinceMidnight } = getDhakaWeekdayAndMinutes(nowDate);

  if (holidays.includes(weekday)) {
    return {
      isOpen: false,
      isConfigured,
      label: 'AI-only মোড',
      detail: 'আজ সাপ্তাহিক ছুটি — স্টাফ রিং বন্ধ, কলব্যাক টিকেট নেওয়া হবে',
      openTime,
      closeTime,
      holidays,
      currentWeekday: weekday,
    };
  }

  const openMinutes = parseHmToMinutes(openTime, 9 * 60);
  const closeMinutes = parseHmToMinutes(closeTime, 21 * 60);

  let withinHours = true;
  if (openMinutes < closeMinutes) {
    withinHours = minutesSinceMidnight >= openMinutes && minutesSinceMidnight < closeMinutes;
  } else if (openMinutes > closeMinutes) {
    // Overnight operating window
    withinHours = minutesSinceMidnight >= openMinutes || minutesSinceMidnight < closeMinutes;
  }

  if (!withinHours) {
    return {
      isOpen: false,
      isConfigured,
      label: 'AI-only মোড',
      detail: `অফিস সময় (${openTime}–${closeTime}) শেষ — কলব্যাক টিকেট নেওয়া হবে`,
      openTime,
      closeTime,
      holidays,
      currentWeekday: weekday,
    };
  }

  return {
    isOpen: true,
    isConfigured,
    label: 'অফিস সময়',
    detail: `স্টাফ রিং চালু (${openTime}–${closeTime})`,
    openTime,
    closeTime,
    holidays,
    currentWeekday: weekday,
  };
}

export function safeParseRtcJson<T>(raw: unknown): T | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

export function buildSummaryFromTranscript(
  entries: Pick<TranscriptEntry, 'speaker' | 'text'>[],
  businessName?: string,
): string {
  const recent = entries
    .filter((e) => e.speaker === 'customer' || e.speaker === 'ai')
    .slice(-6)
    .map((e) => `${e.speaker === 'customer' ? 'কাস্টমার' : 'AI'}: ${e.text.trim()}`)
    .filter((line) => line.length > 0);

  if (recent.length > 0) {
    return recent.join(' | ').slice(0, 600);
  }
  return businessName
    ? `${businessName}-এর কাস্টমার সরাসরি স্টাফের সাথে কথা বলতে চেয়েছেন।`
    : 'কাস্টমার সরাসরি স্টাফের সাথে কথা বলতে চেয়েছেন।';
}

export function extractPhoneFromTranscript(
  entries: Pick<TranscriptEntry, 'speaker' | 'text'>[],
): string | null {
  const customerTexts = entries
    .filter((e) => e.speaker === 'customer')
    .map((e) => e.text)
    .reverse();

  const allTexts = [...customerTexts, ...entries.map((e) => e.text).reverse()];
  for (const text of allTexts) {
    // Convert Bangla digits to ASCII digits before matching
    const ascii = text.replace(/[০-৯]/g, (d) =>
      String('০১২৩৪৫৬৭৮৯'.indexOf(d)),
    );
    const cleaned = ascii.replace(/[\s()-]+/g, '');
    const match = cleaned.match(/(?:\+?88)?(01[3-9]\d{8})/);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}

export interface WorkerHandoffCreateResponse {
  ok: boolean;
  callId?: string;
  status?: string;
  officeClosed?: boolean;
  code?: string;
  message?: string;
}

export interface WorkerHandoffStatusResponse {
  ok: boolean;
  status?: 'ringing' | 'answered' | 'missed' | 'ended';
  answeredByName?: string | null;
  staffAnswer?: string | null;
  staffIce?: string[];
  message?: string;
}

export interface WorkerCallbackCreateResponse {
  ok: boolean;
  ticketId?: string;
  message?: string;
}

export async function requestWorkerHandoff(
  workerUrl: string,
  payload: {
    sessionReceipt: string;
    summary: string;
    reason?: string;
    customerName?: string;
    customerPhone?: string;
    orderId?: string;
    transcript?: string;
  },
): Promise<WorkerHandoffCreateResponse> {
  const base = workerUrl.trim().replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(`${base}/v1/handoff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as WorkerHandoffCreateResponse;
    return {
      ok: Boolean(res.ok && data?.ok),
      callId: data?.callId,
      status: data?.status,
      officeClosed: data?.officeClosed,
      code: data?.code,
      message: data?.message,
    };
  } catch {
    return { ok: false, message: 'সার্ভারে সংযোগ করা যায়নি' };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function sendWorkerHandoffSignal(
  workerUrl: string,
  payload: {
    sessionReceipt: string;
    type: 'offer' | 'ice' | 'end';
    data?: string;
  },
  keepalive = false,
): Promise<{ ok: boolean; message?: string }> {
  const base = workerUrl.trim().replace(/\/+$/, '');
  if (!base || !payload.sessionReceipt) return { ok: false };

  try {
    const res = await fetch(`${base}/v1/handoff/signal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive,
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    return { ok: Boolean(res.ok && json?.ok !== false), message: json?.message };
  } catch {
    return { ok: false };
  }
}

export async function pollWorkerHandoffStatus(
  workerUrl: string,
  sessionReceipt: string,
): Promise<WorkerHandoffStatusResponse> {
  const base = workerUrl.trim().replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8_000);

  try {
    const res = await fetch(`${base}/v1/handoff/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionReceipt }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as WorkerHandoffStatusResponse;
    return {
      ok: Boolean(res.ok && data?.ok),
      status: data?.status,
      answeredByName: data?.answeredByName ?? null,
      staffAnswer: data?.staffAnswer ?? null,
      staffIce: Array.isArray(data?.staffIce) ? data.staffIce : [],
      message: data?.message,
    };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function createWorkerCallbackTicket(
  workerUrl: string,
  payload: {
    sessionReceipt: string;
    customerName?: string;
    customerPhone: string;
    reason?: string;
    summary?: string;
  },
): Promise<WorkerCallbackCreateResponse> {
  const base = workerUrl.trim().replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);

  try {
    const res = await fetch(`${base}/v1/callback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as WorkerCallbackCreateResponse;
    return {
      ok: Boolean(res.ok && data?.ok),
      ticketId: data?.ticketId,
      message: data?.message,
    };
  } catch {
    return { ok: false, message: 'কলব্যাক তথ্য সংরক্ষণ করা যায়নি' };
  }
}
