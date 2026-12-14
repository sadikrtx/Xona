import { isCallMissed } from './analyticsUtils';
import { getCallTimestampMs } from './callHistoryUtils';
import { evaluateOfficeHours } from './handoffUtils';
import { getEffectivePresence } from './staffUtils';
import {
  toBanglaNumber,
  type AlertType,
  type CampaignRecord,
  type IncomingCallRecord,
  type StaffMemberRecord,
  type TenantAlertRecord,
  type TenantAlertSettings,
  type TenantCallRecord,
  type TenantRecord,
} from '../types/xona';

export const DEFAULT_ALERT_SETTINGS: TenantAlertSettings = {
  enabled: true,
  missedCallSpikeEnabled: true,
  missedCallThreshold: 3,
  lowBalanceEnabled: true,
  lowBalanceThreshold: 15,
  allStaffOfflineEnabled: true,
  campaignFinishedEnabled: true,
  cooldownMinutes: 60,
  whatsappNumber: '',
  notifyEmail: '',
};

export function resolveAlertSettings(
  raw?: Partial<TenantAlertSettings> | null,
): TenantAlertSettings {
  return {
    enabled: raw?.enabled ?? DEFAULT_ALERT_SETTINGS.enabled,
    missedCallSpikeEnabled:
      raw?.missedCallSpikeEnabled ?? DEFAULT_ALERT_SETTINGS.missedCallSpikeEnabled,
    missedCallThreshold: Math.max(
      1,
      Math.min(100, Number(raw?.missedCallThreshold) || DEFAULT_ALERT_SETTINGS.missedCallThreshold),
    ),
    lowBalanceEnabled: raw?.lowBalanceEnabled ?? DEFAULT_ALERT_SETTINGS.lowBalanceEnabled,
    lowBalanceThreshold: Math.max(
      1,
      Math.min(10000, Number(raw?.lowBalanceThreshold) || DEFAULT_ALERT_SETTINGS.lowBalanceThreshold),
    ),
    allStaffOfflineEnabled:
      raw?.allStaffOfflineEnabled ?? DEFAULT_ALERT_SETTINGS.allStaffOfflineEnabled,
    campaignFinishedEnabled:
      raw?.campaignFinishedEnabled ?? DEFAULT_ALERT_SETTINGS.campaignFinishedEnabled,
    cooldownMinutes: Math.max(
      5,
      Math.min(1440, Number(raw?.cooldownMinutes) || DEFAULT_ALERT_SETTINGS.cooldownMinutes),
    ),
    whatsappNumber: (raw?.whatsappNumber ?? '').trim(),
    notifyEmail: (raw?.notifyEmail ?? '').trim(),
  };
}

export interface EvaluatedAlertCandidate {
  type: AlertType;
  dedupeKey: string;
  title: string;
  message: string;
  severity: 'warning' | 'critical' | 'info';
  actionTab: TenantAlertRecord['actionTab'];
  actionLabel: string;
}

export interface EvaluateOwnerAlertsInput {
  tenant: TenantRecord;
  staffList: StaffMemberRecord[];
  recentCalls: TenantCallRecord[];
  incomingCalls: IncomingCallRecord[];
  campaigns: CampaignRecord[];
  nowMs?: number;
}

export function evaluateOwnerAlerts(input: EvaluateOwnerAlertsInput): EvaluatedAlertCandidate[] {
  const { tenant, staffList, recentCalls, incomingCalls, campaigns } = input;
  const nowMs = input.nowMs ?? Date.now();
  const cfg = resolveAlertSettings(tenant.alertSettings);

  if (!cfg.enabled) return [];

  const alerts: EvaluatedAlertCandidate[] = [];

  // 1) Missed-call spike in last 60 minutes
  if (cfg.missedCallSpikeEnabled) {
    const oneHourAgo = nowMs - 60 * 60 * 1000;
    const missedCallIds = new Set<string>();

    for (const c of recentCalls) {
      if (getCallTimestampMs(c) >= oneHourAgo && isCallMissed(c)) {
        missedCallIds.add(c.id);
      }
    }
    for (const inc of incomingCalls) {
      const ts =
        inc.createdAt && typeof inc.createdAt.toMillis === 'function'
          ? inc.createdAt.toMillis()
          : 0;
      if (ts >= oneHourAgo && inc.status === 'missed') {
        missedCallIds.add(inc.id);
      }
    }

    if (missedCallIds.size >= cfg.missedCallThreshold) {
      alerts.push({
        type: 'missed_spike',
        dedupeKey: 'missed_spike',
        title: `গত ১ ঘণ্টায় ${toBanglaNumber(missedCallIds.size)}টি মিসড কল`,
        message: `আপনার নির্ধারিত সীমা (${toBanglaNumber(cfg.missedCallThreshold)}টি) ছাড়িয়েছে। কল হিস্ট্রি ও কলব্যাক তালিকা দ্রুত দেখুন।`,
        severity: 'critical',
        actionTab: 'live-calls',
        actionLabel: 'লাইভ কল দেখুন',
      });
    }
  }

  // 2) Low minute balance
  // On untouched trial accounts (e.g. 5/5 trial minutes), do not spam low-balance warnings
  // until the trial balance actually drops to <= 1 minute; paid plans follow cfg.lowBalanceThreshold.
  if (cfg.lowBalanceEnabled) {
    const bal = Math.max(0, Number(tenant.minutesBalance) || 0);
    const trialCap = Math.max(1, Number(tenant.trialMinutesCredited) || 5);
    const effectiveThreshold =
      tenant.plan === 'trial'
        ? Math.min(cfg.lowBalanceThreshold, Math.max(1, Math.floor(trialCap * 0.35)))
        : cfg.lowBalanceThreshold;

    if (bal <= effectiveThreshold) {
      alerts.push({
        type: 'low_balance',
        dedupeKey: 'low_balance',
        title:
          bal <= 0
            ? 'মিনিট ব্যালান্স শেষ হয়ে গেছে'
            : `মিনিট ব্যালান্স কম (${toBanglaNumber(bal)} মিনিট)`,
        message:
          bal <= 0
            ? 'ব্যালান্স শূন্য হওয়ায় নতুন AI কল বন্ধ আছে। বিলিং ট্যাব থেকে রিচার্জ করুন।'
            : `ব্যালান্স ${toBanglaNumber(effectiveThreshold)} মিনিটের নিচে নেমে এসেছে। কল চালু রাখতে রিচার্জ করুন।`,
        severity: bal <= 0 ? 'critical' : 'warning',
        actionTab: 'billing',
        actionLabel: 'রিচার্জ করুন',
      });
    }
  }

  // 3) All staff offline during office hours
  if (cfg.allStaffOfflineEnabled && staffList.length > 0) {
    const officeStatus = evaluateOfficeHours(tenant.officeHours, new Date(nowMs));
    const ringMembers = staffList.filter((s) => s.active && s.ringGroup);
    if (officeStatus.isOpen && ringMembers.length > 0) {
      const onlineCount = ringMembers.filter(
        (s) => getEffectivePresence(s, nowMs).isOnline,
      ).length;
      if (onlineCount === 0) {
        alerts.push({
          type: 'all_staff_offline',
          dedupeKey: 'all_staff_offline',
          title: 'অফিস চলাকালীন সব স্টাফ অফলাইন',
          message:
            'এখন অফিস খোলা থাকলেও রিং গ্রুপের কোনো স্টাফ অনলাইনে নেই। হ্যান্ডঅফ কল মিস হতে পারে।',
          severity: 'warning',
          actionTab: 'staff',
          actionLabel: 'স্টাফ বোর্ড দেখুন',
        });
      }
    }
  }

  // 4) Campaign finished (completed in last 24h)
  if (cfg.campaignFinishedEnabled && campaigns.length > 0) {
    const twentyFourHoursAgo = nowMs - 24 * 60 * 60 * 1000;
    const recentlyFinished = campaigns.filter((camp) => {
      if (camp.status !== 'completed') return false;
      const updatedMs =
        camp.updatedAt && typeof camp.updatedAt.toMillis === 'function'
          ? camp.updatedAt.toMillis()
          : 0;
      return updatedMs === 0 || updatedMs >= twentyFourHoursAgo;
    });
    for (const camp of recentlyFinished.slice(0, 3)) {
      alerts.push({
        type: 'campaign_finished',
        dedupeKey: `campaign_finished:${camp.id}`,
        title: `ক্যাম্পেইন সম্পন্ন: ${camp.name}`,
        message: 'ক্যাম্পেইনের সব কল সম্পন্ন হয়েছে। অর্ডার কনফার্মেশন রিপোর্ট দেখে নিন।',
        severity: 'info',
        actionTab: 'campaigns',
        actionLabel: 'ক্যাম্পেইন দেখুন',
      });
    }
  }

  return alerts;
}

const COOLDOWN_STORAGE_PREFIX = 'xona_owner_alert_cd_v1:';

export interface CooldownStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStore(): CooldownStore | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage blocked
  }
  return null;
}

export function shouldFireAlertWithCooldown(
  tenantId: string,
  dedupeKey: string,
  cooldownMinutes: number,
  nowMs: number = Date.now(),
  store: CooldownStore | null = getDefaultStore(),
): boolean {
  if (!store) return true;
  const key = `${COOLDOWN_STORAGE_PREFIX}${tenantId}:${dedupeKey}`;
  try {
    const raw = store.getItem(key);
    if (!raw) return true;
    const lastFiredMs = Number(raw);
    if (!Number.isFinite(lastFiredMs)) return true;
    return nowMs - lastFiredMs >= cooldownMinutes * 60 * 1000;
  } catch {
    return true;
  }
}

export function markAlertFired(
  tenantId: string,
  dedupeKey: string,
  nowMs: number = Date.now(),
  store: CooldownStore | null = getDefaultStore(),
): void {
  if (!store) return;
  const key = `${COOLDOWN_STORAGE_PREFIX}${tenantId}:${dedupeKey}`;
  try {
    store.setItem(key, String(nowMs));
  } catch {
    // Ignore quota errors
  }
}

export function buildWhatsAppAlertHref(phone: string, text: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10) return null;
  const normalized = digits.startsWith('01') && digits.length === 11 ? `88${digits}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}
