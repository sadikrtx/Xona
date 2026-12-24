import { Timestamp } from 'firebase/firestore';
import { normalizeBdPhone } from './sipUtils';
import {
  toBanglaNumber,
  type CampaignQueueItemRecord,
  type CampaignQueueStatus,
  type CampaignRecord,
  type CampaignType,
} from '../types/xona';

export const CAMPAIGN_TYPE_OPTIONS: {
  id: CampaignType;
  label: string;
  shortDesc: string;
}[] = [
  {
    id: 'order_confirmation',
    label: 'অর্ডার কনফার্মেশন',
    shortDesc: 'অর্ডার যাচাই করে নিশ্চিত বা বাতিলের সিদ্ধান্ত নেওয়া',
  },
  {
    id: 'follow_up',
    label: 'ফলো-আপ',
    shortDesc: 'ডেলিভারি, বকেয়া বা চলমান কথাবার্তার ফলো-আপ কল',
  },
  {
    id: 'reactivation',
    label: 'পুরোনো কাস্টমার',
    shortDesc: 'আগের কাস্টমারদের সাথে পুনরায় যোগাযোগ ও তথ্য জানানো',
  },
];

export function getCampaignTypeLabel(type: CampaignType): string {
  switch (type) {
    case 'order_confirmation':
      return 'অর্ডার কনফার্মেশন';
    case 'follow_up':
      return 'ফলো-আপ';
    case 'reactivation':
      return 'পুরোনো কাস্টমার';
    default:
      return type;
  }
}

export function getDefaultCampaignInstruction(type: CampaignType): string {
  switch (type) {
    case 'order_confirmation':
      return 'নরম, বিনয়ী ও আন্তরিক বাংলায় কথা বলুন। সালাম দিয়ে জোনা ও ব্যবসার নাম বলুন। কাস্টমারের অর্ডার আইডি ও মোট টাকা উল্লেখ করে জিজ্ঞাসা করুন — অর্ডারটি কনফার্ম করবো? হ্যাঁ বললে কনফার্ম নোট করুন; বাতিল চাইলে ভদ্রভাবে কারণ জিজ্ঞাসা করে বাতিল নোট করুন; পরে কথা বলতে চাইলে সুবিধাজনক সময় জেনে রিশিডিউল/কলব্যাক নোট করুন।';
    case 'follow_up':
      return 'সালাম দিয়ে আপনার ব্যবসার পরিচয় দিন। পূর্বের যোগাযোগ বা অর্ডার প্রসঙ্গে সংক্ষিপ্ত ফলো-আপ করুন এবং কাস্টমারের কোনো প্রশ্ন থাকলে জানা তথ্য অনুযায়ী উত্তর দিন। অজানা কিছু অনুমান করবেন না।';
    case 'reactivation':
      return 'সালাম দিয়ে ব্যবসার নাম জানিয়ে বলুন আপনি আগের পরিচিত কাস্টমারের খোঁজ নিতে কল করেছেন। কাস্টমার আগ্রহী হলে বা বিস্তারিত জানতে চাইলে সহায়তা করুন, আর এখন কথা বলতে না চাইলে বিনয়ের সাথে কলব্যাকের সময় জেনে নিন।';
    default:
      return '';
  }
}

export interface QueueStatusMeta {
  label: string;
  dotClass: string;
  badgeClass: string;
}

export function getQueueStatusMeta(status: CampaignQueueStatus): QueueStatusMeta {
  switch (status) {
    case 'pending':
      return {
        label: 'অপেক্ষমাণ',
        dotClass: 'bg-[#7D928C]',
        badgeClass:
          'bg-[#0E6B5C]/10 text-[#355952] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]',
      };
    case 'calling':
      return {
        label: 'কল চলছে',
        dotClass: 'bg-[#E9A426] animate-pulse shadow-[0_0_8px_#E9A426]',
        badgeClass: 'bg-[#E9A426]/20 text-[#9A650B] dark:text-[#FFE09A]',
      };
    case 'confirmed':
      return {
        label: 'নিশ্চিত',
        dotClass: 'bg-[#2FBF71] shadow-[0_0_8px_rgba(47,191,113,0.65)]',
        badgeClass: 'bg-[#2FBF71]/16 text-[#187A45] dark:text-[#6EE7A8]',
      };
    case 'cancelled':
      return {
        label: 'বাতিল',
        dotClass: 'bg-[#E4572E]',
        badgeClass: 'bg-[#E4572E]/16 text-[#B53714] dark:text-[#FF9E82]',
      };
    case 'no-answer':
      return {
        label: 'উত্তর মেলেনি',
        dotClass: 'bg-[#F59E0B]',
        badgeClass: 'bg-[#F59E0B]/16 text-[#9A650B] dark:text-[#FCD34D]',
      };
    case 'busy':
      return {
        label: 'ব্যস্ত',
        dotClass: 'bg-[#F59E0B]',
        badgeClass: 'bg-[#F59E0B]/16 text-[#9A650B] dark:text-[#FCD34D]',
      };
    case 'failed':
      return {
        label: 'ব্যর্থ / ভুল নাম্বার',
        dotClass: 'bg-[#E4572E]',
        badgeClass: 'bg-[#E4572E]/16 text-[#B53714] dark:text-[#FF9E82]',
      };
    case 'callback':
      return {
        label: 'কলব্যাক',
        dotClass: 'bg-[#0E6B5C] dark:bg-[#6EE7C8]',
        badgeClass:
          'bg-[#0E6B5C]/16 text-[#0E6B5C] dark:bg-[#0E6B5C]/45 dark:text-[#7CEAD0]',
      };
    case 'done':
      return {
        label: 'সম্পন্ন (পর্যালোচনা)',
        dotClass: 'bg-[#E9A426]',
        badgeClass: 'bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426]',
      };
    default:
      return {
        label: status,
        dotClass: 'bg-[#7D928C]',
        badgeClass: 'bg-[#0E6B5C]/10 text-[#355952]',
      };
  }
}

const BANGLA_TO_ENGLISH_DIGIT: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeDigitsToEnglish(raw: string): string {
  return raw.replace(/[০-৯]/g, (ch) => BANGLA_TO_ENGLISH_DIGIT[ch] ?? ch);
}

function splitCsvLine(line: string, delimiter: string): string[] {
  if (delimiter !== ',') {
    return line.split(delimiter).map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result.map((c) => c.replace(/^["']|["']$/g, '').trim());
}

function detectDelimiter(line: string): string {
  if (line.includes('\t')) return '\t';
  if (line.includes(';') && !line.includes(',')) return ';';
  if (line.includes('|') && !line.includes(',')) return '|';
  return ',';
}

function looksLikeHeaderRow(cells: string[]): boolean {
  if (cells.length < 2) return false;
  const first = (cells[0] || '').toLowerCase();
  const second = normalizeDigitsToEnglish(cells[1] || '').toLowerCase();
  const phoneTest = normalizeBdPhone(second);
  if (phoneTest.valid) return false;
  const headerKeywords = [
    'name',
    'customer',
    'নাম',
    'mobile',
    'phone',
    'মোবাইল',
    'ফোন',
    'order',
    'অর্ডার',
    'amount',
    'টাকা',
  ];
  return (
    headerKeywords.some((kw) => first.includes(kw)) ||
    headerKeywords.some((kw) => second.includes(kw))
  );
}

function parseAmountValue(rawAmount?: string): { valid: boolean; value: number; error?: string } {
  if (!rawAmount || !rawAmount.trim()) {
    return { valid: true, value: 0 };
  }
  const normalized = normalizeDigitsToEnglish(rawAmount)
    .replace(/[৳,\s]/g, '')
    .replace(/টাকা|taka|tk|bdt/gi, '')
    .trim();
  if (!normalized) {
    return { valid: true, value: 0 };
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000_000) {
    return { valid: false, value: 0, error: 'টাকার পরিমাণ সঠিক নয়' };
  }
  return { valid: true, value: Math.round(parsed * 100) / 100 };
}

export interface ParsedCustomerImportRow {
  lineNumber: number;
  rawLine: string;
  name: string;
  phone: string;
  orderId: string;
  amount: number;
  valid: boolean;
  isDuplicate: boolean;
  isDncBlocked?: boolean;
  skipReason?: string;
  otherCampaignWarning?: string;
}

export interface CustomerImportParseResult {
  headerSkipped: boolean;
  rows: ParsedCustomerImportRow[];
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  blockedDncCount: number;
  crossCampaignWarningCount: number;
}

/**
 * Forgivingly parses lines formatted as:
 * "নাম, মোবাইল, অর্ডার আইডি, টাকা"
 * Never drops invalid lines silently — every non-empty line appears in rows with explicit feedback.
 */
export function parseCustomerImportLines(
  rawText: string,
  existingCampaignPhones: Set<string>,
  otherActiveCampaignPhones: Map<string, string>,
  doNotCallPhones?: Set<string>,
): CustomerImportParseResult {
  const rawLines = rawText.split(/\r?\n/);
  const rows: ParsedCustomerImportRow[] = [];
  const batchSeenPhones = new Set<string>();
  let headerSkipped = false;
  let checkedFirstNonEmpty = false;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const rawLine = rawLines[idx].trim();
    if (!rawLine) continue;

    const delimiter = detectDelimiter(rawLine);
    const cells = splitCsvLine(rawLine, delimiter);

    if (!checkedFirstNonEmpty) {
      checkedFirstNonEmpty = true;
      if (looksLikeHeaderRow(cells)) {
        headerSkipped = true;
        continue;
      }
    }

    const rawName = (cells[0] ?? '').trim();
    const rawPhone = normalizeDigitsToEnglish(cells[1] ?? '');
    const rawOrderId = (cells[2] ?? '').trim();
    const rawAmount =
      cells.length > 4 && delimiter === ',' ? cells.slice(3).join('') : cells[3];

    if (cells.length < 2) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: rawName || '—',
        phone: '—',
        orderId: rawOrderId,
        amount: 0,
        valid: false,
        isDuplicate: false,
        skipReason: 'কমপক্ষে নাম ও মোবাইল দিন (কমা দিয়ে আলাদা করুন)',
      });
      continue;
    }

    const phoneRes = normalizeBdPhone(rawPhone);
    const amountRes = parseAmountValue(rawAmount);

    if (!rawName) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: '—',
        phone: phoneRes.valid ? phoneRes.normalized : rawPhone || '—',
        orderId: rawOrderId,
        amount: amountRes.value,
        valid: false,
        isDuplicate: false,
        skipReason: 'কাস্টমারের নাম দেওয়া হয়নি',
      });
      continue;
    }

    if (!phoneRes.valid) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: rawName,
        phone: rawPhone || '—',
        orderId: rawOrderId,
        amount: amountRes.value,
        valid: false,
        isDuplicate: false,
        skipReason: phoneRes.error || 'সঠিক মোবাইল নাম্বার নয়',
      });
      continue;
    }

    if (!amountRes.valid) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: rawName,
        phone: phoneRes.normalized,
        orderId: rawOrderId,
        amount: 0,
        valid: false,
        isDuplicate: false,
        skipReason: amountRes.error || 'টাকার পরিমাণ সঠিক নয়',
      });
      continue;
    }

    const normPhone = phoneRes.normalized;

    if (doNotCallPhones?.has(normPhone)) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: rawName.slice(0, 120),
        phone: normPhone,
        orderId: rawOrderId.slice(0, 100),
        amount: amountRes.value,
        valid: false,
        isDuplicate: false,
        isDncBlocked: true,
        skipReason: '"কল করবেন না" তালিকায় থাকায় বাদ দেওয়া হয়েছে',
      });
      continue;
    }

    if (existingCampaignPhones.has(normPhone) || batchSeenPhones.has(normPhone)) {
      rows.push({
        lineNumber: idx + 1,
        rawLine,
        name: rawName.slice(0, 120),
        phone: normPhone,
        orderId: rawOrderId.slice(0, 100),
        amount: amountRes.value,
        valid: false,
        isDuplicate: true,
        skipReason: existingCampaignPhones.has(normPhone)
          ? 'এই ক্যাম্পেইনে আগেই যোগ করা আছে (বাদ দেওয়া হবে)'
          : 'তালিকায় একই নাম্বার একাধিকবার আছে (বাদ দেওয়া হবে)',
      });
      continue;
    }

    batchSeenPhones.add(normPhone);
    const otherCampaignName = otherActiveCampaignPhones.get(normPhone);

    rows.push({
      lineNumber: idx + 1,
      rawLine,
      name: rawName.slice(0, 120),
      phone: normPhone,
      orderId: rawOrderId.slice(0, 100),
      amount: amountRes.value,
      valid: true,
      isDuplicate: false,
      otherCampaignWarning: otherCampaignName
        ? `এই নাম্বারটি ইতিমধ্যে "${otherCampaignName}" ক্যাম্পেইনে সক্রিয় আছে`
        : undefined,
    });
  }

  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let blockedDncCount = 0;
  let crossCampaignWarningCount = 0;

  for (const r of rows) {
    if (r.valid) {
      validCount += 1;
      if (r.otherCampaignWarning) crossCampaignWarningCount += 1;
    } else if (r.isDncBlocked) {
      blockedDncCount += 1;
    } else if (r.isDuplicate) {
      duplicateCount += 1;
    } else {
      invalidCount += 1;
    }
  }

  return {
    headerSkipped,
    rows,
    validCount,
    invalidCount,
    duplicateCount,
    blockedDncCount,
    crossCampaignWarningCount,
  };
}

export function validateSingleCustomerInput(
  input: { name: string; phone: string; orderId?: string; amount?: string },
  existingCampaignPhones: Set<string>,
  otherActiveCampaignPhones: Map<string, string>,
  doNotCallPhones?: Set<string>,
): {
  valid: boolean;
  name: string;
  phone: string;
  orderId: string;
  amount: number;
  error?: string;
  warning?: string;
} {
  const name = input.name.trim().slice(0, 120);
  if (!name) {
    return { valid: false, name: '', phone: '', orderId: '', amount: 0, error: 'কাস্টমারের নাম লিখুন' };
  }

  const phoneRes = normalizeBdPhone(normalizeDigitsToEnglish(input.phone));
  if (!phoneRes.valid) {
    return {
      valid: false,
      name,
      phone: input.phone.trim(),
      orderId: (input.orderId || '').trim(),
      amount: 0,
      error: phoneRes.error || 'সঠিক বাংলাদেশি মোবাইল নাম্বার দিন',
    };
  }

  if (doNotCallPhones?.has(phoneRes.normalized)) {
    return {
      valid: false,
      name,
      phone: phoneRes.normalized,
      orderId: (input.orderId || '').trim(),
      amount: 0,
      error: 'এই নাম্বারটি "কল করবেন না" তালিকায় আছে — ক্যাম্পেইনে যোগ করা যাবে না',
    };
  }

  if (existingCampaignPhones.has(phoneRes.normalized)) {
    return {
      valid: false,
      name,
      phone: phoneRes.normalized,
      orderId: (input.orderId || '').trim(),
      amount: 0,
      error: 'এই মোবাইল নাম্বারটি ইতিমধ্যেই এই ক্যাম্পেইনে আছে',
    };
  }

  const amountRes = parseAmountValue(input.amount);
  if (!amountRes.valid) {
    return {
      valid: false,
      name,
      phone: phoneRes.normalized,
      orderId: (input.orderId || '').trim(),
      amount: 0,
      error: amountRes.error || 'টাকার পরিমাণ সঠিক নয়',
    };
  }

  const otherCampaignName = otherActiveCampaignPhones.get(phoneRes.normalized);
  return {
    valid: true,
    name,
    phone: phoneRes.normalized,
    orderId: (input.orderId || '').trim().slice(0, 100),
    amount: amountRes.value,
    warning: otherCampaignName
      ? `এই নাম্বারটি ইতিমধ্যে "${otherCampaignName}" ক্যাম্পেইনে সক্রিয় আছে`
      : undefined,
  };
}

function parseTimeToMinutes(hhmm: string, fallbackMinutes: number): number {
  const match = (hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallbackMinutes;
  }
  return h * 60 + m;
}

export function formatMinutesToBanglaClock(totalMinutes: number): string {
  const safe = ((Math.trunc(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(safe / 60);
  const m = safe % 60;
  const period =
    h24 < 6
      ? 'রাত'
      : h24 < 12
        ? 'সকাল'
        : h24 < 16
          ? 'দুপুর'
          : h24 < 18
            ? 'বিকেল'
            : h24 < 20
              ? 'সন্ধ্যা'
              : 'রাত';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${period} ${toBanglaNumber(h12)}:${toBanglaNumber(String(m).padStart(2, '0'))}`;
}

export function isWithinCallingWindow(
  windowStart: string,
  windowEnd: string,
  nowDate: Date = new Date(),
): { allowed: boolean; nextResumeLabel: string } {
  const startMin = parseTimeToMinutes(windowStart, 9 * 60);
  const endMin = parseTimeToMinutes(windowEnd, 21 * 60);
  const currentMin = nowDate.getHours() * 60 + nowDate.getMinutes();

  if (startMin === endMin) {
    return { allowed: true, nextResumeLabel: formatMinutesToBanglaClock(startMin) };
  }

  const allowed =
    startMin < endMin
      ? currentMin >= startMin && currentMin < endMin
      : currentMin >= startMin || currentMin < endMin;

  return {
    allowed,
    nextResumeLabel: formatMinutesToBanglaClock(startMin),
  };
}

export function getLocalDateKey(nowDate: Date = new Date()): string {
  const y = nowDate.getFullYear();
  const m = String(nowDate.getMonth() + 1).padStart(2, '0');
  const d = String(nowDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getEffectiveDailyAttemptCount(
  campaign: Pick<CampaignRecord, 'callsAttemptedToday' | 'lastRunDateKey'>,
  todayKey: string = getLocalDateKey(),
): number {
  if (campaign.lastRunDateKey !== todayKey) return 0;
  return typeof campaign.callsAttemptedToday === 'number'
    ? Math.max(0, campaign.callsAttemptedToday)
    : 0;
}

export function computeRetrySchedule(
  previousAttempts: number,
  maxAttempts: number,
  retryGapHours: number,
  outcomeStatus: 'no-answer' | 'busy' | 'failed',
  nowMs: number = Date.now(),
): {
  nextStatus: 'no-answer' | 'busy' | 'failed';
  attempts: number;
  nextRetryAtMs: number | null;
  exhausted: boolean;
} {
  const safeMax = Math.max(1, Math.trunc(maxAttempts || 2));
  const nextAttempts = Math.max(0, Math.trunc(previousAttempts || 0)) + 1;

  if ((outcomeStatus === 'no-answer' || outcomeStatus === 'busy') && nextAttempts < safeMax) {
    const gapMs = Math.max(0, Number(retryGapHours || 0)) * 3600_000;
    return {
      nextStatus: outcomeStatus,
      attempts: nextAttempts,
      nextRetryAtMs: nowMs + gapMs,
      exhausted: false,
    };
  }

  return {
    nextStatus: outcomeStatus,
    attempts: nextAttempts,
    nextRetryAtMs: null,
    exhausted: outcomeStatus === 'no-answer' || outcomeStatus === 'busy',
  };
}

export function getQueueTimestampMs(ts?: Timestamp | null): number {
  if (!ts || typeof ts.toMillis !== 'function') return 0;
  return ts.toMillis();
}

export function isQueueItemEligibleToCall(
  item: CampaignQueueItemRecord,
  maxAttempts: number,
  nowMs: number = Date.now(),
): boolean {
  const safeMax = Math.max(1, Math.trunc(maxAttempts || 2));
  if (item.attempts >= safeMax) return false;
  if (item.status === 'pending') return true;
  if (item.status === 'no-answer' || item.status === 'busy') {
    const retryMs = getQueueTimestampMs(item.nextRetryAt);
    return retryMs === 0 || retryMs <= nowMs;
  }
  return false;
}

export function pickNextEligibleQueueItem(
  queue: CampaignQueueItemRecord[],
  maxAttempts: number,
  nowMs: number = Date.now(),
): CampaignQueueItemRecord | null {
  const pendingFirst = queue.find(
    (item) => item.status === 'pending' && item.attempts < Math.max(1, maxAttempts),
  );
  if (pendingFirst) return pendingFirst;

  const eligibleRetry = queue.find((item) =>
    isQueueItemEligibleToCall(item, maxAttempts, nowMs),
  );
  return eligibleRetry ?? null;
}

export interface CampaignQueueMetrics {
  total: number;
  pending: number;
  calling: number;
  confirmed: number;
  cancelled: number;
  callback: number;
  unreachable: number;
  failed: number;
  done: number;
}

export function countQueueMetrics(queue: CampaignQueueItemRecord[]): CampaignQueueMetrics {
  const metrics: CampaignQueueMetrics = {
    total: queue.length,
    pending: 0,
    calling: 0,
    confirmed: 0,
    cancelled: 0,
    callback: 0,
    unreachable: 0,
    failed: 0,
    done: 0,
  };

  for (const item of queue) {
    switch (item.status) {
      case 'pending':
        metrics.pending += 1;
        break;
      case 'calling':
        metrics.calling += 1;
        break;
      case 'confirmed':
        metrics.confirmed += 1;
        break;
      case 'cancelled':
        metrics.cancelled += 1;
        break;
      case 'callback':
        metrics.callback += 1;
        break;
      case 'no-answer':
      case 'busy':
        metrics.unreachable += 1;
        break;
      case 'failed':
        metrics.failed += 1;
        break;
      case 'done':
        metrics.done += 1;
        break;
    }
  }
  return metrics;
}

export function isSafeHttpsWebhookUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface CampaignWebhookPayload {
  campaignId: string;
  orderId: string;
  phone: string;
  outcome: string;
  attempts: number;
  callId: string | null;
  at: string;
}

export interface CampaignWebhookDeliveryResult {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
}

export async function postCampaignWebhookWithRetry(
  callbackUrl: string,
  secretValue: string,
  payload: CampaignWebhookPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<CampaignWebhookDeliveryResult> {
  if (!isSafeHttpsWebhookUrl(callbackUrl)) {
    return {
      ok: false,
      statusCode: null,
      error: 'সঠিক https:// ওয়েবহুক ঠিকানা দেওয়া নেই',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (secretValue.trim()) {
    headers['X-Xona-Secret'] = secretValue.trim();
  }

  const attemptSend = async (): Promise<CampaignWebhookDeliveryResult> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetchImpl(callbackUrl.trim(), {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.ok) {
        return { ok: true, statusCode: res.status, error: null };
      }
      return {
        ok: false,
        statusCode: res.status,
        error: `সার্ভার কোড HTTP ${res.status}`,
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'ওয়েবহুক টাইমআউট হয়েছে'
          : 'ওয়েবহুকে সংযোগ করা যায়নি (CORS বা নেটওয়ার্ক সমস্যা হতে পারে)';
      return { ok: false, statusCode: null, error: msg };
    } finally {
      window.clearTimeout(timer);
    }
  };

  const first = await attemptSend();
  if (first.ok) return first;

  // Retry once on failure
  await new Promise((r) => window.setTimeout(r, 700));
  return attemptSend();
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  let value = raw === null || raw === undefined ? '' : String(raw);
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export const CAMPAIGN_CSV_HEADERS = [
  'নাম',
  'মোবাইল',
  'অর্ডার',
  'ফলাফল',
  'চেষ্টা',
  'সময়',
];

export function buildCampaignCsvString(items: CampaignQueueItemRecord[]): string {
  const rows = items.map((item) => {
    const statusLabel = getQueueStatusMeta(item.status).label;
    const outcomeDisplay = item.outcomeNote?.trim()
      ? `${statusLabel} (${item.outcomeNote.trim()})`
      : statusLabel;
    const timeStr =
      item.lastAttemptAt && typeof item.lastAttemptAt.toDate === 'function'
        ? item.lastAttemptAt.toDate().toISOString()
        : '';

    return [
      escapeCsvCell(item.name),
      escapeCsvCell(item.phone),
      escapeCsvCell(item.orderId || '—'),
      escapeCsvCell(outcomeDisplay),
      escapeCsvCell(item.attempts),
      escapeCsvCell(timeStr),
    ].join(',');
  });

  return `\uFEFF${CAMPAIGN_CSV_HEADERS.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
}

export function exportCampaignResultsCsv(
  campaignName: string,
  items: CampaignQueueItemRecord[],
) {
  if (items.length === 0) return;
  const csvContent = buildCampaignCsvString(items);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const safeSlug =
    (campaignName || 'campaign')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'campaign';
  const todayStr = new Date().toISOString().slice(0, 10);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `xona-${safeSlug}-${todayStr}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatBanglaClockWindow(startHHMM: string, endHHMM: string): string {
  const safeStart = (startHHMM || '09:00').trim();
  const safeEnd = (endHHMM || '21:00').trim();
  return `${toBanglaNumber(safeStart)}–${toBanglaNumber(safeEnd)}`;
}

export interface CampaignCostEstimate {
  callableRecipients: number;
  skippedOptOutCount: number;
  avgMinutesPerCall: number;
  estimatedMinMinutes: number;
  estimatedLikelyMinutes: number;
  estimatedMaxMinutes: number;
  perMinuteRateBdt: number | null;
  ratePlanName: string | null;
  estimatedCostBdt: number | null;
  estimatedMaxCostBdt: number | null;
  balanceMinutes: number;
  shortfallMinutes: number;
}

/**
 * Computes honest pre-launch minute and ৳ cost estimate using ONLY live published plans
 * (never invents prices if no active plan is published by Super Admin).
 */
export function estimateCampaignCost(params: {
  queue: CampaignQueueItemRecord[];
  maxAttempts: number;
  doNotCallPhones: Set<string>;
  blockedPhones?: string[];
  balanceMinutes: number;
  avgMinutesPerCall?: number;
  activePlans?: Array<{
    name?: string;
    nameBn?: string;
    minutes: number;
    bonusMinutes?: number;
    priceBdt: number;
    active?: boolean;
  }>;
}): CampaignCostEstimate {
  const { queue, maxAttempts, doNotCallPhones, blockedPhones = [], balanceMinutes } = params;
  const blockedNorm = new Set(blockedPhones.map((p) => p.replace(/\D/g, '')));

  let callableRecipients = 0;
  let skippedOptOutCount = 0;

  for (const item of queue) {
    const eligible =
      item.status === 'pending' ||
      ((item.status === 'no-answer' || item.status === 'busy') && item.attempts < maxAttempts);
    if (!eligible) continue;

    const digits = (item.phone || '').replace(/\D/g, '');
    const isOptOut = doNotCallPhones.has(item.phone) || (digits.length > 0 && blockedNorm.has(digits));
    if (isOptOut) {
      skippedOptOutCount += 1;
    } else {
      callableRecipients += 1;
    }
  }

  const avgMinutes =
    typeof params.avgMinutesPerCall === 'number' && params.avgMinutesPerCall >= 0.5
      ? Math.round(params.avgMinutesPerCall * 10) / 10
      : 1.5;

  const estimatedMinMinutes = callableRecipients;
  const estimatedLikelyMinutes = Math.ceil(callableRecipients * avgMinutes);
  const estimatedMaxMinutes = Math.ceil(callableRecipients * Math.max(2, avgMinutes + 0.5));

  // Derive per-minute BDT rate ONLY from published active plans (no invented prices)
  let perMinuteRateBdt: number | null = null;
  let ratePlanName: string | null = null;
  const validPlans = (params.activePlans ?? []).filter(
    (p) => p.active !== false && p.priceBdt > 0 && p.minutes + (p.bonusMinutes || 0) > 0,
  );
  if (validPlans.length > 0) {
    // Use standard rate (median / first package rate) so estimate is transparent and grounded
    const sortedByPrice = [...validPlans].sort((a, b) => a.priceBdt - b.priceBdt);
    const refPlan = sortedByPrice[0];
    const totalMins = refPlan.minutes + (refPlan.bonusMinutes || 0);
    perMinuteRateBdt = Math.round((refPlan.priceBdt / totalMins) * 100) / 100;
    ratePlanName = refPlan.nameBn || refPlan.name || null;
  }

  const estimatedCostBdt =
    perMinuteRateBdt !== null ? Math.round(estimatedLikelyMinutes * perMinuteRateBdt) : null;
  const estimatedMaxCostBdt =
    perMinuteRateBdt !== null ? Math.round(estimatedMaxMinutes * perMinuteRateBdt) : null;

  const safeBal = Math.max(0, Number(balanceMinutes) || 0);
  const shortfallMinutes = Math.max(0, estimatedLikelyMinutes - safeBal);

  return {
    callableRecipients,
    skippedOptOutCount,
    avgMinutesPerCall: avgMinutes,
    estimatedMinMinutes,
    estimatedLikelyMinutes,
    estimatedMaxMinutes,
    perMinuteRateBdt,
    ratePlanName,
    estimatedCostBdt,
    estimatedMaxCostBdt,
    balanceMinutes: safeBal,
    shortfallMinutes,
  };
}

