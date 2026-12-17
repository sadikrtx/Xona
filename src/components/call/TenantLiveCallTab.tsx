import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Globe,
  Headphones,
  Info,
  Loader2,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  User,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  computeCallbackAgeMeta,
  formatBanglaDateTimeWithSeparator,
  parseDateValue,
  sanitizeTelHref,
} from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import {
  formatBdtCompact,
  lookupCustomerRecognition,
  syncCustomerFromCall,
} from '../../lib/customerCrmUtils';
import { evaluateOfficeHours } from '../../lib/handoffUtils';
import { evaluateSimGatewayStatus } from '../../lib/simGatewayUtils';
import {
  computeTodayMinutesUsed,
  normalizeAbuseSettings,
  resolveEffectiveDurationCapSeconds,
} from '../../lib/securityUtils';
import { isSipSoftphoneReady, normalizeBdPhone } from '../../lib/sipUtils';
import { getEffectivePresence } from '../../lib/staffUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type CallbackTicketRecord,
  type CustomerRecognitionInfo,
  type IncomingCallRecord,
  type OutboundLockRecord,
  type SimGatewayLinkRecord,
  type SipSettingsRecord,
  type StaffMemberRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';
import { CallStage } from './CallStage';
import { SoftphoneDialerStage } from './SoftphoneDialerStage';
import { SupervisorLiveView } from './SupervisorLiveView';

export type LiveCallSubTab = 'live' | 'supervisor' | 'callback' | 'dialer';

interface TenantLiveCallTabProps {
  tenant: TenantRecord | null;
  sipSettings?: SipSettingsRecord | null;
  simGatewayLink?: SimGatewayLinkRecord | null;
  incomingCalls?: IncomingCallRecord[];
  staffList?: StaffMemberRecord[];
  prefillDial?: {
    phone: string;
    name?: string | null;
    mode?: 'staff' | 'sim' | 'ai';
    nonce: number;
  } | null;
  onClearPrefillDial?: () => void;
  onNavigateTab: (tab: TenantTabId, subtab?: string) => void;
  urlSubtab?: string;
  onSelectSubtab?: (sub: LiveCallSubTab) => void;
  isStaff?: boolean;
}

function normalizeLiveSubTab(raw?: string | null): LiveCallSubTab | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower === 'live') return 'live';
  if (lower === 'callback' || lower === 'callbacks') return 'callback';
  if (lower === 'supervisor') return 'supervisor';
  if (lower === 'dialer') return 'dialer';
  return null;
}

function getTicketTimestampMs(ticket: CallbackTicketRecord): number {
  const parsed = parseDateValue(ticket.createdAt);
  return parsed ? parsed.getTime() : 0;
}

function formatTicketCreatedLabel(ticket: CallbackTicketRecord): string {
  const d = parseDateValue(ticket.createdAt);
  if (!d) return formatBanglaDateTime(ticket.createdAt);
  return formatBanglaDateTimeWithSeparator(d);
}

export function TenantLiveCallTab({
  tenant,
  sipSettings = null,
  simGatewayLink = null,
  incomingCalls = [],
  staffList = [],
  prefillDial = null,
  onClearPrefillDial,
  onNavigateTab,
  urlSubtab,
  onSelectSubtab,
  isStaff = false,
}: TenantLiveCallTabProps) {
  const { user, userLink, staffProfile } = useAuth();
  const { workerUrl, siteName } = useSiteSettings();

  const tenantId = tenant?.tenantId ?? '';
  const widgetKey = tenant?.widgetKey ?? '';
  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;
  const minutesBalance = tenant?.minutesBalance ?? 0;

  const [searchParams, setSearchParams] = useSearchParams();
  const parsedUrlSub = normalizeLiveSubTab(urlSubtab);
  const parsedQuerySub = normalizeLiveSubTab(searchParams.get('sub'));
  const subTab: LiveCallSubTab =
    parsedUrlSub ?? parsedQuerySub ?? (prefillDial?.phone ? 'dialer' : 'live');

  const selectSubTab = useCallback(
    (nextTab: LiveCallSubTab) => {
      if (onSelectSubtab) {
        onSelectSubtab(nextTab);
      } else {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            if (nextTab === 'live') {
              next.delete('sub');
            } else {
              next.set('sub', nextTab);
            }
            return next;
          },
          { replace: true },
        );
      }
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    },
    [onSelectSubtab, setSearchParams],
  );
  const [handoffTickets, setHandoffTickets] = useState<CallbackTicketRecord[]>([]);
  const [legacyCallbacks, setLegacyCallbacks] = useState<CallbackTicketRecord[]>([]);
  const [loadingHandoffTickets, setLoadingHandoffTickets] = useState(true);
  const [loadingLegacyCallbacks, setLoadingLegacyCallbacks] = useState(true);
  const [togglingTicketKey, setTogglingTicketKey] = useState<string | null>(null);
  const [assigningTicketKey, setAssigningTicketKey] = useState<string | null>(null);
  const [retryingTicketKey, setRetryingTicketKey] = useState<string | null>(null);
  const [callbackActionError, setCallbackActionError] = useState<string | null>(null);
  const [activeLocks, setActiveLocks] = useState<OutboundLockRecord[]>([]);
  const [recentCallPhones, setRecentCallPhones] = useState<string[]>([]);
  const [recentCallRecords, setRecentCallRecords] = useState<TenantCallRecord[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [liveSecTick, setLiveSecTick] = useState(() => Date.now());
  const [callbackSearch, setCallbackSearch] = useState('');
  const [callbackAssigneeFilter, setCallbackAssigneeFilter] = useState<string>('all');
  const [callbackSlaFilter, setCallbackSlaFilter] = useState<'all' | 'overdue' | 'ageing' | 'fresh'>('all');
  const [localPrefill, setLocalPrefill] = useState<{
    phone: string;
    name?: string | null;
    mode?: 'staff' | 'sim' | 'ai';
    nonce: number;
  } | null>(prefillDial);

  // Optional test-caller phone/name for live-stage CRM auto-build & repeat-caller recognition
  const [testCallerOpen, setTestCallerOpen] = useState(false);
  const [testCallerPhone, setTestCallerPhone] = useState('');
  const [testCallerName, setTestCallerName] = useState('');
  const [testRecognition, setTestRecognition] = useState<CustomerRecognitionInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    const norm = normalizeBdPhone(testCallerPhone);
    if (!tenantId || !norm.valid) {
      setTestRecognition(null);
      return;
    }
    void lookupCustomerRecognition(db, tenantId, norm.normalized).then((info) => {
      if (!cancelled) setTestRecognition(info);
    });
    return () => {
      cancelled = true;
    };
  }, [tenantId, testCallerPhone]);

  // Keep office-hours evaluation updated every 60s + 1s ticker when live concurrent calls exist
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const liveConcurrentCalls = useMemo(
    () =>
      incomingCalls.filter((c) => c.status === 'ringing' || c.status === 'answered'),
    [incomingCalls],
  );
  const queuedRingingCalls = useMemo(
    () => liveConcurrentCalls.filter((c) => c.status === 'ringing'),
    [liveConcurrentCalls],
  );

  useEffect(() => {
    if (liveConcurrentCalls.length === 0) return;
    const id = window.setInterval(() => setLiveSecTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [liveConcurrentCalls.length]);

  const officeStatus = useMemo(
    () => evaluateOfficeHours(tenant?.officeHours, new Date(nowTick)),
    [tenant?.officeHours, nowTick],
  );

  // Switch straight to ডায়ালার when launched from Call History
  useEffect(() => {
    if (prefillDial?.phone) {
      setLocalPrefill(prefillDial);
      selectSubTab('dialer');
    }
  }, [prefillDial, selectSubTab]);

  // Subscribe to callbackTickets (Prompt 10), callbacks (Prompt 11/12), outboundLocks, and recent calls
  useEffect(() => {
    if (!tenantId) {
      setHandoffTickets([]);
      setLegacyCallbacks([]);
      setActiveLocks([]);
      setRecentCallPhones([]);
      setRecentCallRecords([]);
      setLoadingHandoffTickets(false);
      setLoadingLegacyCallbacks(false);
      return;
    }

    setLoadingHandoffTickets(true);
    setLoadingLegacyCallbacks(true);

    const ticketQuery = query(
      collection(db, 'tenants', tenantId, 'callbackTickets'),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsubTickets = onSnapshot(
      ticketQuery,
      (snap) => {
        const list: CallbackTicketRecord[] = snap.docs.map((d) => ({
          id: d.id,
          tenantId,
          sourceCollection: 'callbackTickets',
          ...(d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId' | 'sourceCollection'>),
        }));
        setHandoffTickets(list);
        setLoadingHandoffTickets(false);
      },
      (err) => {
        console.warn('callbackTickets listener warning:', err);
        setHandoffTickets([]);
        setLoadingHandoffTickets(false);
      },
    );

    const cbQuery = query(
      collection(db, 'tenants', tenantId, 'callbacks'),
      orderBy('createdAt', 'desc'),
      limit(40),
    );
    const unsubCallbacks = onSnapshot(
      cbQuery,
      (snap) => {
        const list: CallbackTicketRecord[] = snap.docs.map((d) => ({
          id: d.id,
          tenantId,
          sourceCollection: 'callbacks',
          ...(d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId' | 'sourceCollection'>),
        }));
        setLegacyCallbacks(list);
        setLoadingLegacyCallbacks(false);
      },
      (err) => {
        console.warn('Callbacks listener warning:', err);
        setLegacyCallbacks([]);
        setLoadingLegacyCallbacks(false);
      },
    );

    const unsubLocks = onSnapshot(
      collection(db, 'tenants', tenantId, 'outboundLocks'),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as OutboundLockRecord);
        setActiveLocks(list);
      },
      (err) => {
        console.warn('Outbound locks listener warning:', err);
      },
    );

    const recentQuery = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(50),
    );
    const unsubRecent = onSnapshot(
      recentQuery,
      (snap) => {
        const phones: string[] = [];
        const records: TenantCallRecord[] = [];
        for (const d of snap.docs) {
          const data = d.data() as Record<string, unknown>;
          if (typeof data.customerPhone === 'string' && data.customerPhone.trim()) {
            const norm = normalizeBdPhone(data.customerPhone);
            if (norm.valid) phones.push(norm.normalized);
          }
          records.push({
            id: d.id,
            tenantId,
            source: typeof data.source === 'string' ? data.source : 'widget',
            direction: typeof data.direction === 'string' ? data.direction : 'inbound',
            status: typeof data.status === 'string' ? data.status : 'completed',
            startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
            endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
            durationSeconds:
              typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
            minutesUsed: typeof data.minutesUsed === 'number' ? data.minutesUsed : 0,
            transcript: '',
            summary: '',
            unanswered: [],
          });
        }
        setRecentCallPhones(phones);
        setRecentCallRecords(records);
      },
      (err) => {
        console.warn('Recent call phones warning:', err);
      },
    );

    return () => {
      unsubTickets();
      unsubCallbacks();
      unsubLocks();
      unsubRecent();
    };
  }, [tenantId]);

  const loadingCallbacks = loadingHandoffTickets && loadingLegacyCallbacks;

  const sortedCallbacks = useMemo(() => {
    const combined = [...handoffTickets, ...legacyCallbacks];
    return combined.sort((a, b) => {
      const aPending = a.status === 'pending' ? 0 : 1;
      const bPending = b.status === 'pending' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return getTicketTimestampMs(b) - getTicketTimestampMs(a);
    });
  }, [handoffTickets, legacyCallbacks]);

  // Merge recent unique BD phones from real call records + incoming calls
  const mergedRecentPhones = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    const pushPhone = (raw?: string | null) => {
      if (!raw) return;
      const norm = normalizeBdPhone(raw);
      if (norm.valid && !seen.has(norm.normalized)) {
        seen.add(norm.normalized);
        result.push(norm.normalized);
      }
    };

    for (const p of recentCallPhones) pushPhone(p);
    for (const inc of incomingCalls) pushPhone(inc.customerPhone);
    return result.slice(0, 8);
  }, [incomingCalls, recentCallPhones]);

  const sipReadyCheck = useMemo(() => isSipSoftphoneReady(sipSettings), [sipSettings]);
  const simGatewayReady = useMemo(
    () => evaluateSimGatewayStatus(simGatewayLink, nowTick).canDial,
    [simGatewayLink, nowTick],
  );
  const canDialInApp = sipReadyCheck.ready || simGatewayReady;

  const effectiveAbuse = useMemo(
    () => normalizeAbuseSettings(tenant?.abuseSettings),
    [tenant?.abuseSettings],
  );
  const todayMinutesUsed = useMemo(
    () => computeTodayMinutesUsed(recentCallRecords, new Date(nowTick)),
    [nowTick, recentCallRecords],
  );
  const dailyCapReached =
    effectiveAbuse.dailyMinuteCap > 0 && todayMinutesUsed >= effectiveAbuse.dailyMinuteCap;
  const maxCapSeconds = useMemo(
    () => resolveEffectiveDurationCapSeconds(effectiveAbuse.maxCallDurationMinutes),
    [effectiveAbuse.maxCallDurationMinutes],
  );
  const liveCallGuardrail = useMemo(() => {
    if (minutesBalance <= 0) {
      return {
        reason: 'আপনার মিনিট ব্যালান্স ০ — কল শুরু করতে বিলিং থেকে মিনিট যোগ করুন।',
        actionLabel: isStaff ? undefined : 'বিলিং দেখুন',
        onAction: isStaff ? undefined : () => onNavigateTab('billing'),
      };
    }
    if (dailyCapReached) {
      return {
        reason: `আজকের দৈনিক সীমা (${toBanglaNumber(effectiveAbuse.dailyMinuteCap)} মিনিট) পূর্ণ হয়েছে।`,
        actionLabel: isStaff ? undefined : 'সেটিংস দেখুন',
        onAction: isStaff ? undefined : () => onNavigateTab('settings'),
      };
    }
    return {
      reason: undefined,
      actionLabel: undefined,
      onAction: undefined,
    };
  }, [dailyCapReached, effectiveAbuse.dailyMinuteCap, isStaff, minutesBalance, onNavigateTab]);

  const pendingCallbacksCount = useMemo(
    () => sortedCallbacks.filter((c) => c.status === 'pending').length,
    [sortedCallbacks],
  );
  const doneCallbacksCount = useMemo(
    () =>
      sortedCallbacks.filter((c) => c.status === 'done' || c.status === 'completed').length,
    [sortedCallbacks],
  );

  const activeStaffOptions = useMemo(
    () => staffList.filter((s) => s.active !== false),
    [staffList],
  );

  const filteredCallbacks = useMemo(() => {
    const q = callbackSearch.trim().toLowerCase();
    return sortedCallbacks.filter((t) => {
      if (callbackAssigneeFilter === 'unassigned' && t.assignedToUid) return false;
      if (
        callbackAssigneeFilter !== 'all' &&
        callbackAssigneeFilter !== 'unassigned' &&
        t.assignedToUid !== callbackAssigneeFilter
      ) {
        return false;
      }
      if (callbackSlaFilter !== 'all') {
        if (t.status !== 'pending') return false;
        const meta = computeCallbackAgeMeta(t.createdAt, nowTick);
        if (meta.level !== callbackSlaFilter) return false;
      }
      if (q) {
        const hay = `${t.customerName ?? ''} ${t.customerPhone ?? ''} ${t.reason ?? ''} ${t.summary ?? ''} ${t.assignedToName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedCallbacks, callbackSearch, callbackAssigneeFilter, callbackSlaFilter, nowTick]);

  const overdueSlaCount = useMemo(
    () =>
      sortedCallbacks.filter(
        (t) => t.status === 'pending' && computeCallbackAgeMeta(t.createdAt, nowTick).level === 'overdue',
      ).length,
    [sortedCallbacks, nowTick],
  );

  const handleAssignCallbackTicket = async (
    ticket: CallbackTicketRecord,
    targetUid: string,
  ) => {
    if (!tenantId) return;
    const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
    if (assigningTicketKey === key) return;
    setCallbackActionError(null);
    setAssigningTicketKey(key);
    try {
      const selected = activeStaffOptions.find((s) => s.uid === targetUid) ?? null;
      const colName = ticket.sourceCollection === 'callbackTickets' ? 'callbackTickets' : 'callbacks';
      await updateDoc(doc(db, 'tenants', tenantId, colName, ticket.id), {
        assignedToUid: selected ? selected.uid : null,
        assignedToName: selected ? selected.name.slice(0, 120) : null,
        assignedAt: selected ? serverTimestamp() : null,
      });
    } catch {
      setCallbackActionError('স্টাফ অ্যাসাইন সংরক্ষণ করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setAssigningTicketKey(null);
    }
  };

  const handleRetryCallbackTicket = async (ticket: CallbackTicketRecord) => {
    if (!tenantId || !user?.uid) return;
    const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
    if (retryingTicketKey === key) return;
    setCallbackActionError(null);
    setRetryingTicketKey(key);
    const nextCount = Math.min(50, (Number(ticket.retryCount) || 0) + 1);
    const colName = ticket.sourceCollection === 'callbackTickets' ? 'callbackTickets' : 'callbacks';
    try {
      await updateDoc(doc(db, 'tenants', tenantId, colName, ticket.id), {
        retryCount: nextCount,
        lastRetryAt: serverTimestamp(),
      });
    } catch {
      setCallbackActionError('রিট্রাই সংখ্যা আপডেট হয়নি, তবে ডায়ালারে নাম্বার খোলা হচ্ছে।');
    } finally {
      setRetryingTicketKey(null);
    }

    if (canDialInApp) {
      setLocalPrefill({
        phone: ticket.customerPhone,
        name: ticket.customerName,
        nonce: Date.now(),
      });
      selectSubTab('dialer');
    }
  };

  const handleDialCallbackTicket = async (ticket: CallbackTicketRecord) => {
    if (!tenantId || !user?.uid) return;
    setCallbackActionError(null);
    const myName = (
      staffProfile?.name ||
      userLink?.name ||
      tenant?.ownerName ||
      user.email ||
      'স্টাফ'
    ).slice(0, 100);

    if (ticket.sourceCollection === 'callbacks' && ticket.status === 'pending') {
      try {
        await updateDoc(doc(db, 'tenants', tenantId, 'callbacks', ticket.id), {
          status: 'called',
          calledBy: user.uid,
          calledByName: myName,
          calledAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Could not update legacy callback ticket status:', err);
      }
    }

    setLocalPrefill({
      phone: ticket.customerPhone,
      name: ticket.customerName,
      nonce: Date.now(),
    });
    selectSubTab('dialer');
  };

  const handleToggleTicketStatus = async (ticket: CallbackTicketRecord) => {
    if (!tenantId || !user?.uid) return;
    const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
    if (togglingTicketKey === key) return;
    setCallbackActionError(null);

    const myName = (
      staffProfile?.name ||
      userLink?.name ||
      tenant?.ownerName ||
      user.email ||
      'স্টাফ'
    ).slice(0, 100);

    setTogglingTicketKey(key);
    try {
      if (ticket.sourceCollection === 'callbackTickets') {
        const nextIsDone = ticket.status !== 'done';
        await updateDoc(doc(db, 'tenants', tenantId, 'callbackTickets', ticket.id), {
          status: nextIsDone ? 'done' : 'pending',
          doneBy: nextIsDone ? myName : null,
          doneAt: nextIsDone ? serverTimestamp() : null,
        });
      } else {
        const nextIsDone = ticket.status !== 'completed';
        await updateDoc(doc(db, 'tenants', tenantId, 'callbacks', ticket.id), {
          status: nextIsDone ? 'completed' : 'pending',
          calledBy: nextIsDone ? user.uid : null,
          calledByName: nextIsDone ? myName : null,
          calledAt: nextIsDone ? serverTimestamp() : null,
        });
      }
    } catch {
      setCallbackActionError('কলব্যাক টিকেটের অবস্থা পরিবর্তন করা যায়নি।');
    } finally {
      setTogglingTicketKey(null);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Top 4-Way Mode Switcher ("লাইভ" / "কলব্যাক" / "সুপারভাইজার" / "ডায়ালার") */}
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label="লাইভ কল বিভাগ"
          className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center rounded-2xl sm:rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#0A2E27]/85 p-1 gap-1 sm:gap-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'live'}
            onClick={() => selectSubTab('live')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-full px-3 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'live'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <Radio className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>লাইভ</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'callback'}
            onClick={() => selectSubTab('callback')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-full px-3 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'callback'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <PhoneCall className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>কলব্যাক</span>
            {pendingCallbacksCount > 0 && (
              <span className="rounded-full bg-[#E9A426] text-[#06231E] px-1.5 py-0.5 text-[10px] font-bold leading-none xona-digits">
                {toBanglaNumber(pendingCallbacksCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'supervisor'}
            onClick={() => selectSubTab('supervisor')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-full px-3 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'supervisor'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <Headphones className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>সুপারভাইজার</span>
            {incomingCalls.filter((c) => c.status === 'ringing' || c.status === 'answered').length > 0 && (
              <span className="rounded-full bg-[#2FBF71] text-[#06231E] px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums">
                {toBanglaNumber(
                  incomingCalls.filter((c) => c.status === 'ringing' || c.status === 'answered').length,
                )}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'dialer'}
            onClick={() => selectSubTab('dialer')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-full px-3 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'dialer'
                ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <PhoneOutgoing className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span>ডায়ালার</span>
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE CONCURRENT CALLS MONITOR + LIVE TEST CALL STAGE */}
      {subTab === 'live' && (
        <>
          {/* Concurrent Live Calls, Queue & Transfer Monitor */}
          <section className="xona-glass p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  লাইভ কল ও কিউ মনিটর
                </p>
                <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  চলমান কল: {toBanglaNumber(liveConcurrentCalls.length)}টি · কিউতে অপেক্ষমাণ:{' '}
                  {toBanglaNumber(queuedRingingCalls.length)}টি
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 px-2.5 py-1 font-semibold text-[#355952] dark:text-[#B9CFC9] xona-digits">
                  অনলাইন স্টাফ: {toBanglaNumber(staffList.filter((s) => getEffectivePresence(s, liveSecTick).isOnline).length)}
                </span>
                <button
                  type="button"
                  onClick={() => selectSubTab('supervisor')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 px-3 py-1 font-semibold text-[#0E6B5C] dark:text-[#7CEAD0] hover:brightness-110 cursor-pointer"
                >
                  <Headphones className="h-3.5 w-3.5" />
                  <span>সুপারভাইজার প্যানেল</span>
                </button>
              </div>
            </div>

            {liveConcurrentCalls.length === 0 ? (
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] pt-1">
                এই মুহূর্তে কোনো লাইভ কল বা ট্রান্সফার কিউ চলমান নেই — নতুন কল এলে লাইভ অপেক্ষার সময় ও ট্রান্সফার অবস্থা এখানে সরাসরি দেখা যাবে।
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {liveConcurrentCalls.map((call) => {
                  const createdMs = parseDateValue(call.createdAt)?.getTime() ?? liveSecTick;
                  const waitSec = Math.max(0, Math.floor((liveSecTick - createdMs) / 1000));
                  const mins = Math.floor(waitSec / 60);
                  const secs = waitSec % 60;
                  const isRinging = call.status === 'ringing';

                  return (
                    <div
                      key={call.id}
                      className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 ${
                        isRinging
                          ? 'border-[#E9A426]/50 bg-[#E9A426]/10'
                          : 'border-[#2FBF71]/40 bg-[#2FBF71]/10'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                            {call.customerName || call.customerPhone || 'কলার'}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              isRinging
                                ? 'bg-[#E9A426] text-[#06231E]'
                                : 'bg-[#2FBF71] text-[#06231E]'
                            }`}
                          >
                            {isRinging
                              ? 'AI → স্টাফ ট্রান্সফার রিং'
                              : `স্টাফ সংযুক্ত: ${call.answeredByName || 'স্টাফ'}`}
                          </span>
                        </div>
                        <p className="text-xs text-[#355952] dark:text-[#B9CFC9] truncate">
                          {call.summary || call.reason || 'হ্যান্ডঅফ কল'}
                        </p>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                          {toBanglaNumber(mins)}:{toBanglaNumber(secs.toString().padStart(2, '0'))}
                        </p>
                        <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {isRinging ? 'অপেক্ষার সময়' : 'চলমান'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {!widgetKey ? (
            <section className="relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 px-5 py-12 sm:px-10 sm:py-16">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 65% 55% at 50% 35%, rgba(14, 107, 92, 0.38) 0%, rgba(6, 35, 30, 0.96) 74%)',
                }}
              />

              <div className="relative z-10 flex flex-col items-center text-center max-w-lg mx-auto">
                <div className="inline-flex items-center gap-2 text-[#E9A426] mb-6 text-xs font-semibold">
                  <Radio className="h-4 w-4" strokeWidth={1.8} />
                  <span>টেস্ট কল স্টেজ</span>
                </div>

                <VoiceOrb size="stage" mode="silent" showWaveform={false} />

                <h1 className="mt-8 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
                  আগে ওয়েবসাইট উইজেট চালু করুন
                </h1>
                <p className="mt-3 text-sm sm:text-base text-[#B9CFC9] leading-relaxed">
                  {isStaff
                    ? 'ব্যবসার মালিক নাম্বার ও ওয়েবসাইট উইজেট চালু করলে এখান থেকে টেস্ট কল করতে পারবেন। 096 নাম্বার সেটআপ করা থাকলে ডায়ালার ট্যাব থেকে আউটবাউন্ড কল করতে পারবেন।'
                    : 'আপনার AI-এর সাথে সরাসরি কথা বলে টেস্ট করতে নাম্বার ট্যাব থেকে ওয়েবসাইট উইজেট চালু করুন।'}
                </p>

                <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                  {!isStaff && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('numbers')}
                      className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
                    >
                      <Globe className="h-4 w-4" strokeWidth={2} />
                      <span>নাম্বার ও উইজেট সেটআপে যান</span>
                      <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
                    </button>
                  )}

                  {canDialInApp && (
                    <button
                      type="button"
                      onClick={() => selectSubTab('dialer')}
                      className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/55 bg-[#E9A426]/14 px-5 py-3 text-sm font-semibold text-[#E9A426] hover:bg-[#E9A426]/22 cursor-pointer"
                    >
                      <PhoneOutgoing className="h-4 w-4" strokeWidth={2} />
                      <span>{sipReadyCheck.ready ? '096 ডায়ালার খুলুন' : 'SIM ডায়ালার খুলুন'}</span>
                    </button>
                  )}
                </div>
              </div>
            </section>
          ) : (
            <div className="space-y-4">
              {/* Honest Top Notice Bar (Minute Deduction + Real Balance + Office Hours Mode) */}
              <div className="xona-glass px-4 py-3.5 sm:px-5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-[#274640] dark:text-[#B9CFC9]">
                    <Info
                      className="h-4 w-4 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] mt-0.5 sm:mt-0"
                      strokeWidth={1.9}
                    />
                    <span>
                      এটি সরাসরি লাইভ টেস্ট কল — টেস্ট কল করলেও আপনার ব্যালান্স থেকে মিনিট কাটা হবে।
                    </span>
                  </div>

                  {!isStaff && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('billing')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] whitespace-nowrap shrink-0 hover:underline cursor-pointer self-start sm:self-auto tabular-nums"
                    >
                      <Wallet className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>বাকি: {toBanglaNumber(minutesBalance)} মিনিট</span>
                    </button>
                  )}
                </div>

                <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="inline-flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        officeStatus.isOpen ? 'bg-[#2FBF71]' : 'bg-[#E9A426]'
                      }`}
                    />
                    <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {officeStatus.label}
                    </span>
                    <span className="text-[#4C7169] dark:text-[#B9CFC9]">
                      · {officeStatus.detail}
                    </span>
                  </div>

                  {!isStaff && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('settings')}
                      className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                    >
                      অফিস সময় পরিবর্তন করুন
                    </button>
                  )}
                </div>
              </div>

              {/* Optional Test Caller Strip (CRM Card + Repeat-Caller Recognition Check) */}
              <div className="xona-glass px-4 py-3 sm:px-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-[#274640] dark:text-[#B9CFC9]">
                    <User className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
                    <span>
                      {testRecognition ? (
                        <>
                          পরিচিত কাস্টমার: <strong className="text-[#06231E] dark:text-[#FAF6F0]">{testRecognition.name || testRecognition.normalizedPhone}</strong>
                          {' · '}{toBanglaNumber(testRecognition.totalCalls)} বার কল
                          {testRecognition.confirmedOrders > 0 && ` · ${toBanglaNumber(testRecognition.confirmedOrders)}টি অর্ডার`}
                        </>
                      ) : (
                        'টেস্ট কলারের নাম্বার দিলে কল শেষে কাস্টমার কার্ড তৈরি হবে ও রিপিট-কলার চেনা যাবে'
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTestCallerOpen((prev) => !prev)}
                    className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    {testCallerOpen ? 'বন্ধ করুন' : 'কলার তথ্য দিন'}
                  </button>
                </div>

                {testCallerOpen && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                    <input
                      type="tel"
                      inputMode="tel"
                      value={testCallerPhone}
                      onChange={(e) => setTestCallerPhone(e.target.value)}
                      placeholder="টেস্ট কলারের মোবাইল (01XXXXXXXXX)"
                      className="xona-input font-mono text-xs sm:text-sm py-2"
                    />
                    <input
                      type="text"
                      maxLength={100}
                      value={testCallerName}
                      onChange={(e) => setTestCallerName(e.target.value)}
                      placeholder="নাম (ঐচ্ছিক)"
                      className="xona-input text-xs sm:text-sm py-2"
                    />
                  </div>
                )}

                {testRecognition && (
                  <div className="rounded-xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {testRecognition.name || 'নাম জানা নেই'} · {testRecognition.operator}
                        {testRecognition.confirmedOrders > 0 &&
                          ` · ${toBanglaNumber(testRecognition.confirmedOrders)} অর্ডার (${formatBdtCompact(testRecognition.totalValueBdt)})`}
                      </p>
                      {testRecognition.lastCallSummary && (
                        <p className="text-[11px] text-[#355952] dark:text-[#B9CFC9] truncate">
                          শেষ কথা: {testRecognition.lastCallSummary}
                        </p>
                      )}
                    </div>
                    {testRecognition.doNotCall && (
                      <span className="rounded-full bg-[#E4572E] text-[#FAF6F0] px-2.5 py-0.5 text-[10px] font-bold">
                        কল করবেন না
                      </span>
                    )}
                  </div>
                )}
              </div>

              <CallStage
                widgetKey={widgetKey}
                workerUrl={workerUrl}
                businessName={businessName}
                botName={botName}
                welcomeText={tenant?.widgetSettings?.welcomeText}
                mode="tenant-test"
                inOfficeHours={officeStatus.isOpen}
                maxCapSeconds={maxCapSeconds}
                disabledReason={liveCallGuardrail.reason}
                disabledActionLabel={liveCallGuardrail.actionLabel}
                onDisabledAction={liveCallGuardrail.onAction}
                callerName={testCallerName.trim() || testRecognition?.name || undefined}
                callerPhone={
                  normalizeBdPhone(testCallerPhone).valid
                    ? normalizeBdPhone(testCallerPhone).normalized
                    : undefined
                }
                useCallerNameInGreeting={Boolean(tenant?.crmSettings?.useCallerNameInAiGreeting)}
                onCallEnded={(info) => {
                  const targetPhone =
                    info.phone ||
                    (normalizeBdPhone(testCallerPhone).valid
                      ? normalizeBdPhone(testCallerPhone).normalized
                      : '');
                  if (!tenantId || !targetPhone) return;
                  void syncCustomerFromCall(db, tenantId, {
                    callId: info.callId,
                    customerPhone: targetPhone,
                    customerName: testCallerName.trim() || testRecognition?.name || null,
                    status: 'completed',
                    summary: info.summary || null,
                    channel: 'widget',
                    source: 'call',
                  }).then(() => {
                    void lookupCustomerRecognition(db, tenantId, targetPhone).then((updated) => {
                      if (updated) setTestRecognition(updated);
                    });
                  });
                }}
              />
            </div>
          )}
        </>
      )}

      {/* TAB 2: CALLBACK TICKET BOARD (ageing SLA + search + assignee filter + retry + dial) */}
      {subTab === 'callback' && (
        <section className="space-y-4">
          {sortedCallbacks.length > 0 && (
            <div className="xona-glass px-4 py-4 sm:px-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    কলব্যাক টিকেট বোর্ড
                  </h2>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    অপেক্ষমাণ টিকেটের SLA বয়স অনুযায়ী অগ্রাধিকার দেখুন — স্টাফ অ্যাসাইন, রিট্রাই ও সম্পন্ন করুন।
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold xona-digits">
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#E9A426]/16 text-[#8F5F09] dark:text-[#E9A426] px-2.5 py-1">
                    <span>অপেক্ষমাণ: {toBanglaNumber(pendingCallbacksCount)}</span>
                  </span>
                  {overdueSlaCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#E4572E]/16 text-[#B53714] dark:text-[#FCA58B] px-2.5 py-1">
                      <span>SLA অতিক্রান্ত: {toBanglaNumber(overdueSlaCount)}</span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#2FBF71]/16 text-[#197B47] dark:text-[#7CE8AB] px-2.5 py-1">
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>সম্পন্ন: {toBanglaNumber(doneCallbacksCount)}</span>
                  </span>
                </div>
              </div>

              {/* Search + Assignee + SLA Filter Toolbar */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                <div className="sm:col-span-5 relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#4C7169] dark:text-[#B9CFC9]" />
                  <input
                    type="search"
                    value={callbackSearch}
                    onChange={(e) => setCallbackSearch(e.target.value)}
                    placeholder="নাম, মোবাইল বা কারণ খুঁজুন..."
                    className="xona-input pl-9 py-2 text-xs"
                  />
                </div>
                <select
                  aria-label="দায়িত্বপ্রাপ্ত স্টাফ ফিল্টার"
                  value={callbackAssigneeFilter}
                  onChange={(e) => setCallbackAssigneeFilter(e.target.value)}
                  className="sm:col-span-4 xona-input py-2 text-xs cursor-pointer"
                >
                  <option value="all">সব দায়িত্বপ্রাপ্ত</option>
                  <option value="unassigned">অনির্ধারিত টিকেট</option>
                  {activeStaffOptions.map((st) => (
                    <option key={st.uid} value={st.uid}>
                      স্টাফ: {st.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="SLA অবস্থা ফিল্টার"
                  value={callbackSlaFilter}
                  onChange={(e) => setCallbackSlaFilter(e.target.value as 'all' | 'overdue' | 'ageing' | 'fresh')}
                  className="sm:col-span-3 xona-input py-2 text-xs cursor-pointer"
                >
                  <option value="all">সব SLA অবস্থা</option>
                  <option value="overdue">SLA অতিক্রান্ত (&gt; ২ ঘণ্টা)</option>
                  <option value="ageing">সতর্কতা (৩০ মি.–২ ঘ.)</option>
                  <option value="fresh">নতুন (&lt; ৩০ মিনিট)</option>
                </select>
              </div>
            </div>
          )}

          {callbackActionError && (
            <div
              role="alert"
              className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/12 px-4 py-2.5 text-xs font-semibold text-[#A93111] dark:text-[#FCA58B] flex items-center gap-2"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{callbackActionError}</span>
            </div>
          )}

          {loadingCallbacks ? (
            <div className="xona-glass py-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>কলব্যাক তালিকা লোড হচ্ছে...</span>
            </div>
          ) : sortedCallbacks.length === 0 ? (
            <div className="xona-glass px-6 py-12 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                <PhoneCall className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="space-y-1.5">
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  কোনো কলব্যাক বাকি নেই
                </h2>
                <p className="text-sm text-[#355952] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
                  অফিস সময়ের বাইরে বা কোনো স্টাফ কল ধরতে না পারলে কাস্টমারের কলব্যাক টিকেট এখানে চলে আসবে।
                </p>
              </div>
              <button
                type="button"
                onClick={() => selectSubTab('live')}
                className="xona-btn-secondary px-5 py-2 text-xs cursor-pointer"
              >
                <span>লাইভ টেস্ট স্টেজে ফিরুন</span>
              </button>
            </div>
          ) : filteredCallbacks.length === 0 ? (
            <div className="xona-glass px-6 py-10 text-center space-y-2.5">
              <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                এই ফিল্টারে কোনো কলব্যাক টিকেট মেলেনি
              </p>
              <button
                type="button"
                onClick={() => {
                  setCallbackSearch('');
                  setCallbackAssigneeFilter('all');
                  setCallbackSlaFilter('all');
                }}
                className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                ফিল্টার পরিষ্কার করুন
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCallbacks.map((ticket) => {
                const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
                const telHref = sanitizeTelHref(ticket.customerPhone);
                const isDone =
                  ticket.status === 'done' ||
                  ticket.status === 'completed' ||
                  ticket.status === 'cancelled';
                const isPending = ticket.status === 'pending';
                const isBusy = togglingTicketKey === key;
                const isAssigning = assigningTicketKey === key;
                const isRetrying = retryingTicketKey === key;
                const ageMeta = computeCallbackAgeMeta(ticket.createdAt, nowTick);
                const retryCount = Number(ticket.retryCount) || 0;

                return (
                  <article
                    key={key}
                    className={`xona-glass p-4 sm:p-5 space-y-3 transition-all ${
                      isDone
                        ? 'opacity-80'
                        : ageMeta.level === 'overdue'
                          ? 'border-[#E4572E]/45'
                          : ageMeta.level === 'ageing'
                            ? 'border-[#E9A426]/45'
                            : 'border-[#0E6B5C]/25'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                            <User className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                            <span>{ticket.customerName?.trim() || 'কাস্টমার'}</span>
                          </span>

                          {telHref ? (
                            <a
                              href={telHref}
                              className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0] hover:underline xona-digits"
                            >
                              <Phone className="h-3 w-3" strokeWidth={2} />
                              <span>{ticket.customerPhone}</span>
                            </a>
                          ) : (
                            <span className="font-mono text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                              {ticket.customerPhone}
                            </span>
                          )}

                          {isPending ? (
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold xona-digits ${ageMeta.badgeClass}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${ageMeta.dotClass}`} />
                              <span>
                                {ageMeta.statusLabel} · {ageMeta.elapsedText}
                              </span>
                            </span>
                          ) : (
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                ticket.status === 'called'
                                  ? 'bg-[#0E6B5C]/15 text-[#0E6B5C] dark:text-[#7CEAD0]'
                                  : 'bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8]'
                              }`}
                            >
                              {ticket.status === 'called'
                                ? 'কল করা হয়েছে'
                                : ticket.status === 'cancelled'
                                  ? 'বাতিল'
                                  : 'সম্পন্ন'}
                            </span>
                          )}

                          {retryCount > 0 && (
                            <span className="text-[11px] font-semibold text-[#8F5F09] dark:text-[#F6CB73] xona-digits">
                              · রিট্রাই: {toBanglaNumber(retryCount)} বার
                            </span>
                          )}
                        </div>

                        {ticket.reason && (
                          <p className="text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0]/90">
                            কারণ: {ticket.reason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {!isDone && (
                          <button
                            type="button"
                            disabled={isRetrying}
                            onClick={() => void handleRetryCallbackTicket(ticket)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/12 px-3 py-2 text-xs font-semibold text-[#8F5F09] dark:text-[#F6CB73] hover:bg-[#E9A426]/22 transition-colors cursor-pointer disabled:opacity-55"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${isRetrying ? 'animate-spin' : ''}`} strokeWidth={2} />
                            <span>রিট্রাই</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleTicketStatus(ticket)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-55 ${
                            isDone
                              ? 'border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 text-[#355952] dark:text-[#B9CFC9] hover:border-[#E9A426]'
                              : 'bg-[#2FBF71]/18 text-[#166D3E] dark:bg-[#2FBF71]/24 dark:text-[#8DF3BA] hover:bg-[#2FBF71]/28'
                          }`}
                        >
                          {isDone ? (
                            <>
                              <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                              <span>পুনরায় অপেক্ষমাণ</span>
                            </>
                          ) : (
                            <>
                              <Check className="h-3.5 w-3.5" strokeWidth={2.3} />
                              <span>সম্পন্ন</span>
                            </>
                          )}
                        </button>

                        {canDialInApp ? (
                          <button
                            type="button"
                            onClick={() => void handleDialCallbackTicket(ticket)}
                            className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
                          >
                            <Phone className="h-3.5 w-3.5" strokeWidth={2.1} />
                            <span>কল করুন</span>
                          </button>
                        ) : (
                          telHref && (
                            <a href={telHref} className="xona-btn-primary px-4 py-2 text-xs">
                              <Phone className="h-3.5 w-3.5" strokeWidth={2.1} />
                              <span>কল করুন</span>
                            </a>
                          )
                        )}
                      </div>
                    </div>

                    {ticket.summary && (
                      <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-3.5 py-2.5 flex items-start gap-2">
                        <Sparkles
                          className="h-3.5 w-3.5 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] mt-0.5"
                          strokeWidth={1.9}
                        />
                        <p className="text-xs text-[#355952] dark:text-[#D3E3DE] leading-relaxed">
                          {ticket.summary}
                        </p>
                      </div>
                    )}

                    {/* Staff Assignment + Timestamp Footer */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/85">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-[#274640] dark:text-[#D3E3DE]">
                          <UserCheck className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                          <span>দায়িত্ব:</span>
                          <select
                            value={ticket.assignedToUid || ''}
                            disabled={isAssigning || activeStaffOptions.length === 0}
                            onChange={(e) => void handleAssignCallbackTicket(ticket, e.target.value)}
                            className="rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-2 py-1 text-[11px] font-semibold text-[#06231E] dark:text-[#FAF6F0] focus:outline-none focus:border-[#E9A426] cursor-pointer disabled:opacity-60"
                          >
                            <option value="">অনির্ধারিত</option>
                            {activeStaffOptions.map((st) => (
                              <option key={st.uid} value={st.uid}>
                                {st.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        {isAssigning && <span className="text-[#E9A426]">সেভ হচ্ছে...</span>}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 xona-digits">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" strokeWidth={1.8} />
                          <span>{formatTicketCreatedLabel(ticket)}</span>
                        </span>
                        {(ticket.doneBy || ticket.calledByName) && (
                          <span>
                            ·{' '}
                            {ticket.doneBy
                              ? `সম্পন্ন: ${ticket.doneBy}`
                              : `সর্বশেষ কল: ${ticket.calledByName}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: SUPERVISOR LIVE VIEW */}
      {subTab === 'supervisor' && (
        <SupervisorLiveView
          tenant={tenant}
          staffList={staffList}
          incomingCalls={incomingCalls}
          simGatewayLink={simGatewayLink}
          isStaff={isStaff}
          onNavigateTab={onNavigateTab}
        />
      )}

      {/* TAB 4: SOFTPHONE DIALER */}
      {subTab === 'dialer' && (
        <SoftphoneDialerStage
          tenant={tenant}
          sipSettings={sipSettings}
          simGatewayLink={simGatewayLink}
          activeLocks={activeLocks}
          recentPhones={mergedRecentPhones}
          prefillPhone={localPrefill?.phone ?? null}
          prefillName={localPrefill?.name ?? null}
          prefillMode={localPrefill?.mode ?? null}
          onClearPrefill={() => {
            setLocalPrefill(null);
            onClearPrefillDial?.();
          }}
          onNavigateTab={onNavigateTab}
          isStaff={isStaff}
        />
      )}
    </div>
  );
}

