import type { Timestamp } from 'firebase/firestore';
import type { IncomingCallRecord, TenantCallRecord } from '../types/xona';

export interface ParsedTranscriptTurn {
  id: string;
  speaker: 'customer' | 'ai' | 'other';
  text: string;
}

export interface CallDayGroup {
  dayKey: string;
  heading: string;
  isToday: boolean;
  isYesterday: boolean;
  calls: TenantCallRecord[];
}

export interface UnansweredQuestionGroup {
  question: string;
  count: number;
  latestDate: Date | null;
  latestMs: number;
  callIds: string[];
}

const BANGLA_WEEKDAYS_BY_DAY = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
];

const BANGLA_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

export function parseDateValue(value?: string | Timestamp | null): Date | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object' && typeof value.toDate === 'function') {
    const d = value.toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function getCallDate(call: TenantCallRecord): Date | null {
  return parseDateValue(call.startedAt) ?? parseDateValue(call.endedAt);
}

export function getCallTimestampMs(call: TenantCallRecord): number {
  const d = getCallDate(call);
  return d ? d.getTime() : 0;
}

export function formatBanglaWeekdayDate(date: Date | null): string {
  if (!date) return 'তারিখ অজানা';
  const weekday = BANGLA_WEEKDAYS_BY_DAY[date.getDay()] ?? '';
  const day = date.getDate();
  const month = BANGLA_MONTHS[date.getMonth()] ?? '';
  const year = date.getFullYear();
  return `${weekday}, ${day} ${month} ${year}`;
}

export function formatShortBanglaDate(date: Date | null): string {
  if (!date) return '—';
  const day = date.getDate();
  const month = BANGLA_MONTHS[date.getMonth()] ?? '';
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatCallTime(date: Date | null): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatDurationDigits(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatSourceLabel(source?: string, isTest?: boolean): string {
  const lower = (source || '').toLowerCase();
  if (isTest || lower === 'test') return 'টেস্ট রিং';
  if (lower === 'sip-outbound') return '০৯৬ আউটবাউন্ড · স্টাফ';
  if (lower === 'sip-ai-outbound') return '০৯৬ AI কল';
  if (lower === 'campaign') return 'ক্যাম্পেইন AI';
  if (lower && ['staff', 'ai-handoff', 'ring', 'handoff'].includes(lower)) {
    return 'স্টাফ কল';
  }
  if (!lower || lower === 'widget') return 'ওয়েবসাইট';
  if (lower === 'phone' || lower === '096') return '096 নাম্বার';
  if (lower === 'sim') return 'SIM';
  return source || 'ওয়েবসাইট';
}

export function mapIncomingCallToTenantCall(
  inc: IncomingCallRecord,
): TenantCallRecord | null {
  if (inc.status === 'ringing') return null;

  return {
    id: `ring_${inc.id}`,
    incomingCallId: inc.id,
    tenantId: inc.tenantId,
    source: inc.isTest ? 'test' : 'staff',
    direction: 'inbound',
    status: inc.status,
    startedAt: inc.createdAt ?? null,
    endedAt: inc.endedAt ?? null,
    durationSeconds: typeof inc.durationSeconds === 'number' ? inc.durationSeconds : 0,
    minutesUsed: 0,
    transcript: '',
    summary: inc.summary || '',
    unanswered: [],
    customerName: inc.customerName || 'কাস্টমার',
    customerPhone: inc.customerPhone ?? null,
    recordingUrl: null,
    answeredByName: inc.answeredByName ?? null,
    isTest: Boolean(inc.isTest),
  };
}

export function mergeCallTimelines(
  workerCalls: TenantCallRecord[],
  incomingCalls: IncomingCallRecord[],
): TenantCallRecord[] {
  const mappedRings: TenantCallRecord[] = [];
  for (const inc of incomingCalls) {
    const mapped = mapIncomingCallToTenantCall(inc);
    if (mapped) mappedRings.push(mapped);
  }
  return [...workerCalls, ...mappedRings].sort(
    (a, b) => getCallTimestampMs(b) - getCallTimestampMs(a),
  );
}

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function groupCallsByDay(calls: TenantCallRecord[]): CallDayGroup[] {
  const now = new Date();
  const todayKey = toLocalDayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = toLocalDayKey(yesterday);

  const map = new Map<string, CallDayGroup>();

  for (const call of calls) {
    const d = getCallDate(call);
    const key = d ? toLocalDayKey(d) : 'unknown';
    let group = map.get(key);
    if (!group) {
      const isToday = key === todayKey;
      const isYesterday = key === yesterdayKey;
      const fullLabel = formatBanglaWeekdayDate(d);
      const heading = isToday
        ? `আজ · ${fullLabel}`
        : isYesterday
          ? `গতকাল · ${fullLabel}`
          : fullLabel;

      group = {
        dayKey: key,
        heading,
        isToday,
        isYesterday,
        calls: [],
      };
      map.set(key, group);
    }
    group.calls.push(call);
  }

  return Array.from(map.values());
}

export function parseTranscriptLines(raw?: string | null): ParsedTranscriptTurn[] {
  if (!raw || !raw.trim()) return [];

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const turns: ParsedTranscriptTurn[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const customerMatch = line.match(/^(?:কাস্টমার|Customer|User)\s*[:：]\s*(.*)$/i);
    const aiMatch = line.match(/^(?:AI|এআই|Assistant|Bot)\s*[:：]\s*(.*)$/i);

    if (customerMatch) {
      const text = customerMatch[1].trim();
      if (text) {
        turns.push({ id: `t_${i}`, speaker: 'customer', text });
      }
    } else if (aiMatch) {
      const text = aiMatch[1].trim();
      if (text) {
        turns.push({ id: `t_${i}`, speaker: 'ai', text });
      }
    } else if (turns.length > 0) {
      turns[turns.length - 1].text = `${turns[turns.length - 1].text}\n${line}`;
    } else {
      turns.push({ id: `t_${i}`, speaker: 'other', text: line });
    }
  }

  return turns;
}

export function getSummaryFirstLine(summary?: string | null): string {
  if (!summary || !summary.trim()) return '';
  const first = summary
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0);
  return first || summary.trim();
}

/**
 * Purely decorative waveform silhouette per call ID (never implies playable audio).
 */
export function getDecorativeWaveformBars(seed: string, count = 18): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash = Math.imul(hash ^ (i + 17), 2246822519);
    const normalized = ((hash >>> 0) % 100) / 100;
    const envelope = Math.sin(((i + 0.5) / count) * Math.PI);
    const height = Math.round(6 + (normalized * 0.65 + envelope * 0.35) * 18);
    bars.push(height);
  }
  return bars;
}

export function aggregateUnansweredQuestions(
  calls: TenantCallRecord[],
): UnansweredQuestionGroup[] {
  const map = new Map<string, UnansweredQuestionGroup>();

  for (const call of calls) {
    const list = Array.isArray(call.unanswered) ? call.unanswered : [];
    const callDate = getCallDate(call);
    const callMs = callDate ? callDate.getTime() : 0;

    // Deduplicate within the same call first
    const seenInCall = new Set<string>();
    for (const rawQ of list) {
      if (typeof rawQ !== 'string') continue;
      const q = rawQ.trim();
      if (!q || seenInCall.has(q)) continue;
      seenInCall.add(q);

      const existing = map.get(q);
      if (existing) {
        existing.count += 1;
        existing.callIds.push(call.id);
        if (callMs > existing.latestMs) {
          existing.latestMs = callMs;
          existing.latestDate = callDate;
        }
      } else {
        map.set(q, {
          question: q,
          count: 1,
          latestDate: callDate,
          latestMs: callMs,
          callIds: [call.id],
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.latestMs - a.latestMs;
  });
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  let value = raw === null || raw === undefined ? '' : String(raw);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function exportCallsToCsv(calls: TenantCallRecord[], businessName?: string) {
  if (calls.length === 0) return;

  const headers = [
    'তারিখ',
    'সময়',
    'উৎস',
    'সময়কাল',
    'ব্যবহৃত মিনিট',
    'কাস্টমারের নাম',
    'ফোন নাম্বার',
    'সারাংশ',
    'উত্তর-না-পাওয়া প্রশ্ন',
  ];

  const rows = calls.map((call) => {
    const date = getCallDate(call);
    const unansweredCount = Array.isArray(call.unanswered)
      ? call.unanswered.filter((q) => typeof q === 'string' && q.trim().length > 0).length
      : 0;

    return [
      escapeCsvCell(formatBanglaWeekdayDate(date)),
      escapeCsvCell(formatCallTime(date)),
      escapeCsvCell(formatSourceLabel(call.source)),
      escapeCsvCell(formatDurationDigits(call.durationSeconds)),
      escapeCsvCell(typeof call.minutesUsed === 'number' ? call.minutesUsed : 0),
      escapeCsvCell(call.customerName?.trim() || 'নাম জানা নেই'),
      escapeCsvCell(call.customerPhone?.trim() || ''),
      escapeCsvCell(call.summary?.trim() || ''),
      escapeCsvCell(unansweredCount),
    ].join(',');
  });

  // UTF-8 BOM ensures Excel opens Bangla characters properly
  const csvContent = `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const safeSlug = (businessName || 'xona')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'xona';
  const todayStr = new Date().toISOString().slice(0, 10);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeSlug}-call-history-${todayStr}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function sanitizeTelHref(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^+\d]/g, '');
  if (cleaned.length < 4) return null;
  return `tel:${cleaned}`;
}

export function isSafeRecordingUrl(url?: string | null): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
