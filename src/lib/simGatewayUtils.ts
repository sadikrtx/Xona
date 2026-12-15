import {
  doc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { ACTIVE_FIREBASE_PROJECT_ID } from './environment';
import { getTimestampMs } from './staffUtils';
import type {
  SimDialCommand,
  SimGatewayLinkRecord,
  SimGatewayPointerRecord,
} from '../types/xona';

export const SIM_HEARTBEAT_INTERVAL_MS = 30_000;
export const SIM_OFFLINE_THRESHOLD_MS = 90_000;
export const SIM_PAIRING_CODE_TTL_MS = 10 * 60 * 1000;

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateSimPairingCode(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
  }
  return code;
}

export function formatPairingCodeDisplay(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

export function buildSimPairingQrPayload(code: string): string {
  return `xona-sim://pair?code=${encodeURIComponent(code)}&project=${encodeURIComponent(ACTIVE_FIREBASE_PROJECT_ID)}`;
}

export type SimGatewayEffectiveStatus = 'online' | 'busy' | 'paused' | 'offline' | 'unpaired';

export interface SimGatewayStatusMeta {
  status: SimGatewayEffectiveStatus;
  isOnline: boolean;
  canDial: boolean;
  label: string;
  detail: string;
  dotClass: string;
  textClass: string;
  lastSeenAgoLabel: string;
}

export function formatRelativeSecondsAgo(lastSeenMs: number, nowMs: number = Date.now()): string {
  if (lastSeenMs <= 0) return 'কখনো না';
  const diffSec = Math.max(0, Math.floor((nowMs - lastSeenMs) / 1000));
  if (diffSec < 10) return 'এইমাত্র';
  if (diffSec < 60) return `${diffSec} সেকেন্ড আগে`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} মিনিট আগে`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr} ঘণ্টা আগে`;
}

export function evaluateSimGatewayStatus(
  gateway: SimGatewayLinkRecord | null | undefined,
  nowMs: number = Date.now(),
): SimGatewayStatusMeta {
  if (!gateway || gateway.status !== 'active') {
    return {
      status: 'unpaired',
      isOnline: false,
      canDial: false,
      label: 'যুক্ত নয়',
      detail: 'কোনো Android SIM গেটওয়ে ফোন যুক্ত নেই',
      dotClass: 'bg-[#7D928C]',
      textClass: 'text-[#4C7169] dark:text-[#B9CFC9]',
      lastSeenAgoLabel: '—',
    };
  }

  const lastSeenMs = getTimestampMs(gateway.lastSeenAt);
  const lastSeenAgoLabel = formatRelativeSecondsAgo(lastSeenMs, nowMs);
  const isFresh = lastSeenMs > 0 && nowMs - lastSeenMs <= SIM_OFFLINE_THRESHOLD_MS;

  if (!isFresh) {
    return {
      status: 'offline',
      isOnline: false,
      canDial: false,
      label: 'অফলাইন',
      detail: '৯০ সেকেন্ডের বেশি সময় ধরে ফোনের হার্টবিট পাওয়া যায়নি',
      dotClass: 'bg-[#E4572E]',
      textClass: 'text-[#E4572E] dark:text-[#FF9E82]',
      lastSeenAgoLabel,
    };
  }

  if (gateway.paused) {
    return {
      status: 'paused',
      isOnline: true,
      canDial: false,
      label: 'বিরতিতে',
      detail: 'অ্যাপ থেকে গেটওয়ে বিরতিতে রাখা হয়েছে — নতুন কল যাবে না',
      dotClass: 'bg-[#E9A426]',
      textClass: 'text-[#A36D0A] dark:text-[#E9A426]',
      lastSeenAgoLabel,
    };
  }

  const activeCmdBusy =
    gateway.activeCommand &&
    (gateway.activeCommand.status === 'pending' ||
      gateway.activeCommand.status === 'dialing' ||
      gateway.activeCommand.status === 'ringing' ||
      gateway.activeCommand.status === 'answered');

  if (gateway.callState !== 'idle' || activeCmdBusy) {
    return {
      status: 'busy',
      isOnline: true,
      canDial: false,
      label: 'ব্যস্ত (১ কল চালু)',
      detail: 'একটি SIM-এ একসাথে কেবল একটি কল করা যায়',
      dotClass: 'bg-[#E9A426]',
      textClass: 'text-[#A36D0A] dark:text-[#E9A426]',
      lastSeenAgoLabel,
    };
  }

  return {
    status: 'online',
    isOnline: true,
    canDial: true,
    label: 'অনলাইন · প্রস্তুত',
    detail: 'প্যানেল থেকে SIM কল পাঠানোর জন্য প্রস্তুত',
    dotClass: 'bg-[#2FBF71]',
    textClass: 'text-[#1D884F] dark:text-[#7CE8AB]',
    lastSeenAgoLabel,
  };
}

export async function createSimPairingCodeDoc(
  firestore: Firestore,
  tenantId: string,
  businessName: string,
): Promise<{ code: string; expiresAtMs: number }> {
  const code = generateSimPairingCode();
  const expiresAtMs = Date.now() + SIM_PAIRING_CODE_TTL_MS;

  await setDoc(doc(firestore, 'simPairingCodes', code), {
    code,
    tenantId,
    businessName: businessName.trim().slice(0, 120) || 'Xona Business',
    status: 'pending',
    expiresAt: Timestamp.fromMillis(expiresAtMs),
    createdAt: serverTimestamp(),
  });

  return { code, expiresAtMs };
}

export async function revokeSimPairingCodeDoc(
  firestore: Firestore,
  code: string,
): Promise<void> {
  await updateDoc(doc(firestore, 'simPairingCodes', code), {
    status: 'revoked',
  });
}

export async function unpairSimGatewayDevice(
  firestore: Firestore,
  tenantId: string,
  pointer: SimGatewayPointerRecord | null,
): Promise<void> {
  const batch = writeBatch(firestore);

  if (pointer?.gatewayKey) {
    batch.update(doc(firestore, 'simGatewayLinks', pointer.gatewayKey), {
      status: 'unpaired',
      activeCommand: null,
      updatedAt: serverTimestamp(),
    });
  }

  batch.delete(doc(firestore, 'tenants', tenantId, 'simGateway', 'current'));
  await batch.commit();
}

export async function issueSimDialCommand(
  firestore: Firestore,
  gatewayKey: string,
  params: {
    phone: string;
    customerName?: string | null;
    orderId?: string | null;
    note?: string | null;
    requestedByUid: string;
    requestedByName: string;
    requestedByExtension: number;
  },
): Promise<SimDialCommand> {
  const commandId = `simcmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const command: SimDialCommand = {
    commandId,
    phone: params.phone,
    customerName: params.customerName?.trim() || null,
    orderId: params.orderId?.trim() || null,
    note: params.note?.trim() || null,
    requestedByUid: params.requestedByUid,
    requestedByName: params.requestedByName.trim() || 'স্টাফ',
    requestedByExtension: params.requestedByExtension || 100,
    status: 'pending',
    reason: null,
    durationSeconds: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await updateDoc(doc(firestore, 'simGatewayLinks', gatewayKey), {
    activeCommand: command,
    updatedAt: serverTimestamp(),
  });

  return command;
}

export async function cancelSimDialCommand(
  firestore: Firestore,
  gatewayKey: string,
  command: SimDialCommand,
): Promise<void> {
  await updateDoc(doc(firestore, 'simGatewayLinks', gatewayKey), {
    activeCommand: {
      ...command,
      status: 'cancelled',
      reason: 'প্যানেল থেকে বাতিল করা হয়েছে',
      updatedAt: new Date().toISOString(),
    },
    updatedAt: serverTimestamp(),
  });
}

export function formatSignalLabel(level?: number | null): string {
  if (level === null || level === undefined || level < 0) return 'অজানা';
  if (level === 0) return 'নেটওয়ার্ক নেই';
  if (level === 1) return 'দুর্বল';
  if (level === 2) return 'মাঝারি';
  if (level === 3) return 'ভালো';
  return 'চমৎকার';
}

export function formatSimCommandStatusBangla(status?: SimDialCommand['status']): string {
  switch (status) {
    case 'pending':
      return 'ফোনে কমান্ড পাঠানো হয়েছে...';
    case 'dialing':
      return 'ফোন থেকে ডায়াল হচ্ছে...';
    case 'ringing':
      return 'কাস্টমারের ফোনে রিং হচ্ছে...';
    case 'answered':
      return 'কথা চলছে (হ্যান্ডসেটে কথা বলুন)';
    case 'completed':
      return 'কল সম্পন্ন হয়েছে';
    case 'no-answer':
      return 'উত্তর মেলেনি';
    case 'busy':
      return 'লাইনে ব্যস্ত';
    case 'rejected':
      return 'ফোন থেকে প্রত্যাখ্যাত';
    case 'cancelled':
      return 'বাতিল করা হয়েছে';
    case 'failed':
      return 'কল ব্যর্থ হয়েছে';
    default:
      return '';
  }
}
