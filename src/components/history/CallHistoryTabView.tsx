import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Clock,
  Download,
  Globe,
  HelpCircle,
  History,
  Loader2,
  Phone,
  PhoneCall,
  Play,
  Radio,
  RotateCcw,
  Search,
  Smartphone,
  User,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  aggregateUnansweredQuestions,
  classifyCallOutcome,
  exportCallsToCsv,
  formatCallTime,
  formatDurationDigits,
  formatSourceLabel,
  getCallDate,
  getCallOutcomeBadgeMeta,
  getCallTimestampMs,
  getDecorativeWaveformBars,
  getSummaryFirstLine,
  groupCallsByDay,
  mergeCallTimelines,
  type CallOutcomeFilter,
} from '../../lib/callHistoryUtils';
import {
  toBanglaNumber,
  type IncomingCallRecord,
  type SupervisorLogRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { CountUpNumber } from '../CountUpNumber';
import { CallDetailPanel } from './CallDetailPanel';
import { TeachAnswerModal } from './TeachAnswerModal';
import { UnansweredTeachBoard } from './UnansweredTeachBoard';

interface CallHistoryTabViewProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId, subtab?: string) => void;
  urlSubtab?: string;
  onSelectSubtab?: (sub: 'history' | 'teach') => void;
  isStaff?: boolean;
  canDialInApp?: boolean;
  onDialInApp?: (phone: string, customerName?: string | null) => void;
}

type DateFilterId = 'today' | '7d' | '30d' | 'all';
type ChannelFilterId = 'all' | 'widget' | '096' | 'sim' | 'campaign';
type HistorySubView = 'history' | 'teach';

const DATE_FILTER_OPTIONS: { id: DateFilterId; label: string }[] = [
  { id: 'today', label: 'আজ' },
  { id: '7d', label: 'গত ৭ দিন' },
  { id: '30d', label: 'গত ৩০ দিন' },
  { id: 'all', label: 'সব সময়' },
];

const CHANNEL_FILTER_OPTIONS: { id: ChannelFilterId; label: string }[] = [
  { id: 'all', label: 'সব চ্যানেল' },
  { id: 'widget', label: 'ওয়েব উইজেট' },
  { id: '096', label: '০৯৬ লাইন' },
  { id: 'sim', label: 'SIM গেটওয়ে' },
  { id: 'campaign', label: 'ক্যাম্পেইন' },
];

const OUTCOME_FILTER_OPTIONS: { id: CallOutcomeFilter; label: string }[] = [
  { id: 'all', label: 'সব ফলাফল' },
  { id: 'confirmed', label: 'অর্ডার কনফার্ম' },
  { id: 'cancelled', label: 'বাতিল' },
  { id: 'missed', label: 'মিসড / উত্তর নেই' },
  { id: 'handoff', label: 'হ্যান্ডঅফ / কলব্যাক' },
  { id: 'completed', label: 'সম্পন্ন' },
];

function matchChannelFilter(source: string | undefined, filter: ChannelFilterId): boolean {
  if (filter === 'all') return true;
  const s = (source || 'widget').toLowerCase();
  if (filter === 'widget') return s === 'widget' || s === 'web' || s === 'demo';
  if (filter === '096') return s.includes('sip') || s.includes('096') || s.includes('pstn');
  if (filter === 'sim') return s.includes('sim');
  if (filter === 'campaign') return s.includes('campaign');
  return true;
}

const PAGE_SIZE = 50;

export function CallHistoryTabView({
  tenant,
  onNavigateTab,
  urlSubtab,
  onSelectSubtab,
  isStaff = false,
  canDialInApp = false,
  onDialInApp,
}: CallHistoryTabViewProps) {
  const tenantId = tenant?.tenantId ?? '';
  const [searchParams, setSearchParams] = useSearchParams();
  const normalizedUrlSub = (urlSubtab || '').toLowerCase();
  const subView: HistorySubView =
    !isStaff && (normalizedUrlSub === 'teach' || searchParams.get('sub') === 'teach')
      ? 'teach'
      : 'history';

  const selectSubView = (nextView: HistorySubView) => {
    if (onSelectSubtab) {
      onSelectSubtab(nextView);
    } else {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextView === 'history') {
            next.delete('sub');
          } else {
            next.set('sub', nextView);
          }
          return next;
        },
        { replace: true },
      );
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  };
  const [workerCalls, setWorkerCalls] = useState<TenantCallRecord[]>([]);
  const [incomingCalls, setIncomingCalls] = useState<IncomingCallRecord[]>([]);
  const [supervisorLogs, setSupervisorLogs] = useState<SupervisorLogRecord[]>([]);
  const [callbackCallIds, setCallbackCallIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [pageLimit, setPageLimit] = useState(PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilterId>('all');
  const [channelFilter, setChannelFilter] = useState<ChannelFilterId>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<CallOutcomeFilter>('all');
  const [onlyUnanswered, setOnlyUnanswered] = useState(false);

  // Detail & modals
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [teachQuestion, setTeachQuestion] = useState<string | null>(null);
  const [deletingCall, setDeletingCall] = useState(false);
  const [dismissingQuestion, setDismissingQuestion] = useState<string | null>(null);
  const [showCsvTooltip, setShowCsvTooltip] = useState(false);

  // Toast & error
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  // Real-time listener on tenants/{tenantId}/calls ordered newest first
  useEffect(() => {
    if (!tenantId) {
      setWorkerCalls([]);
      setIncomingCalls([]);
      setSupervisorLogs([]);
      setLoading(false);
      return;
    }

    if (pageLimit === PAGE_SIZE) {
      setLoading(true);
    } else {
      setLoadingMore(true);
    }

    const callsQuery = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(pageLimit),
    );

    const incomingQuery = query(
      collection(db, 'tenants', tenantId, 'incomingCalls'),
      orderBy('createdAt', 'desc'),
      limit(pageLimit),
    );

    const unsubscribeCalls = onSnapshot(
      callsQuery,
      (snapshot) => {
        const list: TenantCallRecord[] = snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            tenantId:
              typeof data.tenantId === 'string' && data.tenantId
                ? data.tenantId
                : tenantId,
            source: typeof data.source === 'string' ? data.source : 'widget',
            direction: typeof data.direction === 'string' ? data.direction : 'inbound',
            status: typeof data.status === 'string' ? data.status : 'completed',
            startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
            endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
            durationSeconds:
              typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
            minutesUsed: typeof data.minutesUsed === 'number' ? data.minutesUsed : 0,
            transcript: typeof data.transcript === 'string' ? data.transcript : '',
            summary: typeof data.summary === 'string' ? data.summary : '',
            unanswered: Array.isArray(data.unanswered)
              ? data.unanswered.filter((q): q is string => typeof q === 'string')
              : [],
            customerName:
              typeof data.customerName === 'string' ? data.customerName : null,
            customerPhone:
              typeof data.customerPhone === 'string' ? data.customerPhone : null,
            recordingUrl:
              typeof data.recordingUrl === 'string' ? data.recordingUrl : null,
            staffName: typeof data.staffName === 'string' ? data.staffName : null,
            handoffStaffName:
              typeof data.handoffStaffName === 'string' ? data.handoffStaffName : null,
            callbackTicketId:
              typeof data.callbackTicketId === 'string' ? data.callbackTicketId : null,
            callbackCreated: data.callbackCreated === true,
            staffExtension:
              typeof data.staffExtension === 'number' ? data.staffExtension : null,
            staffUid: typeof data.staffUid === 'string' ? data.staffUid : null,
            callPurpose:
              typeof data.callPurpose === 'string' ? data.callPurpose : null,
            campaignId:
              typeof data.campaignId === 'string' ? data.campaignId : null,
            campaignName:
              typeof data.campaignName === 'string' ? data.campaignName : null,
            orderId:
              typeof data.orderId === 'string' ? data.orderId : null,
            outcome:
              typeof data.outcome === 'string' ? data.outcome : null,
          };
        });

        setWorkerCalls(list);
        setLoading(false);
        setLoadingMore(false);
      },
      (error) => {
        setLoading(false);
        setLoadingMore(false);
        try {
          handleFirestoreError(error, OperationType.LIST, `tenants/${tenantId}/calls`);
        } catch {
          setErrorBanner('কল হিস্ট্রি লোড করা যায়নি। অনুগ্রহ করে পরে আবার চেষ্টা করুন।');
        }
      },
    );

    const unsubscribeIncoming = onSnapshot(
      incomingQuery,
      (snapshot) => {
        const list: IncomingCallRecord[] = snapshot.docs.map((d) => ({
          id: d.id,
          tenantId,
          ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
        }));
        setIncomingCalls(list);
      },
      (err) => {
        console.warn('Could not load incomingCalls history:', err);
      },
    );

    const ticketsQuery = query(
      collection(db, 'tenants', tenantId, 'callbackTickets'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsubscribeTickets = onSnapshot(
      ticketsQuery,
      (snapshot) => {
        const ids = new Set<string>();
        for (const d of snapshot.docs) {
          const data = d.data() as { callId?: unknown };
          if (typeof data.callId === 'string' && data.callId.trim()) {
            ids.add(data.callId.trim());
          }
        }
        setCallbackCallIds(ids);
      },
      () => {
        setCallbackCallIds(new Set());
      },
    );

    const logsQuery = query(
      collection(db, 'tenants', tenantId, 'supervisorLogs'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsubscribeLogs = onSnapshot(
      logsQuery,
      (snap) => {
        setSupervisorLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SupervisorLogRecord, 'id'>),
          })),
        );
      },
      () => {
        setSupervisorLogs([]);
      },
    );

    return () => {
      unsubscribeCalls();
      unsubscribeIncoming();
      unsubscribeTickets();
      unsubscribeLogs();
    };
  }, [tenantId, pageLimit]);

  const calls = useMemo(
    () => mergeCallTimelines(workerCalls, incomingCalls),
    [workerCalls, incomingCalls],
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    dateFilter !== 'all' ||
    channelFilter !== 'all' ||
    outcomeFilter !== 'all' ||
    onlyUnanswered;

  // Filtered calls for timeline, ribbon, and CSV export
  const filteredCalls = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const cutoff7d = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const cutoff30d = now.getTime() - 30 * 24 * 60 * 60 * 1000;

    return calls.filter((call) => {
      if (onlyUnanswered) {
        const count = Array.isArray(call.unanswered)
          ? call.unanswered.filter((item) => item.trim().length > 0).length
          : 0;
        if (count === 0) return false;
      }

      if (!matchChannelFilter(call.source, channelFilter)) {
        return false;
      }

      if (outcomeFilter !== 'all' && classifyCallOutcome(call) !== outcomeFilter) {
        return false;
      }

      if (dateFilter !== 'all') {
        const ms = getCallTimestampMs(call);
        if (dateFilter === 'today' && ms < startOfToday) return false;
        if (dateFilter === '7d' && ms < cutoff7d) return false;
        if (dateFilter === '30d' && ms < cutoff30d) return false;
      }

      if (q) {
        const haystack = [
          call.summary ?? '',
          call.transcript ?? '',
          call.customerName ?? '',
          call.customerPhone ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [calls, searchQuery, dateFilter, channelFilter, outcomeFilter, onlyUnanswered]);

  // Aggregated unanswered questions across ALL loaded calls (for Teach Board + tab badge)
  const unansweredGroups = useMemo(
    () => aggregateUnansweredQuestions(calls),
    [calls],
  );

  // Ribbon metrics computed strictly from filteredCalls (honest zeros when empty)
  const ribbonStats = useMemo(() => {
    const totalCalls = filteredCalls.length;
    let totalMinutes = 0;
    let totalDurationSec = 0;
    let totalUnanswered = 0;

    for (const c of filteredCalls) {
      totalMinutes += typeof c.minutesUsed === 'number' ? c.minutesUsed : 0;
      totalDurationSec += typeof c.durationSeconds === 'number' ? c.durationSeconds : 0;
      if (Array.isArray(c.unanswered)) {
        totalUnanswered += c.unanswered.filter((q) => q.trim().length > 0).length;
      }
    }

    const avgDurationSec = totalCalls > 0 ? Math.round(totalDurationSec / totalCalls) : 0;
    return {
      totalCalls,
      totalMinutes: Math.round(totalMinutes * 10) / 10,
      avgDurationSec,
      totalUnanswered,
    };
  }, [filteredCalls]);

  const dayGroups = useMemo(() => groupCallsByDay(filteredCalls), [filteredCalls]);

  const selectedCall = useMemo(
    () => calls.find((c) => c.id === selectedCallId) ?? null,
    [calls, selectedCallId],
  );

  const canLoadMore = calls.length >= pageLimit;

  const clearFilters = () => {
    setSearchQuery('');
    setDateFilter('all');
    setChannelFilter('all');
    setOutcomeFilter('all');
    setOnlyUnanswered(false);
  };

  const handleDeleteCall = async (call: TenantCallRecord) => {
    if (!tenantId || isStaff) return;
    setDeletingCall(true);
    setErrorBanner(null);
    try {
      if (call.incomingCallId) {
        await deleteDoc(doc(db, 'tenants', tenantId, 'incomingCalls', call.incomingCallId));
      } else {
        await deleteDoc(doc(db, 'tenants', tenantId, 'calls', call.id));
      }
      if (selectedCallId === call.id) {
        setSelectedCallId(null);
      }
      showToast('কল মুছে ফেলা হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/calls/${call.id}`);
      } catch {
        setErrorBanner('কলটি মুছে ফেলা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setDeletingCall(false);
    }
  };

  const handleDismissQuestion = async (question: string) => {
    if (!tenantId) return;
    setDismissingQuestion(question);
    setErrorBanner(null);
    const target = question.trim();

    try {
      const matchingCalls = calls.filter(
        (c) =>
          Array.isArray(c.unanswered) &&
          c.unanswered.some((q) => typeof q === 'string' && q.trim() === target),
      );

      for (let i = 0; i < matchingCalls.length; i += 400) {
        const chunk = matchingCalls.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const call of chunk) {
          const nextUnanswered = (call.unanswered ?? []).filter(
            (q) => typeof q !== 'string' || q.trim() !== target,
          );
          batch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
            unanswered: nextUnanswered,
          });
        }
        await batch.commit();
      }
      showToast('প্রশ্নটি তালিকা থেকে বাদ দেওয়া হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/calls`);
      } catch {
        setErrorBanner('প্রশ্নটি বাদ দেওয়া যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      setDismissingQuestion(null);
    }
  };

  const handleBulkDismissQuestions = async (questions: string[]) => {
    if (!tenantId || questions.length === 0) return;
    setErrorBanner(null);
    const targets = new Set(questions.map((q) => q.trim()).filter(Boolean));
    try {
      const matchingCalls = calls.filter(
        (c) =>
          Array.isArray(c.unanswered) &&
          c.unanswered.some((q) => typeof q === 'string' && targets.has(q.trim())),
      );
      for (let i = 0; i < matchingCalls.length; i += 400) {
        const chunk = matchingCalls.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const call of chunk) {
          const nextUnanswered = (call.unanswered ?? []).filter(
            (q) => typeof q !== 'string' || !targets.has(q.trim()),
          );
          batch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
            unanswered: nextUnanswered,
          });
        }
        await batch.commit();
      }
      showToast(`${toBanglaNumber(targets.size)}টি প্রশ্ন একসাথে বাদ দেওয়া হয়েছে`);
    } catch {
      setErrorBanner('নির্বাচিত প্রশ্নগুলো বাদ দেওয়া যায়নি। পুনরায় চেষ্টা করুন।');
    }
  };

  const handleBulkApproveDrafts = async (questions: string[], defaultAnswer: string) => {
    if (!tenantId || questions.length === 0) return;
    setErrorBanner(null);
    const cleanAnswer =
      defaultAnswer.trim() ||
      'এই বিষয়ে বিস্তারিত জানতে অনুগ্রহ করে আমাদের সাপোর্ট টিমের সাথে কথা বলুন অথবা কলব্যাক অনুরোধ করুন।';
    try {
      const nowSort = Date.now();
      for (let i = 0; i < questions.length; i += 1) {
        const qText = questions[i].trim().slice(0, 220);
        if (!qText) continue;
        await addDoc(collection(db, 'tenants', tenantId, 'knowledgeItems'), {
          tenantId,
          type: 'faq',
          category: 'other',
          title: qText,
          body: cleanAnswer.slice(0, 4000),
          active: true,
          sortOrder: nowSort + i,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await handleBulkDismissQuestions(questions);
      showToast(`${toBanglaNumber(questions.length)}টি প্রশ্ন জ্ঞানভাণ্ডারে যুক্ত হয়েছে`);
    } catch {
      setErrorBanner('সব প্রশ্ন একসাথে সংরক্ষণ করা যায়নি। পুনরায় চেষ্টা করুন।');
    }
  };

  /* FIRST-RUN EMPTY STATE (Clean Bangla empty card + link to লাইভ কল) */
  const renderFirstRunEmpty = () => (
    <section className="xona-glass px-5 py-12 sm:px-10 sm:py-14 text-center space-y-5">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
        <History className="h-6 w-6" strokeWidth={1.8} />
      </div>

      <div className="max-w-md mx-auto">
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          এখনো কোনো কল হয়নি
        </h2>
        <p className="mt-2.5 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          প্রথম কল সম্পন্ন হলেই তার বাংলা সারাংশ, কথোপকথন ও উত্তর-না-পাওয়া প্রশ্ন এখানে টাইমলাইনে চলে আসবে।
        </p>

        <button
          type="button"
          onClick={() => onNavigateTab('live-calls')}
          className="mt-6 xona-btn-primary px-6 py-3 text-sm cursor-pointer"
        >
          <Radio className="h-4 w-4" strokeWidth={2} />
          <span>লাইভ কল টেস্ট করুন</span>
          <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      {/* HEADER STRIP */}
      <header className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              {subView === 'teach' ? (
                <>
                  <BookOpen className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>অজানা প্রশ্ন প্রশিক্ষণ</span>
                </>
              ) : (
                <>
                  <History className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>কল টাইমলাইন ও আর্কাইভ</span>
                </>
              )}
            </p>
            <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {subView === 'teach' ? 'উত্তর শেখান' : 'কল হিস্ট্রি'}
            </h1>
          </div>

          {/* Right Controls: Owner-level Toggle ("হিস্ট্রি" / "উত্তর শেখান {count}") + CSV Export */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!isStaff && (
              <div
                role="tablist"
                aria-label="কল হিস্ট্রি বিভাগ"
                className="inline-flex items-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#0A2E27]/85 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === 'history'}
                  onClick={() => selectSubView('history')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    subView === 'history'
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                  }`}
                >
                  <History className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>হিস্ট্রি</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={subView === 'teach'}
                  onClick={() => selectSubView('teach')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    subView === 'teach'
                      ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>উত্তর শেখান</span>
                  <span
                    className={`ml-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold xona-digits leading-none ${
                      subView === 'teach'
                        ? 'bg-[#06231E]/18 text-[#06231E]'
                        : unansweredGroups.length > 0
                          ? 'bg-[#E9A426]/22 text-[#9A650B] dark:text-[#E9A426]'
                          : 'bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 text-current'
                    }`}
                  >
                    {toBanglaNumber(unansweredGroups.length)}
                  </span>
                </button>
              </div>
            )}

            {/* CSV Export Button (History view only) */}
            {subView === 'history' && (
              <div className="relative">
                {showCsvTooltip && filteredCalls.length === 0 && (
                  <div
                    role="tooltip"
                    className="absolute right-0 -top-10 z-20 whitespace-nowrap rounded-full border border-[#E9A426]/40 bg-[#06231E] px-3 py-1 text-[11px] font-semibold text-[#FAF6F0] shadow-lg"
                  >
                    ডাউনলোড করার মতো কোনো কল নেই
                  </div>
                )}
                <button
                  type="button"
                  disabled={filteredCalls.length === 0}
                  aria-disabled={filteredCalls.length === 0}
                  title={
                    filteredCalls.length === 0
                      ? 'ডাউনলোড করার মতো কোনো কল নেই'
                      : 'ফিল্টার করা কল CSV হিসেবে ডাউনলোড করুন'
                  }
                  onMouseEnter={() => {
                    if (filteredCalls.length === 0) setShowCsvTooltip(true);
                  }}
                  onMouseLeave={() => setShowCsvTooltip(false)}
                  onClick={() => exportCallsToCsv(filteredCalls, tenant?.businessName)}
                  className={
                    filteredCalls.length === 0
                      ? 'inline-flex items-center justify-center gap-1.5 rounded-full border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.05] dark:bg-[#FAF6F0]/[0.04] px-4 py-2 text-xs sm:text-sm font-semibold text-[#6B857F] dark:text-[#7E9B94] opacity-65 cursor-not-allowed select-none'
                      : 'xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer'
                  }
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>CSV ডাউনলোড</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* HISTORY KPI RIBBON (Only shown in History sub-view so Teach Answers has its own distinct design) */}
        {subView === 'history' && (
          <div className="xona-glass px-5 py-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-y-4 sm:gap-y-0 sm:divide-x divide-[#0E6B5C]/14 dark:divide-[#FAF6F0]/12">
              <div className="sm:pr-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                  মোট কল
                </p>
                <p className="mt-1 xona-digits text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  <CountUpNumber value={ribbonStats.totalCalls} />
                </p>
              </div>

              <div className="sm:px-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                  মোট মিনিট খরচ
                </p>
                <p className="mt-1 xona-digits text-2xl sm:text-3xl font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                  {Number.isInteger(ribbonStats.totalMinutes) ? (
                    <CountUpNumber value={ribbonStats.totalMinutes} />
                  ) : (
                    toBanglaNumber(ribbonStats.totalMinutes.toFixed(1))
                  )}
                </p>
              </div>

              <div className="sm:px-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                  গড় কল সময়
                </p>
                <p className="mt-1 xona-digits text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {formatDurationDigits(ribbonStats.avgDurationSec)}
                </p>
              </div>

              <div className="sm:pl-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                  উত্তর-না-পাওয়া প্রশ্ন
                </p>
                <p className="mt-1 xona-digits text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  <CountUpNumber value={ribbonStats.totalUnanswered} />
                </p>
              </div>
            </div>

            {(hasActiveFilters || canLoadMore) && (
              <p className="mt-3 pt-2.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80 xona-digits">
                {hasActiveFilters
                  ? `ফিল্টার করা ${toBanglaNumber(filteredCalls.length)}টি কলের হিসাব দেখানো হচ্ছে।`
                  : `সর্বশেষ লোড হওয়া ${toBanglaNumber(calls.length)}টি কলের হিসাব দেখানো হচ্ছে।`}
              </p>
            )}
          </div>
        )}
      </header>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A]"
        >
          {errorBanner}
        </div>
      )}

      {/* MAIN BODY: Teach Answers ALWAYS renders its own dedicated board (never duplicated History empty screen!) */}
      {loading ? (
        <div className="xona-glass py-12 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
          <span>{subView === 'teach' ? 'প্রশ্ন তালিকা লোড হচ্ছে...' : 'কল হিস্ট্রি লোড হচ্ছে...'}</span>
        </div>
      ) : subView === 'teach' && !isStaff ? (
        <UnansweredTeachBoard
          groups={unansweredGroups}
          totalCallsCount={calls.length}
          dismissingQuestion={dismissingQuestion}
          onTeach={(q) => setTeachQuestion(q)}
          onDismiss={handleDismissQuestion}
          onBulkDismiss={handleBulkDismissQuestions}
          onBulkApprove={handleBulkApproveDrafts}
          onInspectCall={(callId) => {
            setSelectedCallId(callId);
            selectSubView('history');
          }}
          onOpenKnowledge={() => onNavigateTab('knowledge')}
          onStartTestCall={() => onNavigateTab('live-calls', 'live')}
        />
      ) : calls.length === 0 ? (
        renderFirstRunEmpty()
      ) : (
        /* TIMELINE SUB-VIEW */
        <div className="space-y-5">
          {/* FILTER BAR: Search + Outcome Filters + Date Chips + Unanswered Toggle */}
          <div className="xona-glass p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col md:flex-row gap-3">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                  strokeWidth={1.8}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="সারাংশ, ট্রান্সক্রিপ্ট, কাস্টমারের নাম বা ফোন খুঁজুন..."
                  className="xona-input pl-10 py-2.5 text-sm"
                />
              </div>

              <button
                type="button"
                aria-pressed={onlyUnanswered}
                onClick={() => setOnlyUnanswered((prev) => !prev)}
                className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 ${
                  onlyUnanswered
                    ? 'border-[#E9A426] bg-[#E9A426]/18 text-[#06231E] dark:text-[#E9A426]'
                    : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                }`}
              >
                <HelpCircle className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                <span>শুধু উত্তর-না-পাওয়া আছে</span>
              </button>
            </div>

            {/* Outcome & Channel Filter Rows */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {OUTCOME_FILTER_OPTIONS.map((opt) => {
                  const active = outcomeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setOutcomeFilter(opt.id)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#E9A426] text-[#06231E]'
                          : 'border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#E9A426]/55'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <select
                aria-label="চ্যানেল ফিল্টার"
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value as ChannelFilterId)}
                className="rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] focus:outline-none focus:border-[#E9A426] cursor-pointer"
              >
                {CHANNEL_FILTER_OPTIONS.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {DATE_FILTER_OPTIONS.map((opt) => {
                  const active = dateFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDateFilter(opt.id)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                          : 'border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#E9A426]/55'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>ফিল্টার পরিষ্কার করুন</span>
                </button>
              )}
            </div>
          </div>

          {/* EMPTY FILTER RESULT STATE */}
          {filteredCalls.length === 0 ? (
            <div className="xona-glass px-6 py-12 text-center space-y-3">
              <Search
                className="mx-auto h-8 w-8 text-[#0E6B5C]/45 dark:text-[#B9CFC9]/45"
                strokeWidth={1.6}
              />
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ফিল্টারের সাথে কোনো কল মেলেনি
              </h2>
              <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                অন্য তারিখ বা শব্দ দিয়ে খুঁজে দেখুন অথবা ফিল্টার পরিষ্কার করুন।
              </p>
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                <span>ফিল্টার পরিষ্কার করুন</span>
              </button>
            </div>
          ) : (
            /* DESKTOP SPLIT PANE: TIMELINE LEFT + SLIDE-IN DETAIL RIGHT */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div
                className={`space-y-7 ${
                  selectedCall ? 'lg:col-span-7' : 'lg:col-span-12'
                }`}
              >
                {dayGroups.map((group) => (
                  <section key={group.dayKey} className="space-y-3.5">
                    {/* Day Heading with Marigold Node */}
                    <div className="flex items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="h-3 w-3 rounded-full bg-[#E9A426] ring-4 ring-[#E9A426]/20 shrink-0"
                      />
                      <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {group.heading}
                      </h2>
                      <div
                        aria-hidden="true"
                        className="h-[1px] flex-1 bg-gradient-to-r from-[#0E6B5C]/25 dark:from-[#FAF6F0]/14 to-transparent"
                      />
                    </div>

                    {/* Vertical Slim Teal Rail Connecting Recording-Style Rows */}
                    <div className="relative pl-5 sm:pl-7 border-l-2 border-[#0E6B5C]/28 dark:border-[#0E6B5C]/65 ml-[5px] space-y-3">
                      {group.calls.map((call) => {
                        const date = getCallDate(call);
                        const timeLabel = formatCallTime(date);
                        const durationLabel = formatDurationDigits(call.durationSeconds);
                        const minutesUsed =
                          typeof call.minutesUsed === 'number' ? call.minutesUsed : 0;
                        const sourceLabel = formatSourceLabel(call.source, call.isTest);
                        const customerLabel =
                          call.customerName?.trim() ||
                          call.customerPhone?.trim() ||
                          'নাম জানা নেই';
                        const summaryLine = getSummaryFirstLine(call.summary);
                        const unansweredCount = Array.isArray(call.unanswered)
                          ? call.unanswered.filter((q) => q.trim().length > 0).length
                          : 0;
                        const bars = getDecorativeWaveformBars(call.id, 16);
                        const isSelected = call.id === selectedCallId;

                        return (
                          <div key={call.id} className="relative">
                            {/* Marigold Rail Connector Dot */}
                            <span
                              aria-hidden="true"
                              className={`absolute -left-[25px] sm:-left-[33px] top-6 h-2.5 w-2.5 rounded-full border-2 transition-colors ${
                                isSelected
                                  ? 'border-[#E9A426] bg-[#E9A426] shadow-[0_0_10px_rgba(233,164,38,0.85)]'
                                  : 'border-[#0E6B5C] dark:border-[#E9A426]/75 bg-[#FAF6F0] dark:bg-[#06231E]'
                              }`}
                            />

                            <button
                              type="button"
                              onClick={() => setSelectedCallId(call.id)}
                              className={`w-full text-left xona-glass xona-card-lift p-4 sm:p-5 transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-[#E9A426] ring-1 ring-[#E9A426]/45'
                                  : ''
                              }`}
                            >
                              {/* Top Meta Line */}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                                    {timeLabel}
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                                      call.isTest
                                        ? 'bg-[#E9A426]/20 text-[#9A650B] dark:text-[#E9A426]'
                                        : 'bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#7CEAD0]'
                                    }`}
                                  >
                                    {call.source === 'sim' ? (
                                      <Smartphone className="h-3 w-3" strokeWidth={1.8} />
                                    ) : (
                                      <Globe className="h-3 w-3" strokeWidth={1.8} />
                                    )}
                                    <span>{sourceLabel}</span>
                                  </span>
                                  {(call.answeredByName || call.handoffStaffName) && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#2FBF71]/15 text-[#1A7D48] dark:text-[#6EE7A8] px-2.5 py-0.5 font-semibold">
                                      <User className="h-3 w-3" strokeWidth={2} />
                                      <span>ধরেছেন: {call.answeredByName || call.handoffStaffName}</span>
                                    </span>
                                  )}
                                  {(call.callbackCreated ||
                                    Boolean(call.callbackTicketId) ||
                                    callbackCallIds.has(call.id)) && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426] px-2.5 py-0.5 font-semibold">
                                      <PhoneCall className="h-3 w-3" strokeWidth={2} />
                                      <span>কলব্যাক</span>
                                    </span>
                                  )}
                                  {(() => {
                                    const outcomeBadge = getCallOutcomeBadgeMeta(call);
                                    return (
                                      <span
                                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold ${outcomeBadge.className}`}
                                      >
                                        {outcomeBadge.label}
                                      </span>
                                    );
                                  })()}
                                  {unansweredCount > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426] px-2.5 py-0.5 font-bold xona-digits">
                                      <HelpCircle className="h-3 w-3" strokeWidth={2} />
                                      <span>{toBanglaNumber(unansweredCount)}টি উত্তর বাকি</span>
                                    </span>
                                  )}
                                  {call.recordingUrl && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#0E6B5C]/14 dark:bg-[#2FBF71]/18 text-[#0E6B5C] dark:text-[#7CEAD0] px-2.5 py-0.5 font-semibold">
                                      <Play className="h-2.5 w-2.5 fill-current" />
                                      <span>রেকর্ডিং</span>
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums shrink-0">
                                  <span className="inline-flex items-center gap-1 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                                    <Clock className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={1.9} />
                                    <span>{durationLabel}</span>
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{toBanglaNumber(minutesUsed)} মিনিট</span>
                                </div>
                              </div>

                              {/* Middle Row: Customer + Summary + Decorative Waveform Silhouette */}
                              <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#274640] dark:text-[#B9CFC9]">
                                    <span className="inline-flex items-center gap-1">
                                      <User className="h-3.5 w-3.5 opacity-75" strokeWidth={1.8} />
                                      <span>{customerLabel}</span>
                                    </span>
                                    {call.customerName?.trim() && call.customerPhone?.trim() && (
                                      <span className="inline-flex items-center gap-1 text-[#4C7169] dark:text-[#B9CFC9]/80 tabular-nums">
                                        <Phone className="h-3 w-3 opacity-70" strokeWidth={1.8} />
                                        <span>{call.customerPhone.trim()}</span>
                                      </span>
                                    )}
                                  </div>

                                  <p className="text-sm text-[#06231E] dark:text-[#FAF6F0]/92 line-clamp-2 leading-relaxed">
                                    {summaryLine || (
                                      <span className="italic text-[#4C7169] dark:text-[#B9CFC9]/70">
                                        সারাংশ তৈরি হয়নি
                                      </span>
                                    )}
                                  </p>
                                </div>

                                {/* Purely Decorative Waveform Silhouette (never implies playable audio) */}
                                <div
                                  aria-hidden="true"
                                  className="hidden sm:flex items-center gap-[3px] h-7 shrink-0 opacity-65"
                                >
                                  {bars.map((h, bIdx) => (
                                    <span
                                      key={bIdx}
                                      className={`w-[3px] rounded-full ${
                                        isSelected
                                          ? 'bg-[#E9A426]/80'
                                          : 'bg-[#0E6B5C]/35 dark:bg-[#B9CFC9]/28'
                                      }`}
                                      style={{ height: `${h}px` }}
                                    />
                                  ))}
                                </div>
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}

                {/* Pagination Button ("আরো দেখুন") */}
                {canLoadMore && (
                  <div className="pt-2 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => setPageLimit((prev) => prev + PAGE_SIZE)}
                      className="xona-btn-secondary px-6 py-2.5 text-sm cursor-pointer"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                          <span>লোড হচ্ছে...</span>
                        </>
                      ) : (
                        <span>আরো দেখুন</span>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Detail Panel (Desktop Slide-In Right / Mobile Full-Screen Sheet) */}
              <AnimatePresence>
                {selectedCall && (
                  <div className="lg:col-span-5">
                    <CallDetailPanel
                      call={selectedCall}
                      hasCallback={
                        selectedCall.callbackCreated ||
                        Boolean(selectedCall.callbackTicketId) ||
                        callbackCallIds.has(selectedCall.id)
                      }
                      supervisorLogs={supervisorLogs.filter(
                        (l) =>
                          l.callId === selectedCall.id ||
                          (Boolean(selectedCall.incomingCallId) &&
                            l.callId === selectedCall.incomingCallId),
                      )}
                      readOnly={isStaff}
                      deleting={deletingCall}
                      canDialInApp={canDialInApp}
                      onDialInApp={onDialInApp}
                      onClose={() => setSelectedCallId(null)}
                      onTeachQuestion={(q) => setTeachQuestion(q)}
                      onDeleteCall={handleDeleteCall}
                    />
                  </div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {/* TEACH ANSWER SHEET / DIALOG (Owner only) */}
      {!isStaff && (
        <TeachAnswerModal
          open={teachQuestion !== null}
          tenantId={tenantId}
          initialQuestion={teachQuestion ?? ''}
          calls={calls}
          onClose={() => setTeachQuestion(null)}
          onSuccessToast={(msg) => showToast(msg)}
        />
      )}

      {/* FLOATING BANGLA TOAST */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
