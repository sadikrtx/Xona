import {
  arrayUnion,
  doc,
  runTransaction,
  serverTimestamp,
  updateDoc,
  type Firestore,
  type Timestamp,
} from 'firebase/firestore';
import type {
  IncomingCallRecord,
  StaffAvailability,
  StaffInviteRecord,
  StaffMemberRecord,
} from '../types/xona';

export const PRESENCE_HEARTBEAT_INTERVAL_MS = 20_000;
export const PRESENCE_ONLINE_WINDOW_MS = 60_000;
export const INCOMING_RING_TIMEOUT_MS = 45_000;

export type EffectivePresenceStatus = 'available' | 'busy' | 'away' | 'offline';

export interface EffectivePresenceMeta {
  status: EffectivePresenceStatus;
  isOnline: boolean;
  label: string;
  ringClass: string;
  dotClass: string;
  badgeClass: string;
}

export function getTimestampMs(value?: Timestamp | string | null): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object' && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  if (typeof value === 'object' && typeof value.toDate === 'function') {
    return value.toDate().getTime();
  }
  return 0;
}

export function isStaffOnline(
  staff: Pick<StaffMemberRecord, 'lastSeenAt' | 'active'>,
  nowMs: number = Date.now(),
): boolean {
  if (!staff.active) return false;
  const lastSeenMs = getTimestampMs(staff.lastSeenAt);
  if (lastSeenMs <= 0) return false;
  return nowMs - lastSeenMs <= PRESENCE_ONLINE_WINDOW_MS;
}

export function getEffectivePresence(
  staff: Pick<StaffMemberRecord, 'active' | 'availability' | 'lastSeenAt'>,
  nowMs: number = Date.now(),
): EffectivePresenceMeta {
  if (!staff.active) {
    return {
      status: 'offline',
      isOnline: false,
      label: 'নিষ্ক্রিয়',
      ringClass: 'ring-2 ring-[#7D928C]/40',
      dotClass: 'bg-[#7D928C]',
      badgeClass: 'bg-[#7D928C]/14 text-[#4C6B64] dark:text-[#98B2AB]',
    };
  }

  const online = isStaffOnline(staff, nowMs);
  if (!online) {
    return {
      status: 'offline',
      isOnline: false,
      label: 'অফলাইন',
      ringClass: 'ring-2 ring-[#7D928C]/45',
      dotClass: 'bg-[#7D928C]',
      badgeClass: 'bg-[#7D928C]/14 text-[#4C7169] dark:text-[#98B2AB]',
    };
  }

  const availability: StaffAvailability = staff.availability || 'available';

  if (availability === 'busy') {
    return {
      status: 'busy',
      isOnline: true,
      label: 'ব্যস্ত',
      ringClass: 'ring-[3px] ring-[#E4572E] shadow-[0_0_16px_-2px_rgba(228,87,46,0.62)]',
      dotClass: 'bg-[#E4572E]',
      badgeClass: 'bg-[#E4572E]/16 text-[#B53714] dark:text-[#FF9E82]',
    };
  }

  if (availability === 'away') {
    return {
      status: 'away',
      isOnline: true,
      label: 'দূরে',
      ringClass: 'ring-[3px] ring-[#F59E0B] shadow-[0_0_14px_-2px_rgba(245,158,11,0.52)]',
      dotClass: 'bg-[#F59E0B]',
      badgeClass: 'bg-[#F59E0B]/16 text-[#9A6006] dark:text-[#FCD34D]',
    };
  }

  return {
    status: 'available',
    isOnline: true,
    label: 'উপলব্ধ',
    ringClass: 'ring-[3px] ring-[#E9A426] shadow-[0_0_18px_-2px_rgba(233,164,38,0.68)]',
    dotClass: 'bg-[#2FBF71]',
    badgeClass: 'bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8]',
  };
}

export function getStaffInitials(name?: string | null, email?: string | null): string {
  const clean = (name || '').trim();
  if (clean) {
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      const a = Array.from(parts[0])[0] ?? '';
      const b = Array.from(parts[1])[0] ?? '';
      return `${a}${b}`.toUpperCase();
    }
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const cleanEmail = (email || '').trim();
  return (Array.from(cleanEmail)[0] ?? 'S').toUpperCase();
}

export function getNextAvailableExtension(
  staffList: Pick<StaffMemberRecord, 'extension'>[],
  invites: Pick<StaffInviteRecord, 'extension' | 'status'>[] = [],
): number {
  const used = new Set<number>([100]);
  for (const s of staffList) {
    if (typeof s.extension === 'number' && Number.isFinite(s.extension)) {
      used.add(Math.trunc(s.extension));
    }
  }
  for (const inv of invites) {
    if (inv.status === 'pending' && typeof inv.extension === 'number' && Number.isFinite(inv.extension)) {
      used.add(Math.trunc(inv.extension));
    }
  }

  let candidate = 101;
  while (used.has(candidate) && candidate <= 9999) {
    candidate += 1;
  }
  return candidate;
}

export function validateExtensionInput(
  rawValue: string | number,
  staffList: Pick<StaffMemberRecord, 'uid' | 'extension'>[],
  invites: Pick<StaffInviteRecord, 'extension' | 'status'>[],
  excludeStaffUid?: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = String(rawValue).trim();
  if (!/^\d{3,4}$/.test(trimmed)) {
    return {
      ok: false,
      error: 'এক্সটেনশন ১০০ থেকে ৯৯৯৯-এর মধ্যে একটি সংখ্যা হতে হবে',
    };
  }
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 100 || num > 9999) {
    return {
      ok: false,
      error: 'এক্সটেনশন ১০০ থেকে ৯৯৯৯-এর মধ্যে হতে হবে',
    };
  }

  const takenByStaff = staffList.some(
    (s) => s.uid !== excludeStaffUid && s.extension === num,
  );
  if (takenByStaff) {
    return {
      ok: false,
      error: `এক্সটেনশন ${num} ইতিমধ্যে অন্য একজন স্টাফ ব্যবহার করছেন`,
    };
  }

  const takenByInvite = invites.some(
    (inv) => inv.status === 'pending' && inv.extension === num,
  );
  if (takenByInvite) {
    return {
      ok: false,
      error: `এক্সটেনশন ${num} ইতিমধ্যে একটি পেন্ডিং আমন্ত্রণে বরাদ্দ আছে`,
    };
  }

  return { ok: true, value: num };
}

export function generateSecureToken(length = 28): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const chars: string[] = [];
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      chars.push(alphabet[bytes[i] % alphabet.length]);
    }
  } else {
    for (let i = 0; i < length; i += 1) {
      chars.push(alphabet[Math.floor(Math.random() * alphabet.length)]);
    }
  }
  return chars.join('');
}

export function buildInviteUrl(origin: string, token: string): string {
  const base = origin.replace(/\/+$/, '');
  return `${base}/invite/${token}`;
}

export function normalizeInviteBdPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw
    .replace(/[০-৯]/g, (ch) => String('০১২৩৪৫৬৭৮৯'.indexOf(ch)))
    .replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) {
    return digits;
  }
  if (digits.length === 13 && digits.startsWith('8801')) {
    return digits.slice(2);
  }
  if (digits.length === 10 && digits.startsWith('1')) {
    return `0${digits}`;
  }
  return null;
}

export function buildWhatsAppShareUrl(
  businessName: string,
  inviteeName: string,
  extension: number,
  inviteUrl: string,
  recipientPhone?: string | null,
): string {
  const msg = `আসসালামু আলাইকুম ${inviteeName}, ${businessName}-এর Xona স্টাফ প্যানেলে আপনাকে আমন্ত্রণ জানানো হয়েছে (Extension: ${extension})। নিচের লিংক থেকে অ্যাকাউন্ট চালু করুন:\n${inviteUrl}`;
  const normalized = normalizeInviteBdPhone(recipientPhone);
  const target = normalized ? `88${normalized}` : '';
  return `https://wa.me/${target}?text=${encodeURIComponent(msg)}`;
}

export function buildSmsShareUrl(
  businessName: string,
  inviteeName: string,
  extension: number,
  inviteUrl: string,
  recipientPhone: string,
): string {
  const normalized = normalizeInviteBdPhone(recipientPhone) || recipientPhone.replace(/\D/g, '');
  const msg = `${businessName}-এর Xona স্টাফ আমন্ত্রণ (Ext ${extension}): ${inviteeName}, চালু করতে খুলুন: ${inviteUrl}`;
  return `sms:${normalized}?body=${encodeURIComponent(msg)}`;
}

export function getEligibleRingRecipients(
  staffList: StaffMemberRecord[],
  declinedBy: string[],
  nowMs: number = Date.now(),
): StaffMemberRecord[] {
  const declinedSet = new Set(declinedBy);
  return staffList.filter(
    (s) =>
      s.active &&
      s.ringGroup &&
      s.availability === 'available' &&
      isStaffOnline(s, nowMs) &&
      !declinedSet.has(s.uid),
  );
}

export function shouldShowIncomingPopup(
  call: IncomingCallRecord,
  myStaff: StaffMemberRecord | null,
  hasMyActiveAnsweredCall: boolean,
  nowMs: number = Date.now(),
  options?: { isOwner?: boolean; currentUid?: string | null },
): boolean {
  if (hasMyActiveAnsweredCall) return false;
  if (call.status !== 'ringing') return false;

  const myUid = myStaff?.uid || options?.currentUid || '';
  if (myUid && Array.isArray(call.declinedBy) && call.declinedBy.includes(myUid)) {
    return false;
  }

  if (myStaff) {
    if (!myStaff.active || !myStaff.ringGroup) {
      return false;
    }
    // Owners with no active answered call should not miss rings due to a stale 'busy' state from an earlier closed tab
    const isStaleOwnerBusy = Boolean(options?.isOwner) && myStaff.availability === 'busy';
    if (myStaff.availability !== 'available' && !isStaleOwnerBusy) {
      return false;
    }
  } else if (!options?.isOwner) {
    return false;
  }

  const createdMs = getTimestampMs(call.createdAt);
  if (createdMs > 0 && nowMs - createdMs >= INCOMING_RING_TIMEOUT_MS + 1500) {
    return false;
  }
  return true;
}

export async function ensureOwnerStaffRecord(
  firestore: Firestore,
  tenantId: string,
  ownerUid: string,
  ownerName: string,
  ownerEmail: string,
): Promise<void> {
  const staffRef = doc(firestore, 'tenants', tenantId, 'staff', ownerUid);
  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(staffRef);
    if (snap.exists()) {
      // Never overwrite an existing owner record
      return;
    }
    tx.set(staffRef, {
      uid: ownerUid,
      email: ownerEmail.trim().toLowerCase(),
      name: ownerName.trim() || 'মালিক',
      extension: 100,
      role: 'owner',
      active: true,
      ringGroup: true,
      availability: 'available',
      lastSeenAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
  });
}

export type AnswerLockResult =
  | { won: true }
  | { won: false; status: string; answeredByName: string | null };

export async function answerIncomingCallTx(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  myUid: string,
  myName: string,
  options?: { skipStaffDocUpdate?: boolean; isOwner?: boolean },
): Promise<AnswerLockResult> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);
  const staffRef = doc(firestore, 'tenants', tenantId, 'staff', myUid);

  return runTransaction(firestore, async (tx) => {
    const callSnap = await tx.get(callRef);
    if (!callSnap.exists()) {
      return { won: false, status: 'missing', answeredByName: null };
    }
    const callData = callSnap.data() as IncomingCallRecord;
    if (callData.status !== 'ringing') {
      return {
        won: false,
        status: callData.status,
        answeredByName: callData.answeredByName ?? null,
      };
    }

    let shouldUpdateStaff = false;
    if (!options?.skipStaffDocUpdate) {
      const staffSnap = await tx.get(staffRef);
      if (staffSnap.exists() && staffSnap.data()?.active === true) {
        shouldUpdateStaff = true;
      } else if (!options?.isOwner) {
        throw new Error('inactive-staff');
      }
    }

    tx.update(callRef, {
      status: 'answered',
      answeredBy: myUid,
      answeredByName: myName.trim() || 'স্টাফ',
      answeredAt: serverTimestamp(),
    });

    if (shouldUpdateStaff) {
      tx.update(staffRef, {
        availability: 'busy',
        lastSeenAt: serverTimestamp(),
      });
    }

    return { won: true };
  });
}

export async function declineIncomingCallTx(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  myUid: string,
  staffList: StaffMemberRecord[],
  nowMs: number = Date.now(),
): Promise<{ markedMissed: boolean }> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);

  return runTransaction(firestore, async (tx) => {
    const callSnap = await tx.get(callRef);
    if (!callSnap.exists()) {
      return { markedMissed: false };
    }
    const callData = callSnap.data() as IncomingCallRecord;
    if (callData.status !== 'ringing') {
      return { markedMissed: false };
    }

    const existingDeclined = Array.isArray(callData.declinedBy) ? callData.declinedBy : [];
    const nextDeclined = existingDeclined.includes(myUid)
      ? existingDeclined
      : [...existingDeclined, myUid];

    const remaining = getEligibleRingRecipients(staffList, nextDeclined, nowMs);

    if (remaining.length === 0) {
      tx.update(callRef, {
        status: 'missed',
        declinedBy: nextDeclined,
        endedAt: serverTimestamp(),
      });
      return { markedMissed: true };
    }

    tx.update(callRef, {
      declinedBy: nextDeclined,
    });
    return { markedMissed: false };
  });
}

export async function timeoutIncomingCallTx(
  firestore: Firestore,
  tenantId: string,
  callId: string,
): Promise<boolean> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);

  return runTransaction(firestore, async (tx) => {
    const callSnap = await tx.get(callRef);
    if (!callSnap.exists()) return false;
    const callData = callSnap.data() as IncomingCallRecord;
    if (callData.status !== 'ringing') return false;

    tx.update(callRef, {
      status: 'missed',
      endedAt: serverTimestamp(),
    });
    return true;
  });
}

export async function endAnsweredCallTx(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  myUid: string,
  durationSeconds: number,
  options?: { skipStaffDocUpdate?: boolean },
): Promise<void> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);
  const staffRef = doc(firestore, 'tenants', tenantId, 'staff', myUid);

  await runTransaction(firestore, async (tx) => {
    const callSnap = await tx.get(callRef);
    let shouldUpdateStaff = false;
    if (!options?.skipStaffDocUpdate) {
      const staffSnap = await tx.get(staffRef);
      shouldUpdateStaff = staffSnap.exists() && staffSnap.data()?.active === true;
    }

    if (callSnap.exists()) {
      const callData = callSnap.data() as IncomingCallRecord;
      if (callData.status === 'answered') {
        tx.update(callRef, {
          status: 'ended',
          endedAt: serverTimestamp(),
          durationSeconds: Math.max(0, Math.round(durationSeconds)),
        });
      }
    }

    if (shouldUpdateStaff) {
      tx.update(staffRef, {
        availability: 'available',
        lastSeenAt: serverTimestamp(),
      });
    }
  });
}

export async function releaseAnsweredCallLockTx(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  myUid: string,
  staffList: StaffMemberRecord[],
  nowMs: number = Date.now(),
  options?: { skipStaffDocUpdate?: boolean },
): Promise<{ markedMissed: boolean }> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);
  const staffRef = doc(firestore, 'tenants', tenantId, 'staff', myUid);

  return runTransaction(firestore, async (tx) => {
    const callSnap = await tx.get(callRef);
    let shouldUpdateStaff = false;
    if (!options?.skipStaffDocUpdate) {
      const staffSnap = await tx.get(staffRef);
      shouldUpdateStaff = staffSnap.exists() && staffSnap.data()?.active === true;
    }

    let markedMissed = false;

    if (callSnap.exists()) {
      const callData = callSnap.data() as IncomingCallRecord;
      if (callData.status === 'answered' && callData.answeredBy === myUid) {
        const existingDeclined = Array.isArray(callData.declinedBy) ? callData.declinedBy : [];
        const nextDeclined = existingDeclined.includes(myUid)
          ? existingDeclined
          : [...existingDeclined, myUid];

        const createdMs = getTimestampMs(callData.createdAt);
        const withinRingWindow =
          createdMs <= 0 || nowMs - createdMs < INCOMING_RING_TIMEOUT_MS - 1500;
        const remaining = getEligibleRingRecipients(staffList, nextDeclined, nowMs);

        if (withinRingWindow && remaining.length > 0) {
          tx.update(callRef, {
            status: 'ringing',
            answeredBy: null,
            answeredByName: null,
            answeredAt: null,
            staffAnswer: null,
            declinedBy: nextDeclined,
          });
        } else {
          markedMissed = true;
          tx.update(callRef, {
            status: 'missed',
            answeredBy: null,
            answeredByName: null,
            answeredAt: null,
            staffAnswer: null,
            declinedBy: nextDeclined,
            endedAt: serverTimestamp(),
          });
        }
      }
    }

    if (shouldUpdateStaff) {
      tx.update(staffRef, {
        availability: 'available',
        lastSeenAt: serverTimestamp(),
      });
    }

    return { markedMissed };
  });
}

export async function writeStaffWebRtcAnswer(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  answer: RTCSessionDescriptionInit,
): Promise<void> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);
  await updateDoc(callRef, {
    staffAnswer: JSON.stringify(answer),
  });
}

export async function appendStaffWebRtcIce(
  firestore: Firestore,
  tenantId: string,
  callId: string,
  candidateJson: string,
): Promise<void> {
  const callRef = doc(firestore, 'tenants', tenantId, 'incomingCalls', callId);
  await updateDoc(callRef, {
    staffIce: arrayUnion(candidateJson),
  });
}

export const STAFF_APP_ONLINE_WINDOW_MS = 60_000;

export interface StaffMobileAppStatus {
  installed: boolean;
  online: boolean;
  revoked: boolean;
  deviceModel: string | null;
  lastSeenLabel: string;
}

const BANGLA_DIGITS_LOCAL = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBnDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => BANGLA_DIGITS_LOCAL[Number(d)] ?? d);
}

export function formatRelativeBanglaSeen(
  ts: Timestamp | string | null | undefined,
  nowMs: number = Date.now(),
): string {
  const ms = getTimestampMs(ts);
  if (ms <= 0) return 'অজানা';
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 45) return 'এইমাত্র';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${toBnDigits(diffMin)} মিনিট আগে`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${toBnDigits(diffHour)} ঘণ্টা আগে`;
  const diffDay = Math.floor(diffHour / 24);
  return `${toBnDigits(diffDay)} দিন আগে`;
}

export function getStaffMobileAppStatus(
  member: Pick<StaffMemberRecord, 'mobileApp'>,
  nowMs: number = Date.now(),
): StaffMobileAppStatus {
  const app = member.mobileApp;
  if (!app || !app.installed || app.status !== 'active') {
    return {
      installed: false,
      online: false,
      revoked: app?.status === 'revoked',
      deviceModel: null,
      lastSeenLabel: '—',
    };
  }

  const lastSeenMs = getTimestampMs(app.lastSeenAt);
  const online = lastSeenMs > 0 && nowMs - lastSeenMs <= STAFF_APP_ONLINE_WINDOW_MS;
  return {
    installed: true,
    online,
    revoked: false,
    deviceModel: app.deviceModel || 'Android',
    lastSeenLabel: formatRelativeBanglaSeen(app.lastSeenAt, nowMs),
  };
}

export function buildStaffAppDeepLink(params: {
  tenantId: string;
  businessName: string;
  inviteToken?: string | null;
  email?: string | null;
  extension?: number | null;
}): string {
  const qs = new URLSearchParams();
  if (params.inviteToken) {
    qs.set('token', params.inviteToken.trim());
    if (params.businessName.trim()) {
      qs.set('business', params.businessName.trim());
    }
    return `xona-staff://invite?${qs.toString()}`;
  }

  qs.set('tenant', params.tenantId.trim());
  if (params.businessName.trim()) {
    qs.set('business', params.businessName.trim());
  }
  if (params.email?.trim()) {
    qs.set('email', params.email.trim().toLowerCase());
  }
  if (typeof params.extension === 'number' && Number.isFinite(params.extension)) {
    qs.set('ext', String(params.extension));
  }
  return `xona-staff://login?${qs.toString()}`;
}

