import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Globe,
  Headphones,
  Info,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  Radio,
  RotateCcw,
  Sparkles,
  User,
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
  formatBanglaWeekdayDate,
  formatCallTime,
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
import { isSipSoftphoneReady, normalizeBdPhone } from '../../lib/sipUtils';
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
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';
import { CallStage } from './CallStage';
import { SoftphoneDialerStage } from './SoftphoneDialerStage';
import { SupervisorLiveView } from './SupervisorLiveView';

export type LiveCallSubTab = 'live' | 'supervisor' | 'callbacks' | 'dialer';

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
  onNavigateTab: (tab: TenantTabId) => void;
  isStaff?: boolean;
}

function getTicketTimestampMs(ticket: CallbackTicketRecord): number {
  const parsed = parseDateValue(ticket.createdAt);
  return parsed ? parsed.getTime() : 0;
}

function formatTicketCreatedLabel(ticket: CallbackTicketRecord): string {
  const d = parseDateValue(ticket.createdAt);
  if (!d) return formatBanglaDateTime(ticket.createdAt);
  return `${formatBanglaWeekdayDate(d)} · ${formatCallTime(d)}`;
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
  isStaff = false,
}: TenantLiveCallTabProps) {
  const { user, userLink, staffProfile } = useAuth();
  const { workerUrl, siteName } = useSiteSettings();

  const tenantId = tenant?.tenantId ?? '';
  const widgetKey = tenant?.widgetKey ?? '';
  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;
  const minutesBalance = tenant?.minutesBalance ?? 0;

  const [subTab, setSubTab] = useState<LiveCallSubTab>(() =>
    prefillDial?.phone ? 'dialer' : 'live',
  );
  const [handoffTickets, setHandoffTickets] = useState<CallbackTicketRecord[]>([]);
  const [legacyCallbacks, setLegacyCallbacks] = useState<CallbackTicketRecord[]>([]);
  const [loadingHandoffTickets, setLoadingHandoffTickets] = useState(true);
  const [loadingLegacyCallbacks, setLoadingLegacyCallbacks] = useState(true);
  const [togglingTicketKey, setTogglingTicketKey] = useState<string | null>(null);
  const [activeLocks, setActiveLocks] = useState<OutboundLockRecord[]>([]);
  const [recentCallPhones, setRecentCallPhones] = useState<string[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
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

  // Keep office-hours evaluation updated every 60s
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const officeStatus = useMemo(
    () => evaluateOfficeHours(tenant?.officeHours, new Date(nowTick)),
    [tenant?.officeHours, nowTick],
  );

  // Switch straight to ডায়ালার when launched from Call History
  useEffect(() => {
    if (prefillDial?.phone) {
      setLocalPrefill(prefillDial);
      setSubTab('dialer');
    }
  }, [prefillDial]);

  // Subscribe to callbackTickets (Prompt 10), callbacks (Prompt 11/12), outboundLocks, and recent calls
  useEffect(() => {
    if (!tenantId) {
      setHandoffTickets([]);
      setLegacyCallbacks([]);
      setActiveLocks([]);
      setRecentCallPhones([]);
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
      limit(25),
    );
    const unsubRecent = onSnapshot(
      recentQuery,
      (snap) => {
        const phones: string[] = [];
        for (const d of snap.docs) {
          const data = d.data() as { customerPhone?: unknown };
          if (typeof data.customerPhone === 'string' && data.customerPhone.trim()) {
            const norm = normalizeBdPhone(data.customerPhone);
            if (norm.valid) phones.push(norm.normalized);
          }
        }
        setRecentCallPhones(phones);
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

  const pendingCallbacksCount = useMemo(
    () => sortedCallbacks.filter((c) => c.status === 'pending').length,
    [sortedCallbacks],
  );
  const doneCallbacksCount = useMemo(
    () =>
      sortedCallbacks.filter((c) => c.status === 'done' || c.status === 'completed').length,
    [sortedCallbacks],
  );

  const handleDialCallbackTicket = async (ticket: CallbackTicketRecord) => {
    if (!tenantId || !user?.uid) return;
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
    setSubTab('dialer');
  };

  const handleToggleTicketStatus = async (ticket: CallbackTicketRecord) => {
    if (!tenantId || !user?.uid) return;
    const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
    if (togglingTicketKey === key) return;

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
    } catch (err) {
      console.warn('Could not toggle callback ticket status:', err);
    } finally {
      setTogglingTicketKey(null);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Top 3-Way Mode Switcher ("লাইভ" / "কলব্যাক" / "ডায়ালার") */}
      <div className="flex justify-center">
        <div
          role="tablist"
          aria-label="লাইভ কল বিভাগ"
          className="inline-flex w-full sm:w-auto items-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#0A2E27]/85 p-1 gap-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'live'}
            onClick={() => setSubTab('live')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-full px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'live'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <Radio className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>লাইভ</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'callbacks'}
            onClick={() => setSubTab('callbacks')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-full px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'callbacks'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <PhoneCall className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>কলব্যাক</span>
            {pendingCallbacksCount > 0 && (
              <span className="rounded-full bg-[#E9A426] text-[#06231E] px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums">
                {toBanglaNumber(pendingCallbacksCount)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'supervisor'}
            onClick={() => setSubTab('supervisor')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-full px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'supervisor'
                ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <Headphones className="h-3.5 w-3.5" strokeWidth={1.9} />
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
            onClick={() => setSubTab('dialer')}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-full px-4 sm:px-5 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              subTab === 'dialer'
                ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
            }`}
          >
            <PhoneOutgoing className="h-3.5 w-3.5" strokeWidth={2} />
            <span>ডায়ালার</span>
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE TEST CALL STAGE */}
      {subTab === 'live' && (
        <>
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
                      onClick={() => setSubTab('dialer')}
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

      {/* TAB 2: CALLBACK TICKET BOARD */}
      {subTab === 'callbacks' && (
        <section className="space-y-4">
          {/* Compact Ticket Board Summary Ribbon */}
          {sortedCallbacks.length > 0 && (
            <div className="xona-glass px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  কলব্যাক টিকেট বোর্ড
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  অপেক্ষমাণ টিকেটগুলো উপরে থাকে — কল শেষে সম্পন্ন চিহ্নিত করুন।
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold tabular-nums">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9A426]/16 text-[#8F5F09] dark:text-[#E9A426] px-3 py-1">
                  <span className="h-2 w-2 rounded-full bg-[#E9A426]" />
                  <span>অপেক্ষমাণ: {toBanglaNumber(pendingCallbacksCount)}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2FBF71]/16 text-[#197B47] dark:text-[#7CE8AB] px-3 py-1">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>সম্পন্ন: {toBanglaNumber(doneCallbacksCount)}</span>
                </span>
              </div>
            </div>
          )}

          {loadingCallbacks ? (
            <div className="space-y-3">
              <div className="h-28 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
              <div className="h-28 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            </div>
          ) : sortedCallbacks.length === 0 ? (
            /* Calm Designed Empty Scene */
            <div className="xona-glass px-6 py-12 text-center space-y-5">
              <div className="max-w-xs mx-auto space-y-2.5 opacity-60" aria-hidden="true">
                <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="h-7 w-7 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/20" />
                    <div className="space-y-1.5 text-left">
                      <div className="h-2 w-24 rounded-full bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/16" />
                      <div className="h-2 w-16 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
                    </div>
                  </div>
                  <div className="h-5 w-14 rounded-full bg-[#2FBF71]/18" />
                </div>
              </div>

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
            </div>
          ) : (
            <div className="space-y-3">
              {sortedCallbacks.map((ticket) => {
                const key = `${ticket.sourceCollection ?? 'callbacks'}_${ticket.id}`;
                const telHref = sanitizeTelHref(ticket.customerPhone);
                const isDone =
                  ticket.status === 'done' ||
                  ticket.status === 'completed' ||
                  ticket.status === 'cancelled';
                const isPending = ticket.status === 'pending';
                const isBusy = togglingTicketKey === key;

                return (
                  <article
                    key={key}
                    className={`xona-glass p-4 sm:p-5 space-y-3 transition-all ${
                      isDone ? 'opacity-80' : 'border-[#E9A426]/28'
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
                              className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0] hover:underline tabular-nums"
                            >
                              <Phone className="h-3 w-3" strokeWidth={2} />
                              <span>{ticket.customerPhone}</span>
                            </a>
                          ) : (
                            <span className="font-mono text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                              {ticket.customerPhone}
                            </span>
                          )}

                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              isPending
                                ? 'bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426]'
                                : ticket.status === 'called'
                                  ? 'bg-[#0E6B5C]/15 text-[#0E6B5C] dark:text-[#7CEAD0]'
                                  : 'bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8]'
                            }`}
                          >
                            {isPending
                              ? 'অপেক্ষমাণ'
                              : ticket.status === 'called'
                                ? 'কল করা হয়েছে'
                                : ticket.status === 'cancelled'
                                  ? 'বাতিল'
                                  : 'সম্পন্ন'}
                          </span>
                        </div>

                        {ticket.reason && (
                          <p className="text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0]/90">
                            কারণ: {ticket.reason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                              <span>সম্পন্ন করুন</span>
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

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80 pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3 w-3" strokeWidth={1.8} />
                        <span>{formatTicketCreatedLabel(ticket)}</span>
                      </span>

                      {(ticket.doneBy || ticket.calledByName) && (
                        <span>
                          {ticket.doneBy
                            ? `সম্পন্ন করেছেন: ${ticket.doneBy}`
                            : `সর্বশেষ কল: ${ticket.calledByName}`}
                        </span>
                      )}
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

