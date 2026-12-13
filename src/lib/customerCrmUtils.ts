import { deleteUser, EmailAuthProvider, reauthenticateWithCredential, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { parseDateValue, formatShortBanglaDate, formatCallTime } from './callHistoryUtils';
import { normalizeDigitsToEnglish } from './campaignUtils';
import { normalizeBdPhone } from './sipUtils';
import {
  toBanglaNumber,
  type BdOperatorName,
  type CustomerNoteRecord,
  type CustomerRecognitionInfo,
  type CustomerRecord,
  type CustomerSourceType,
} from '../types/xona';

export function detectBdOperator(rawPhone: string): BdOperatorName {
  const norm = normalizeBdPhone(normalizeDigitsToEnglish(rawPhone || ''));
  const target = norm.valid ? norm.normalized : normalizeDigitsToEnglish(rawPhone || '').trim();
  if (target.startsWith('017') || target.startsWith('013')) return 'Grameenphone';
  if (target.startsWith('019') || target.startsWith('014')) return 'Banglalink';
  if (target.startsWith('018') || target.startsWith('016')) return 'Robi';
  if (target.startsWith('015')) return 'Teletalk';
  return 'অন্যান্য';
}

export function getCanonicalCustomerId(normalizedPhone: string): string {
  return `cust_${normalizedPhone}`;
}

export function buildWhatsAppHref(rawPhone: string): string | null {
  const norm = normalizeBdPhone(normalizeDigitsToEnglish(rawPhone || ''));
  if (!norm.valid) return null;
  return `https://wa.me/880${norm.normalized.slice(1)}`;
}

export function buildPhoneQueryVariants(normalizedPhone: string): string[] {
  if (!/^01[3-9]\d{8}$/.test(normalizedPhone)) {
    return normalizedPhone ? [normalizedPhone] : [];
  }
  return Array.from(
    new Set([
      normalizedPhone,
      `+88${normalizedPhone}`,
      `88${normalizedPhone}`,
      normalizedPhone.slice(1),
    ]),
  );
}

export function extractBdPhoneFromText(text?: string | null): string | null {
  if (!text) return null;
  const eng = normalizeDigitsToEnglish(text);
  const matches = eng.match(/(?:\+?88)?0?1[3-9][\s\-().]*\d{4}[\s\-().]*\d{4}/g);
  if (!matches) return null;
  for (const candidate of matches) {
    const cleaned = candidate.replace(/[\s\-().]/g, '');
    const withZero = cleaned.startsWith('1') && cleaned.length === 10 ? `0${cleaned}` : cleaned;
    const res = normalizeBdPhone(withZero);
    if (res.valid) return res.normalized;
  }
  return null;
}

export function sanitizeCustomerName(raw?: string | null): string {
  const cleaned = (raw || '').trim().slice(0, 120);
  if (!cleaned) return '';
  const generic = new Set([
    'কাস্টমার',
    'অজ্ঞাত কাস্টমার',
    'নাম জানা নেই',
    'customer',
    'unknown',
    'test',
    'ওয়েবসাইট ভিজিটর',
    'টেস্ট কলার',
  ]);
  if (generic.has(cleaned.toLowerCase()) || generic.has(cleaned)) {
    return '';
  }
  return cleaned;
}

export interface SyncCallCustomerInput {
  callId: string;
  customerPhone?: string | null;
  customerName?: string | null;
  status?: string | null;
  outcome?: string | null;
  summary?: string | null;
  channel?: string | null;
  orderValueBdt?: number | null;
  callDate?: Date | Timestamp | string | null;
  source?: CustomerSourceType;
}

export interface CustomerSyncDraft {
  isNew: boolean;
  alreadySynced: boolean;
  customerId: string;
  normalizedPhone: string;
  payload: Omit<CustomerRecord, 'id' | 'createdAt' | 'updatedAt' | 'firstCallAt' | 'lastCallAt'> & {
    firstCallAtDate: Date | null;
    lastCallAtDate: Date | null;
  };
}

function classifyOutcome(
  status?: string | null,
  outcome?: string | null,
  summary?: string | null,
): {
  confirmed: number;
  cancelled: number;
  noAnswer: number;
  normalizedStatus: string;
} {
  const s = (status || '').toLowerCase().trim();
  const o = (outcome || '').toLowerCase().trim();
  const sum = (summary || '').toLowerCase();

  let confirmed = 0;
  let cancelled = 0;
  let noAnswer = 0;

  if (o === 'confirmed' || s === 'confirmed' || sum.includes('অর্ডার কনফার্ম') || sum.includes('order confirmed')) {
    confirmed = 1;
  } else if (o === 'cancelled' || s === 'cancelled' || sum.includes('অর্ডার বাতিল') || sum.includes('order cancelled')) {
    cancelled = 1;
  }

  if (
    s === 'no-answer' ||
    s === 'missed' ||
    s === 'busy' ||
    s === 'rejected' ||
    o === 'no-answer' ||
    o === 'busy'
  ) {
    noAnswer = 1;
  }

  const normalizedStatus =
    confirmed > 0
      ? 'confirmed'
      : cancelled > 0
        ? 'cancelled'
        : s || o || 'completed';

  return { confirmed, cancelled, noAnswer, normalizedStatus };
}

function toValidDate(val?: Date | Timestamp | string | null): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  return parseDateValue(val);
}

/**
 * Pure computation function used inside Firestore transactions AND unit tests.
 */
export function buildCrmCardDraftFromCall(
  tenantId: string,
  existing: CustomerRecord | null,
  input: SyncCallCustomerInput,
): CustomerSyncDraft | null {
  const norm = normalizeBdPhone(normalizeDigitsToEnglish(input.customerPhone || ''));
  if (!norm.valid) return null;

  const normalizedPhone = norm.normalized;
  const customerId = existing?.customerId || getCanonicalCustomerId(normalizedPhone);
  const prevSynced = Array.isArray(existing?.syncedCallIds) ? existing.syncedCallIds : [];

  if (input.callId && prevSynced.includes(input.callId)) {
    return {
      isNew: false,
      alreadySynced: true,
      customerId,
      normalizedPhone,
      payload: {
        customerId,
        tenantId,
        phone: existing?.phone || normalizedPhone,
        normalizedPhone,
        name: existing?.name || '',
        operator: existing?.operator || detectBdOperator(normalizedPhone),
        lastCallStatus: existing?.lastCallStatus ?? null,
        lastCallSummary: existing?.lastCallSummary ?? null,
        lastCallChannel: existing?.lastCallChannel ?? null,
        totalCalls: existing?.totalCalls ?? 0,
        confirmedOrders: existing?.confirmedOrders ?? 0,
        cancelledOrders: existing?.cancelledOrders ?? 0,
        noAnswerCalls: existing?.noAnswerCalls ?? 0,
        totalValueBdt: existing?.totalValueBdt ?? 0,
        tags: existing?.tags ?? [],
        preferredTime: existing?.preferredTime ?? null,
        address: existing?.address ?? null,
        doNotCall: Boolean(existing?.doNotCall),
        doNotCallAt: existing?.doNotCallAt ?? null,
        source: existing?.source ?? 'call',
        syncedCallIds: prevSynced,
        firstCallAtDate: toValidDate(existing?.firstCallAt),
        lastCallAtDate: toValidDate(existing?.lastCallAt),
      },
    };
  }

  const eventDate = toValidDate(input.callDate) ?? new Date();
  const prevFirst = toValidDate(existing?.firstCallAt);
  const prevLast = toValidDate(existing?.lastCallAt);

  const firstCallAtDate =
    prevFirst && prevFirst.getTime() <= eventDate.getTime() ? prevFirst : eventDate;
  const isNewerThanExisting = !prevLast || eventDate.getTime() >= prevLast.getTime();
  const lastCallAtDate = isNewerThanExisting ? eventDate : prevLast;

  const outcome = classifyOutcome(input.status, input.outcome, input.summary);
  const candidateName = sanitizeCustomerName(input.customerName);
  const existingName = sanitizeCustomerName(existing?.name);
  const resolvedName = existingName || candidateName || '';

  const addedValue =
    outcome.confirmed > 0 && typeof input.orderValueBdt === 'number' && input.orderValueBdt > 0
      ? Math.round(input.orderValueBdt * 100) / 100
      : 0;

  const nextSyncedIds = input.callId
    ? [...prevSynced, input.callId].slice(-50)
    : prevSynced;

  const cleanSummary = (input.summary || '').trim().slice(0, 2000) || null;
  const cleanChannel = (input.channel || '').trim().slice(0, 40) || null;

  return {
    isNew: !existing,
    alreadySynced: false,
    customerId,
    normalizedPhone,
    payload: {
      customerId,
      tenantId,
      phone: existing?.phone || normalizedPhone,
      normalizedPhone,
      name: resolvedName,
      operator: existing?.operator || detectBdOperator(normalizedPhone),
      lastCallStatus: isNewerThanExisting
        ? outcome.normalizedStatus.slice(0, 40)
        : (existing?.lastCallStatus ?? null),
      lastCallSummary: isNewerThanExisting
        ? (cleanSummary || existing?.lastCallSummary || null)
        : (existing?.lastCallSummary ?? null),
      lastCallChannel: isNewerThanExisting
        ? (cleanChannel || existing?.lastCallChannel || null)
        : (existing?.lastCallChannel ?? null),
      totalCalls: (existing?.totalCalls ?? 0) + 1,
      confirmedOrders: (existing?.confirmedOrders ?? 0) + outcome.confirmed,
      cancelledOrders: (existing?.cancelledOrders ?? 0) + outcome.cancelled,
      noAnswerCalls: (existing?.noAnswerCalls ?? 0) + outcome.noAnswer,
      totalValueBdt: Math.round(((existing?.totalValueBdt ?? 0) + addedValue) * 100) / 100,
      tags: Array.isArray(existing?.tags) ? existing.tags.slice(0, 20) : [],
      preferredTime: existing?.preferredTime ?? null,
      address: existing?.address ?? null,
      doNotCall: Boolean(existing?.doNotCall),
      doNotCallAt: existing?.doNotCallAt ?? null,
      source: existing?.source || input.source || 'call',
      syncedCallIds: nextSyncedIds,
      firstCallAtDate,
      lastCallAtDate,
    },
  };
}

export async function syncCustomerFromCall(
  firestore: Firestore,
  tenantId: string,
  input: SyncCallCustomerInput,
): Promise<{ synced: boolean; customerId: string | null }> {
  const norm = normalizeBdPhone(normalizeDigitsToEnglish(input.customerPhone || ''));
  if (!tenantId || !norm.valid) {
    return { synced: false, customerId: null };
  }

  const canonicalId = getCanonicalCustomerId(norm.normalized);
  const customerRef = doc(firestore, 'tenants', tenantId, 'customers', canonicalId);

  try {
    await runTransaction(firestore, async (tx) => {
      const snap = await tx.get(customerRef);
      const existing = snap.exists()
        ? ({ id: snap.id, ...snap.data() } as CustomerRecord)
        : null;

      const draft = buildCrmCardDraftFromCall(tenantId, existing, input);
      if (!draft || draft.alreadySynced) return;

      const p = draft.payload;
      const docPayload = {
        customerId: p.customerId,
        tenantId: p.tenantId,
        phone: p.phone,
        normalizedPhone: p.normalizedPhone,
        name: p.name,
        operator: p.operator,
        firstCallAt: p.firstCallAtDate ? Timestamp.fromDate(p.firstCallAtDate) : null,
        lastCallAt: p.lastCallAtDate ? Timestamp.fromDate(p.lastCallAtDate) : null,
        lastCallStatus: p.lastCallStatus,
        lastCallSummary: p.lastCallSummary,
        lastCallChannel: p.lastCallChannel,
        totalCalls: p.totalCalls,
        confirmedOrders: p.confirmedOrders,
        cancelledOrders: p.cancelledOrders,
        noAnswerCalls: p.noAnswerCalls,
        totalValueBdt: p.totalValueBdt,
        tags: p.tags,
        preferredTime: p.preferredTime,
        address: p.address,
        doNotCall: p.doNotCall,
        doNotCallAt: p.doNotCallAt,
        source: p.source,
        syncedCallIds: p.syncedCallIds,
        updatedAt: serverTimestamp(),
        createdAt: existing?.createdAt ?? serverTimestamp(),
      };

      tx.set(customerRef, docPayload);
    });

    return { synced: true, customerId: canonicalId };
  } catch (err) {
    console.warn('CRM sync failed for call:', input.callId, err);
    return { synced: false, customerId: null };
  }
}

export async function syncRecentCallsToCustomers(
  firestore: Firestore,
  tenantId: string,
  maxCalls: number = 35,
): Promise<number> {
  if (!tenantId) return 0;

  let syncedCount = 0;
  try {
    const callsSnap = await getDocs(
      query(
        collection(firestore, 'tenants', tenantId, 'calls'),
        orderBy('startedAt', 'desc'),
        limit(maxCalls),
      ),
    );

    for (const d of callsSnap.docs) {
      const data = d.data();
      const rawPhone =
        (typeof data.customerPhone === 'string' && data.customerPhone) ||
        extractBdPhoneFromText(typeof data.transcript === 'string' ? data.transcript : '') ||
        '';
      if (!rawPhone) continue;
      const res = await syncCustomerFromCall(firestore, tenantId, {
        callId: `call_${d.id}`,
        customerPhone: rawPhone,
        customerName: typeof data.customerName === 'string' ? data.customerName : '',
        status: typeof data.status === 'string' ? data.status : null,
        outcome: typeof data.outcome === 'string' ? data.outcome : null,
        summary: typeof data.summary === 'string' ? data.summary : null,
        channel: typeof data.source === 'string' ? data.source : 'widget',
        callDate: data.startedAt ?? data.endedAt ?? null,
        source: data.source === 'campaign' ? 'campaign' : 'call',
      });
      if (res.synced) syncedCount += 1;
    }
  } catch (err) {
    console.warn('Recent call -> CRM sync skipped:', err);
  }

  return syncedCount;
}

export function extractRecognitionInfo(customer: CustomerRecord): CustomerRecognitionInfo {
  return {
    customerId: customer.customerId || customer.id,
    normalizedPhone: customer.normalizedPhone,
    name: customer.name || '',
    operator: customer.operator || detectBdOperator(customer.normalizedPhone),
    totalCalls: customer.totalCalls || 0,
    confirmedOrders: customer.confirmedOrders || 0,
    cancelledOrders: customer.cancelledOrders || 0,
    totalValueBdt: customer.totalValueBdt || 0,
    lastCallSummary: customer.lastCallSummary ?? null,
    tags: Array.isArray(customer.tags) ? customer.tags : [],
    preferredTime: customer.preferredTime ?? null,
    doNotCall: Boolean(customer.doNotCall),
  };
}

export async function lookupCustomerRecognition(
  firestore: Firestore,
  tenantId: string,
  rawPhone?: string | null,
): Promise<CustomerRecognitionInfo | null> {
  if (!tenantId || !rawPhone) return null;
  const norm = normalizeBdPhone(normalizeDigitsToEnglish(rawPhone));
  if (!norm.valid) return null;

  const canonicalId = getCanonicalCustomerId(norm.normalized);
  try {
    const directSnap = await getDoc(doc(firestore, 'tenants', tenantId, 'customers', canonicalId));
    if (directSnap.exists()) {
      return extractRecognitionInfo({
        id: directSnap.id,
        ...(directSnap.data() as Omit<CustomerRecord, 'id'>),
      });
    }

    const qSnap = await getDocs(
      query(
        collection(firestore, 'tenants', tenantId, 'customers'),
        where('normalizedPhone', '==', norm.normalized),
        limit(1),
      ),
    );
    if (!qSnap.empty) {
      const first = qSnap.docs[0];
      return extractRecognitionInfo({
        id: first.id,
        ...(first.data() as Omit<CustomerRecord, 'id'>),
      });
    }
  } catch {
    return null;
  }

  return null;
}

export async function fetchDoNotCallPhoneSet(
  firestore: Firestore,
  tenantId: string,
): Promise<Set<string>> {
  const set = new Set<string>();
  if (!tenantId) return set;
  try {
    const snap = await getDocs(
      query(
        collection(firestore, 'tenants', tenantId, 'customers'),
        where('doNotCall', '==', true),
      ),
    );
    for (const d of snap.docs) {
      const norm = d.data()?.normalizedPhone;
      if (typeof norm === 'string' && norm) {
        set.add(norm);
      }
    }
  } catch (err) {
    console.warn('Could not load DNC phone set:', err);
  }
  return set;
}

export interface ParsedCrmImportRow {
  lineNumber: number;
  rawLine: string;
  name: string;
  phone: string;
  tags: string[];
  operator: BdOperatorName;
  valid: boolean;
  isDuplicate: boolean;
  skipReason?: string;
}

export interface CrmCsvImportPreview {
  headerSkipped: boolean;
  rows: ParsedCrmImportRow[];
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
}

function splitFlexibleCsvLine(line: string, delimiter: string): string[] {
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

function detectImportDelimiter(line: string): string {
  if (line.includes('\t')) return '\t';
  if (line.includes(';') && !line.includes(',')) return ';';
  if (line.includes('|') && !line.includes(',')) return '|';
  return ',';
}

function looksLikeCrmHeaderRow(cells: string[]): boolean {
  if (cells.length < 2) return false;
  const c0 = (cells[0] || '').toLowerCase();
  const c1 = normalizeDigitsToEnglish(cells[1] || '').toLowerCase();
  if (normalizeBdPhone(c1).valid || normalizeBdPhone(c0).valid) return false;
  const keywords = ['name', 'নাম', 'phone', 'mobile', 'মোবাইল', 'ফোন', 'tag', 'ট্যাগ'];
  return keywords.some((kw) => c0.includes(kw) || c1.includes(kw));
}

/**
 * Parses CRM import lines (`name, phone, tag`) with live duplicate/invalid breakdown.
 */
export function parseCustomerCrmImportCsv(
  rawText: string,
  existingCustomerPhones: Set<string>,
): CrmCsvImportPreview {
  const lines = rawText.split(/\r?\n/);
  const rows: ParsedCrmImportRow[] = [];
  const seenInCsv = new Set<string>();
  let headerSkipped = false;
  let checkedFirst = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine) continue;

    const delimiter = detectImportDelimiter(rawLine);
    const cells = splitFlexibleCsvLine(rawLine, delimiter);

    if (!checkedFirst) {
      checkedFirst = true;
      if (looksLikeCrmHeaderRow(cells)) {
        headerSkipped = true;
        continue;
      }
    }

    if (cells.length < 2) {
      // Allow single phone-only lines if valid BD phone
      const lonePhone = normalizeBdPhone(normalizeDigitsToEnglish(cells[0] || ''));
      if (!lonePhone.valid) {
        rows.push({
          lineNumber: i + 1,
          rawLine,
          name: cells[0] || '—',
          phone: '—',
          tags: [],
          operator: 'অন্যান্য',
          valid: false,
          isDuplicate: false,
          skipReason: 'কমপক্ষে নাম ও সঠিক মোবাইল নাম্বার দিন',
        });
        continue;
      }
      const normPhone = lonePhone.normalized;
      if (existingCustomerPhones.has(normPhone) || seenInCsv.has(normPhone)) {
        rows.push({
          lineNumber: i + 1,
          rawLine,
          name: '',
          phone: normPhone,
          tags: [],
          operator: detectBdOperator(normPhone),
          valid: false,
          isDuplicate: true,
          skipReason: existingCustomerPhones.has(normPhone)
            ? 'কাস্টমার বইয়ে আগেই আছে'
            : 'একই ফাইলে ডুপ্লিকেট নাম্বার',
        });
        continue;
      }
      seenInCsv.add(normPhone);
      rows.push({
        lineNumber: i + 1,
        rawLine,
        name: '',
        phone: normPhone,
        tags: [],
        operator: detectBdOperator(normPhone),
        valid: true,
        isDuplicate: false,
      });
      continue;
    }

    // Support both (name, phone, tag) and (phone, name, tag)
    const c0Phone = normalizeBdPhone(normalizeDigitsToEnglish(cells[0] || ''));
    const c1Phone = normalizeBdPhone(normalizeDigitsToEnglish(cells[1] || ''));
    const phoneFirst = c0Phone.valid && !c1Phone.valid;

    const rawName = (phoneFirst ? cells[1] : cells[0]) || '';
    const rawPhone = normalizeDigitsToEnglish((phoneFirst ? cells[0] : cells[1]) || '');
    const rawTags = (cells[2] || '')
      .split(/[\/|;+]/)
      .map((t) => t.trim().slice(0, 40))
      .filter((t) => t.length > 0)
      .slice(0, 10);

    const phoneRes = normalizeBdPhone(rawPhone);
    if (!phoneRes.valid) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        name: rawName.trim().slice(0, 120) || '—',
        phone: rawPhone || '—',
        tags: rawTags,
        operator: 'অন্যান্য',
        valid: false,
        isDuplicate: false,
        skipReason: phoneRes.error || 'সঠিক মোবাইল নাম্বার নয়',
      });
      continue;
    }

    const normPhone = phoneRes.normalized;
    const op = detectBdOperator(normPhone);

    if (existingCustomerPhones.has(normPhone) || seenInCsv.has(normPhone)) {
      rows.push({
        lineNumber: i + 1,
        rawLine,
        name: rawName.trim().slice(0, 120),
        phone: normPhone,
        tags: rawTags,
        operator: op,
        valid: false,
        isDuplicate: true,
        skipReason: existingCustomerPhones.has(normPhone)
          ? 'কাস্টমার বইয়ে আগেই আছে'
          : 'একই তালিকায় ডুপ্লিকেট নাম্বার',
      });
      continue;
    }

    seenInCsv.add(normPhone);
    rows.push({
      lineNumber: i + 1,
      rawLine,
      name: sanitizeCustomerName(rawName).slice(0, 120),
      phone: normPhone,
      tags: rawTags,
      operator: op,
      valid: true,
      isDuplicate: false,
    });
  }

  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const r of rows) {
    if (r.valid) validCount += 1;
    else if (r.isDuplicate) duplicateCount += 1;
    else invalidCount += 1;
  }

  return {
    headerSkipped,
    rows,
    validCount,
    duplicateCount,
    invalidCount,
  };
}

export async function importCustomersToCrmBatch(
  firestore: Firestore,
  tenantId: string,
  validRows: ParsedCrmImportRow[],
  source: CustomerSourceType = 'csv',
): Promise<number> {
  const rowsToWrite = validRows.filter((r) => r.valid);
  if (!tenantId || rowsToWrite.length === 0) return 0;

  let written = 0;
  // Firestore writeBatch limit is 500 ops
  for (let i = 0; i < rowsToWrite.length; i += 400) {
    const chunk = rowsToWrite.slice(i, i + 400);
    const batch = writeBatch(firestore);
    for (const row of chunk) {
      const customerId = getCanonicalCustomerId(row.phone);
      const ref = doc(firestore, 'tenants', tenantId, 'customers', customerId);
      batch.set(ref, {
        customerId,
        tenantId,
        phone: row.phone,
        normalizedPhone: row.phone,
        name: row.name,
        operator: row.operator,
        firstCallAt: null,
        lastCallAt: null,
        lastCallStatus: null,
        lastCallSummary: null,
        lastCallChannel: null,
        totalCalls: 0,
        confirmedOrders: 0,
        cancelledOrders: 0,
        noAnswerCalls: 0,
        totalValueBdt: 0,
        tags: row.tags,
        preferredTime: null,
        address: null,
        doNotCall: false,
        doNotCallAt: null,
        source,
        syncedCallIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      written += 1;
    }
    await batch.commit();
  }

  return written;
}

export function escapeCrmCsvCell(raw: string | number | null | undefined): string {
  let value = raw === null || raw === undefined ? '' : String(raw);
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export const CRM_CSV_HEADERS = [
  'নাম',
  'মোবাইল',
  'অপারেটর',
  'মোট কল',
  'কনফার্ম অর্ডার',
  'বাতিল অর্ডার',
  'মোট মূল্য (৳)',
  'ট্যাগ',
  'পছন্দের সময়',
  'ঠিকানা',
  'শেষ কল',
  'কল করবেন না',
];

export function buildCustomersCsvContent(customers: CustomerRecord[]): string {
  const rows = customers.map((c) => {
    const lastDate = parseDateValue(c.lastCallAt);
    const lastLabel = lastDate
      ? `${formatShortBanglaDate(lastDate)} ${formatCallTime(lastDate)}`
      : '—';

    return [
      escapeCrmCsvCell(c.name || 'নাম অজানা'),
      escapeCrmCsvCell(c.normalizedPhone || c.phone),
      escapeCrmCsvCell(c.operator || detectBdOperator(c.normalizedPhone)),
      escapeCrmCsvCell(c.totalCalls ?? 0),
      escapeCrmCsvCell(c.confirmedOrders ?? 0),
      escapeCrmCsvCell(c.cancelledOrders ?? 0),
      escapeCrmCsvCell(c.totalValueBdt ?? 0),
      escapeCrmCsvCell((c.tags || []).join(' | ')),
      escapeCrmCsvCell(c.preferredTime || ''),
      escapeCrmCsvCell(c.address || ''),
      escapeCrmCsvCell(lastLabel),
      escapeCrmCsvCell(c.doNotCall ? 'হ্যাঁ' : 'না'),
    ].join(',');
  });

  return `\uFEFF${CRM_CSV_HEADERS.map(escapeCrmCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
}

export async function exportCustomersToCsvWithAudit(
  firestore: Firestore,
  params: {
    tenantId: string;
    customers: CustomerRecord[];
    actorUid: string;
    actorName: string;
    actorRole: 'owner' | 'staff';
    businessName?: string;
    filterSummary: string;
  },
): Promise<void> {
  if (params.customers.length === 0) return;

  // Write mandatory audit log first (enforced by firestore.rules)
  await addDoc(collection(firestore, 'tenants', params.tenantId, 'crmExportLogs'), {
    tenantId: params.tenantId,
    actorUid: params.actorUid,
    actorName: (params.actorName || 'User').slice(0, 100),
    actorRole: params.actorRole,
    exportedCount: params.customers.length,
    filterSummary: (params.filterSummary || 'সব কাস্টমার').slice(0, 200),
    createdAt: serverTimestamp(),
  });

  const csvContent = buildCustomersCsvContent(params.customers);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const safeSlug =
    (params.businessName || 'xona')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'xona';
  const todayStr = new Date().toISOString().slice(0, 10);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeSlug}-customers-${todayStr}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface DuplicateCustomerGroup {
  normalizedPhone: string;
  docs: CustomerRecord[];
}

export function findDuplicateCustomerGroups(
  customers: CustomerRecord[],
): DuplicateCustomerGroup[] {
  const byPhone = new Map<string, CustomerRecord[]>();
  for (const c of customers) {
    const key = c.normalizedPhone || normalizeBdPhone(c.phone).normalized;
    if (!key) continue;
    const arr = byPhone.get(key) || [];
    arr.push(c);
    byPhone.set(key, arr);
  }
  const groups: DuplicateCustomerGroup[] = [];
  for (const [normalizedPhone, docs] of byPhone.entries()) {
    if (docs.length > 1) {
      groups.push({ normalizedPhone, docs });
    }
  }
  return groups;
}

export async function mergeDuplicateCustomers(
  firestore: Firestore,
  tenantId: string,
  normalizedPhone: string,
  docsToMerge: CustomerRecord[],
): Promise<string> {
  const canonicalId = getCanonicalCustomerId(normalizedPhone);
  if (docsToMerge.length <= 1) return canonicalId;

  // Sort newest updated / highest totalCalls first so latest metadata wins
  const sorted = [...docsToMerge].sort((a, b) => {
    const aMs = parseDateValue(a.lastCallAt)?.getTime() ?? 0;
    const bMs = parseDateValue(b.lastCallAt)?.getTime() ?? 0;
    if (bMs !== aMs) return bMs - aMs;
    return (b.totalCalls || 0) - (a.totalCalls || 0);
  });

  const primary = sorted.find((d) => d.id === canonicalId) || sorted[0];

  const mergedName =
    sorted.map((d) => sanitizeCustomerName(d.name)).find((n) => n.length > 0) || '';
  const mergedTags = Array.from(
    new Set(sorted.flatMap((d) => (Array.isArray(d.tags) ? d.tags : []))),
  ).slice(0, 20);
  const mergedSyncedIds = Array.from(
    new Set(sorted.flatMap((d) => (Array.isArray(d.syncedCallIds) ? d.syncedCallIds : []))),
  ).slice(-50);

  let minFirstDate: Date | null = null;
  let maxLastDate: Date | null = null;
  let totalCalls = 0;
  let confirmedOrders = 0;
  let cancelledOrders = 0;
  let noAnswerCalls = 0;
  let totalValueBdt = 0;

  for (const d of sorted) {
    const fDate = parseDateValue(d.firstCallAt);
    if (fDate && (!minFirstDate || fDate.getTime() < minFirstDate.getTime())) {
      minFirstDate = fDate;
    }
    const lDate = parseDateValue(d.lastCallAt);
    if (lDate && (!maxLastDate || lDate.getTime() > maxLastDate.getTime())) {
      maxLastDate = lDate;
    }
    totalCalls += d.totalCalls || 0;
    confirmedOrders += d.confirmedOrders || 0;
    cancelledOrders += d.cancelledOrders || 0;
    noAnswerCalls += d.noAnswerCalls || 0;
    totalValueBdt += d.totalValueBdt || 0;
  }

  const latestSummaryDoc = sorted.find((d) => (d.lastCallSummary || '').trim().length > 0);
  const preferredTimeDoc = sorted.find((d) => (d.preferredTime || '').trim().length > 0);
  const addressDoc = sorted.find((d) => (d.address || '').trim().length > 0);
  const dncDoc = sorted.find((d) => d.doNotCall);

  const canonicalRef = doc(firestore, 'tenants', tenantId, 'customers', canonicalId);

  // Move notes from non-canonical duplicates to canonical customer doc
  for (const d of sorted) {
    if (d.id === canonicalId) continue;
    const notesSnap = await getDocs(
      collection(firestore, 'tenants', tenantId, 'customers', d.id, 'notes'),
    );
    if (!notesSnap.empty) {
      const batch = writeBatch(firestore);
      for (const noteDoc of notesSnap.docs) {
        const nd = noteDoc.data() as Omit<CustomerNoteRecord, 'id'>;
        const targetNoteRef = doc(
          collection(firestore, 'tenants', tenantId, 'customers', canonicalId, 'notes'),
        );
        batch.set(targetNoteRef, {
          customerId: canonicalId,
          tenantId,
          text: nd.text,
          authorUid: nd.authorUid,
          authorName: nd.authorName,
          createdAt: nd.createdAt ?? serverTimestamp(),
        });
        batch.delete(noteDoc.ref);
      }
      await batch.commit();
    }
  }

  const batch = writeBatch(firestore);
  batch.set(canonicalRef, {
    customerId: canonicalId,
    tenantId,
    phone: normalizedPhone,
    normalizedPhone,
    name: mergedName,
    operator: detectBdOperator(normalizedPhone),
    firstCallAt: minFirstDate ? Timestamp.fromDate(minFirstDate) : null,
    lastCallAt: maxLastDate ? Timestamp.fromDate(maxLastDate) : null,
    lastCallStatus: sorted[0]?.lastCallStatus ?? null,
    lastCallSummary: latestSummaryDoc?.lastCallSummary ?? null,
    lastCallChannel: sorted[0]?.lastCallChannel ?? null,
    totalCalls,
    confirmedOrders,
    cancelledOrders,
    noAnswerCalls,
    totalValueBdt: Math.round(totalValueBdt * 100) / 100,
    tags: mergedTags,
    preferredTime: preferredTimeDoc?.preferredTime ?? null,
    address: addressDoc?.address ?? null,
    doNotCall: Boolean(dncDoc),
    doNotCallAt: dncDoc?.doNotCallAt ?? null,
    source: primary.source || 'call',
    syncedCallIds: mergedSyncedIds,
    createdAt: primary.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const d of sorted) {
    if (d.id !== canonicalId) {
      batch.delete(doc(firestore, 'tenants', tenantId, 'customers', d.id));
    }
  }

  await batch.commit();
  return canonicalId;
}

export async function deleteCustomerCardOnly(
  firestore: Firestore,
  tenantId: string,
  customer: CustomerRecord,
  anonymiseCalls: boolean,
): Promise<{ deletedNotes: number; anonymisedCalls: number }> {
  let deletedNotes = 0;
  let anonymisedCalls = 0;

  // 1. Delete notes subcollection first
  const notesSnap = await getDocs(
    collection(firestore, 'tenants', tenantId, 'customers', customer.id, 'notes'),
  );
  if (!notesSnap.empty) {
    for (let i = 0; i < notesSnap.docs.length; i += 400) {
      const batch = writeBatch(firestore);
      for (const nd of notesSnap.docs.slice(i, i + 400)) {
        batch.delete(nd.ref);
        deletedNotes += 1;
      }
      await batch.commit();
    }
  }

  // 2. Delete CRM card only
  await deleteDoc(doc(firestore, 'tenants', tenantId, 'customers', customer.id));

  // 3. Optionally anonymise matching call history docs (never deletes call history)
  if (anonymiseCalls && customer.normalizedPhone) {
    const variants = buildPhoneQueryVariants(customer.normalizedPhone);
    try {
      const callsSnap = await getDocs(
        query(
          collection(firestore, 'tenants', tenantId, 'calls'),
          where('customerPhone', 'in', variants),
          limit(100),
        ),
      );
      if (!callsSnap.empty) {
        const batch = writeBatch(firestore);
        for (const callDoc of callsSnap.docs) {
          batch.update(callDoc.ref, { customerName: 'অজ্ঞাত কাস্টমার' });
          anonymisedCalls += 1;
        }
        await batch.commit();
      }
    } catch (err) {
      console.warn('Could not anonymise tenant calls:', err);
    }
  }

  return { deletedNotes, anonymisedCalls };
}

export async function deleteAccountAndAllCrmData(
  firestore: Firestore,
  authUser: User,
  tenantId: string,
  passwordForReauth?: string,
): Promise<void> {
  if (passwordForReauth && authUser.email) {
    const cred = EmailAuthProvider.credential(authUser.email, passwordForReauth);
    await reauthenticateWithCredential(authUser, cred);
  }

  // Delete all customers + notes subcollections
  const customersSnap = await getDocs(collection(firestore, 'tenants', tenantId, 'customers'));
  for (const custDoc of customersSnap.docs) {
    const notesSnap = await getDocs(
      collection(firestore, 'tenants', tenantId, 'customers', custDoc.id, 'notes'),
    );
    if (!notesSnap.empty) {
      for (let i = 0; i < notesSnap.docs.length; i += 400) {
        const batch = writeBatch(firestore);
        for (const n of notesSnap.docs.slice(i, i + 400)) {
          batch.delete(n.ref);
        }
        await batch.commit();
      }
    }
    await deleteDoc(custDoc.ref);
  }

  // Delete CRM export logs
  const exportSnap = await getDocs(collection(firestore, 'tenants', tenantId, 'crmExportLogs'));
  if (!exportSnap.empty) {
    for (let i = 0; i < exportSnap.docs.length; i += 400) {
      const batch = writeBatch(firestore);
      for (const l of exportSnap.docs.slice(i, i + 400)) {
        batch.delete(l.ref);
      }
      await batch.commit();
    }
  }

  // Delete user link doc and tenant doc
  await deleteDoc(doc(firestore, 'users', authUser.uid));
  await deleteDoc(doc(firestore, 'tenants', tenantId));

  // Delete Firebase Auth account last
  await deleteUser(authUser);
}

export function formatBdtCompact(amount: number): string {
  const safe = Math.max(0, Math.round(amount || 0));
  return `৳${toBanglaNumber(safe.toLocaleString('en-US'))}`;
}

export async function addCustomerNote(
  firestore: Firestore,
  params: {
    tenantId: string;
    customerId: string;
    text: string;
    authorUid: string;
    authorName: string;
  },
): Promise<void> {
  const clean = params.text.trim().slice(0, 1000);
  if (!clean) return;
  await addDoc(
    collection(firestore, 'tenants', params.tenantId, 'customers', params.customerId, 'notes'),
    {
      customerId: params.customerId,
      tenantId: params.tenantId,
      text: clean,
      authorUid: params.authorUid,
      authorName: (params.authorName || 'স্টাফ').slice(0, 100),
      createdAt: serverTimestamp(),
    },
  );
}

export async function updateCustomerCrmFields(
  firestore: Firestore,
  tenantId: string,
  customerId: string,
  patch: Partial<{
    name: string;
    tags: string[];
    preferredTime: string | null;
    address: string | null;
    doNotCall: boolean;
  }>,
): Promise<void> {
  const ref = doc(firestore, 'tenants', tenantId, 'customers', customerId);
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.name !== undefined) {
    updatePayload.name = patch.name.trim().slice(0, 120);
  }
  if (patch.tags !== undefined) {
    updatePayload.tags = Array.from(
      new Set(patch.tags.map((t) => t.trim().slice(0, 40)).filter((t) => t.length > 0)),
    ).slice(0, 20);
  }
  if (patch.preferredTime !== undefined) {
    const pt = patch.preferredTime ? patch.preferredTime.trim().slice(0, 120) : null;
    updatePayload.preferredTime = pt || null;
  }
  if (patch.address !== undefined) {
    const addr = patch.address ? patch.address.trim().slice(0, 300) : null;
    updatePayload.address = addr || null;
  }
  if (patch.doNotCall !== undefined) {
    updatePayload.doNotCall = Boolean(patch.doNotCall);
    updatePayload.doNotCallAt = patch.doNotCall ? serverTimestamp() : null;
  }

  await updateDoc(ref, updatePayload);
}
