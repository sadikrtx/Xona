import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Calendar,
  ChevronDown,
  Clock,
  Download,
  Filter,
  HelpCircle,
  Loader2,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  RotateCcw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import {
  collection,
  collectionGroup,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { adminDb as db } from '../../lib/firebase';
import {
  aggregateCrossTenantUnanswered,
  buildAdminCallsCsv,
  detectCallAbuseFlags,
} from '../../lib/adminAuditUtils';
import { formatBnDateTime, formatBnNumber } from '../../lib/billingUtils';
import {
  formatBanglaWeekdayDate,
  formatCallTime,
  formatDurationDigits,
  getCallDate,
  getCallOutcomeBadgeMeta,
  getCallTimestampMs,
  getSummaryFirstLine,
  isSafeRecordingUrl,
  mergeCallTimelines,
} from '../../lib/callHistoryUtils';
import { getTimestampMs } from '../../lib/staffUtils';
import {
  toBanglaNumber,
  type IncomingCallRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';
import { CallDetailPanel } from '../history/CallDetailPanel';

type CallsSubTab = 'all' | 'unanswered' | 'abuse';

interface AdminCallsViewProps {
  tenants: TenantRecord[];
  urlSubtab?: string;
  onSelectSubtab?: (sub: CallsSubTab) => void;
  onInspectTenant?: (tenantId: string) => void;
  liveRingingCalls?: IncomingCallRecord[];
  demoTenantId?: string;
  onAnswerDemoCall?: (call: IncomingCallRecord) => Promise<void>;
  onDeclineDemoCall?: (call: IncomingCallRecord) => Promise<void>;
  answeringDemoCall?: boolean;
  decliningDemoCall?: boolean;
}

export function AdminCallsView({
  tenants,
  urlSubtab,
  onSelectSubtab,
  onInspectTenant,
  liveRingingCalls = [],
  demoTenantId,
  onAnswerDemoCall,
  onDeclineDemoCall,
  answeringDemoCall = false,
  decliningDemoCall = false,
}: AdminCallsViewProps) {
  const [selectedTenantId, setSelectedTenantId] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [filtersOpen, setFiltersOpen] = useState<boolean>(false);
  const [localSubTab, setLocalSubTab] = useState<CallsSubTab>('all');
  const [workerCalls, setWorkerCalls] = useState<TenantCallRecord[]>([]);
  const [incomingHistory, setIncomingHistory] = useState<IncomingCallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [ringNowMs, setRingNowMs] = useState(() => Date.now());

  const activeSubTab: CallsSubTab =
    urlSubtab === 'unanswered' || urlSubtab === 'abuse' || urlSubtab === 'all'
      ? urlSubtab
      : localSubTab;

  const setSubTab = (next: CallsSubTab) => {
    setLocalSubTab(next);
    setSelectedCallId(null);
    onSelectSubtab?.(next);
  };

  const tenantMap = useMemo(() => {
    const map = new Map<string, TenantRecord>();
    for (const t of tenants) {
      map.set(t.tenantId, t);
    }
    return map;
  }, [tenants]);

  const tenantIdsKey = useMemo(
    () => tenants.map((t) => t.tenantId).sort().join(','),
    [tenants],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    const parseDoc = (
      id: string,
      data: Record<string, unknown>,
      parentTenantId?: string,
    ): TenantCallRecord | null => {
      const tid =
        (typeof data.tenantId === 'string' && data.tenantId) || parentTenantId || '';
      if (!tid) return null;
      return {
        id,
        tenantId: tid,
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
        orderId: typeof data.orderId === 'string' ? data.orderId : null,
        answeredByName:
          typeof data.answeredByName === 'string'
            ? data.answeredByName
            : typeof data.handoffStaffName === 'string'
              ? data.handoffStaffName
              : null,
        handoffStaffName:
          typeof data.handoffStaffName === 'string' ? data.handoffStaffName : null,
        outcome: typeof data.outcome === 'string' ? data.outcome : null,
      };
    };

    if (selectedTenantId !== 'all') {
      const q = query(
        collection(db, 'tenants', selectedTenantId, 'calls'),
        orderBy('startedAt', 'desc'),
        limit(100),
      );
      const unsub = onSnapshot(
        q,
        (snap) => {
          if (!active) return;
          const items = snap.docs
            .map((d) => parseDoc(d.id, d.data() as Record<string, unknown>, selectedTenantId))
            .filter((item): item is TenantCallRecord => item !== null)
            .sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a));
          setWorkerCalls(items);
          setLoading(false);
        },
        () => {
          if (!active) return;
          setErrorMsg('এই ব্যবসার কল তালিকা লোড করা যায়নি।');
          setWorkerCalls([]);
          setLoading(false);
        },
      );
      return () => {
        active = false;
        unsub();
      };
    }

    // All tenants: try live collectionGroup(db, 'calls') first; fallback to per-tenant reads
    const cgQuery = query(collectionGroup(db, 'calls'), limit(200));
    const unsub = onSnapshot(
      cgQuery,
      (snap) => {
        if (!active) return;
        const items: TenantCallRecord[] = [];
        for (const d of snap.docs) {
          const parentCol = d.ref.parent.parent?.parent?.id;
          const parentTenantId =
            parentCol === 'tenants' ? d.ref.parent.parent?.id : undefined;
          if (!parentTenantId) continue;
          const parsed = parseDoc(d.id, d.data() as Record<string, unknown>, parentTenantId);
          if (parsed) items.push(parsed);
        }
        items.sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a));
        setWorkerCalls(items);
        setLoading(false);
      },
      async () => {
        try {
          const ids = tenantIdsKey ? tenantIdsKey.split(',').filter(Boolean) : [];
          const batches = await Promise.all(
            ids.slice(0, 40).map(async (tid) => {
              const snap = await getDocs(
                query(collection(db, 'tenants', tid, 'calls'), limit(50)),
              );
              return snap.docs
                .map((d) => parseDoc(d.id, d.data() as Record<string, unknown>, tid))
                .filter((item): item is TenantCallRecord => item !== null);
            }),
          );
          if (!active) return;
          const merged = batches
            .flat()
            .sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a))
            .slice(0, 150);
          setWorkerCalls(merged);
          setLoading(false);
        } catch {
          if (!active) return;
          setErrorMsg('কল তালিকা লোড করা যায়নি। Firestore rules যাচাই করুন।');
          setWorkerCalls([]);
          setLoading(false);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [selectedTenantId, tenantIdsKey]);

  // Also load finished handoff calls (incomingCalls) so every answered/missed handoff is visible in Admin Calls
  useEffect(() => {
    let active = true;

    const parseIncoming = (
      id: string,
      data: Record<string, unknown>,
      parentTenantId?: string,
    ): IncomingCallRecord | null => {
      const tid =
        (typeof data.tenantId === 'string' && data.tenantId) || parentTenantId || '';
      if (!tid) return null;
      return {
        id,
        tenantId: tid,
        ...(data as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
      };
    };

    if (selectedTenantId !== 'all') {
      const unsub = onSnapshot(
        query(
          collection(db, 'tenants', selectedTenantId, 'incomingCalls'),
          orderBy('createdAt', 'desc'),
          limit(60),
        ),
        (snap) => {
          if (!active) return;
          const items = snap.docs
            .map((d) => parseIncoming(d.id, d.data() as Record<string, unknown>, selectedTenantId))
            .filter((item): item is IncomingCallRecord => item !== null);
          setIncomingHistory(items);
        },
        () => {
          if (!active) return;
          setIncomingHistory([]);
        },
      );
      return () => {
        active = false;
        unsub();
      };
    }

    const unsub = onSnapshot(
      query(collectionGroup(db, 'incomingCalls'), limit(120)),
      (snap) => {
        if (!active) return;
        const items: IncomingCallRecord[] = [];
        for (const d of snap.docs) {
          const parentCol = d.ref.parent.parent?.parent?.id;
          const parentTenantId =
            parentCol === 'tenants' ? d.ref.parent.parent?.id : undefined;
          if (!parentTenantId) continue;
          const parsed = parseIncoming(d.id, d.data() as Record<string, unknown>, parentTenantId);
          if (parsed) items.push(parsed);
        }
        setIncomingHistory(items);
      },
      async () => {
        try {
          const ids = tenantIdsKey ? tenantIdsKey.split(',').filter(Boolean) : [];
          const batches = await Promise.all(
            ids.slice(0, 30).map(async (tid) => {
              const snap = await getDocs(
                query(collection(db, 'tenants', tid, 'incomingCalls'), limit(25)),
              );
              return snap.docs
                .map((d) => parseIncoming(d.id, d.data() as Record<string, unknown>, tid))
                .filter((item): item is IncomingCallRecord => item !== null);
            }),
          );
          if (!active) return;
          setIncomingHistory(batches.flat());
        } catch {
          if (!active) return;
          setIncomingHistory([]);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [selectedTenantId, tenantIdsKey]);

  const calls = useMemo(
    () => mergeCallTimelines(workerCalls, incomingHistory),
    [workerCalls, incomingHistory],
  );

  const visibleRingingCalls = useMemo(() => {
    if (selectedTenantId === 'all') return liveRingingCalls;
    return liveRingingCalls.filter((c) => c.tenantId === selectedTenantId);
  }, [liveRingingCalls, selectedTenantId]);

  useEffect(() => {
    if (visibleRingingCalls.length === 0) return;
    setRingNowMs(Date.now());
    const id = window.setInterval(() => setRingNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [visibleRingingCalls.length]);

  const filteredCalls = useMemo(() => {
    let minMs = 0;
    let maxMs = 0;
    if (dateFrom) {
      const parsed = new Date(`${dateFrom}T00:00:00+06:00`).getTime();
      if (Number.isFinite(parsed)) minMs = parsed;
    }
    if (dateTo) {
      const parsed = new Date(`${dateTo}T23:59:59+06:00`).getTime();
      if (Number.isFinite(parsed)) maxMs = parsed;
    }
    if (minMs === 0 && maxMs === 0) return calls;
    return calls.filter((c) => {
      const ms = getCallTimestampMs(c);
      if (minMs > 0 && ms < minMs) return false;
      if (maxMs > 0 && ms > maxMs) return false;
      return true;
    });
  }, [calls, dateFrom, dateTo]);

  const activeFilterCount =
    (selectedTenantId !== 'all' ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0);

  const abuseMap = useMemo(
    () => detectCallAbuseFlags(filteredCalls, tenantMap),
    [filteredCalls, tenantMap],
  );
  const flaggedCalls = useMemo(
    () => filteredCalls.filter((c) => abuseMap.has(`${c.tenantId}_${c.id}`)),
    [filteredCalls, abuseMap],
  );
  const unansweredGroups = useMemo(
    () => aggregateCrossTenantUnanswered(filteredCalls, tenantMap),
    [filteredCalls, tenantMap],
  );

  const visibleCalls = activeSubTab === 'abuse' ? flaggedCalls : filteredCalls;

  const selectedCall = useMemo(
    () => visibleCalls.find((c) => `${c.tenantId}_${c.id}` === selectedCallId) ?? null,
    [visibleCalls, selectedCallId],
  );

  const handleExportCsv = () => {
    if (loading || visibleCalls.length === 0) return;
    const csv = buildAdminCallsCsv(visibleCalls, tenantMap, abuseMap);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.download = `xona-admin-calls-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header + Collapsible Filters + CSV Export */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          {filteredCalls.length > 0 && (
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums mb-1">
              মোট {formatBnNumber(filteredCalls.length)}টি কল · উত্তর-না-পাওয়া{' '}
              {formatBnNumber(unansweredGroups.length)}টি · ফ্ল্যাগ{' '}
              {formatBnNumber(flaggedCalls.length)}টি
            </p>
          )}
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            কল ও বিশ্লেষণ
          </h1>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সকল ব্যবসার সম্পন্ন কল, উত্তর-না-পাওয়া প্রশ্ন ও সতর্কতা তালিকা।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className="xona-btn-secondary py-2 px-3.5 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
          >
            <Filter className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>
              ফিল্টার{activeFilterCount > 0 ? ` (${formatBnNumber(activeFilterCount)})` : ''}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${filtersOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {visibleCalls.length > 0 && activeSubTab !== 'unanswered' && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={loading}
              className="xona-btn-secondary py-2 px-3.5 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>CSV এক্সপোর্ট</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Filter Drawer Panel */}
      {filtersOpen && (
        <div className="xona-glass p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
              ব্যবসা
            </label>
            <select
              aria-label="ব্যবসা অনুযায়ী ফিল্টার"
              value={selectedTenantId}
              onChange={(e) => {
                setSelectedTenantId(e.target.value);
                setSelectedCallId(null);
              }}
              className="xona-input py-2 text-xs"
            >
              <option value="all">সব ব্যবসা ({formatBnNumber(tenants.length)})</option>
              {tenants.map((t) => (
                <option key={t.tenantId} value={t.tenantId}>
                  {t.businessName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
              <Calendar className="h-3 w-3" />
              <span>তারিখ থেকে</span>
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="xona-input py-2 text-xs"
            />
          </div>

          <div>
            <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
              <Calendar className="h-3 w-3" />
              <span>তারিখ পর্যন্ত</span>
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="xona-input py-2 text-xs"
            />
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              disabled={activeFilterCount === 0}
              onClick={() => {
                setSelectedTenantId('all');
                setDateFrom('');
                setDateTo('');
              }}
              className="xona-btn-secondary w-full sm:w-auto py-2 px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-45 inline-flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>ফিল্টার মুছুন</span>
            </button>
          </div>
        </div>
      )}

      {/* LIVE RINGING HANDOFFS SECTION (All tenants read-only monitor; Landing Demo answerable) */}
      {visibleRingingCalls.length > 0 && (
        <section
          aria-label="লাইভ রিং হচ্ছে"
          className="rounded-[24px] border-2 border-[#E4572E]/55 bg-[#E4572E]/[0.07] dark:bg-[#0A2E27]/95 p-4 sm:p-5 space-y-3 shadow-[0_14px_38px_-14px_rgba(228,87,46,0.35)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E4572E] opacity-75" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-[#E4572E]" />
              </span>
              <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                লাইভ রিং হচ্ছে ({formatBnNumber(visibleRingingCalls.length)}টি)
              </h2>
            </div>
            <span className="text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
              রিয়েল-টাইম হ্যান্ডঅফ মনিটর
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {visibleRingingCalls.map((ring) => {
              const bizName =
                tenantMap.get(ring.tenantId)?.businessName || ring.tenantId;
              const isDemoRing = Boolean(demoTenantId && ring.tenantId === demoTenantId);
              const createdMs = getTimestampMs(ring.createdAt);
              const waitSec =
                createdMs > 0 ? Math.max(0, Math.floor((ringNowMs - createdMs) / 1000)) : 0;

              return (
                <div
                  key={`${ring.tenantId}_${ring.id}`}
                  className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#06231E]/85 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <PhoneIncoming
                        className="h-4 w-4 text-[#E4572E] shrink-0 animate-pulse"
                        strokeWidth={2}
                      />
                      <span className="font-serif-bn text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                        {bizName}
                      </span>
                      {isDemoRing && (
                        <span className="rounded-full bg-[#E9A426]/20 border border-[#E9A426]/45 px-2 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#F6CB73] shrink-0">
                          পাবলিক ডেমো
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E4572E]/14 px-2.5 py-0.5 text-xs font-bold text-[#C23E1A] dark:text-[#FFB09A] xona-digits tabular-nums shrink-0">
                      <Clock className="h-3 w-3" strokeWidth={2} />
                      <span>অপেক্ষা {toBanglaNumber(formatDurationDigits(waitSec))}</span>
                    </span>
                  </div>

                  <div className="text-xs sm:text-sm text-[#06231E] dark:text-[#FAF6F0] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold">
                      {ring.customerName?.trim() || 'কাস্টমার'}
                    </span>
                    {ring.customerPhone && (
                      <>
                        <span aria-hidden="true" className="opacity-45">·</span>
                        <span className="font-mono text-xs text-[#0E6B5C] dark:text-[#E9A426]">
                          {ring.customerPhone}
                        </span>
                      </>
                    )}
                  </div>

                  {(ring.reason?.trim() || ring.summary?.trim()) && (
                    <div className="rounded-xl bg-[#0E6B5C]/[0.06] dark:bg-[#0A2E27]/80 px-3 py-2 text-xs text-[#274640] dark:text-[#FAF6F0]/88 space-y-0.5">
                      {ring.reason?.trim() && (
                        <p className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          কারণ: {ring.reason.trim()}
                        </p>
                      )}
                      {ring.summary?.trim() && (
                        <p className="line-clamp-2 leading-relaxed">{ring.summary.trim()}</p>
                      )}
                    </div>
                  )}

                  {isDemoRing && onAnswerDemoCall && onDeclineDemoCall ? (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={answeringDemoCall || decliningDemoCall}
                        onClick={() => void onAnswerDemoCall(ring)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#2FBF71] px-3 py-2 text-xs font-bold text-[#06231E] hover:brightness-105 cursor-pointer disabled:opacity-60"
                      >
                        <PhoneCall className="h-3.5 w-3.5" strokeWidth={2.2} />
                        <span>{answeringDemoCall ? 'ধরছে...' : 'কল ধরুন'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={answeringDemoCall || decliningDemoCall}
                        onClick={() => void onDeclineDemoCall(ring)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#E4572E]/50 bg-[#E4572E]/12 px-3 py-2 text-xs font-bold text-[#C23E1A] dark:text-[#FFB09A] hover:bg-[#E4572E]/20 cursor-pointer disabled:opacity-60"
                      >
                        <PhoneOff className="h-3.5 w-3.5" strokeWidth={2.2} />
                        <span>{decliningDemoCall ? 'কাটছে...' : 'কাটুন'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="pt-1 flex items-center justify-between gap-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      <span>মার্চেন্ট প্যানেলে রিং হচ্ছে (শুধু মনিটর ভিউ)</span>
                      {onInspectTenant && (
                        <button
                          type="button"
                          onClick={() => onInspectTenant(ring.tenantId)}
                          className="inline-flex items-center gap-1 font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          <span>ব্যবসা দেখুন</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* URL-Synced Sub-tabs: All Calls / Unanswered Aggregate / Abuse Flags */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
        {(
          [
            { id: 'all', label: `সব কল (${formatBnNumber(calls.length)})`, icon: PhoneCall },
            {
              id: 'unanswered',
              label: `উত্তর-না-পাওয়া প্রশ্ন (${formatBnNumber(unansweredGroups.length)})`,
              icon: HelpCircle,
            },
            {
              id: 'abuse',
              label: `অপব্যবহার ফ্ল্যাগ (${formatBnNumber(flaggedCalls.length)})`,
              icon: ShieldAlert,
            },
          ] as { id: CallsSubTab; label: string; icon: typeof PhoneCall }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer xona-digits ${
                isActive
                  ? tab.id === 'abuse'
                    ? 'bg-[#E4572E] text-[#FAF6F0]'
                    : 'bg-[#0E6B5C] text-[#FAF6F0]'
                  : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#E9A426]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A]"
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
          <span>কল তালিকা লোড হচ্ছে...</span>
        </div>
      ) : activeSubTab === 'unanswered' ? (
        unansweredGroups.length === 0 ? (
          <div className="xona-glass p-10 text-center">
            <HelpCircle
              className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#B9CFC9]/45"
              strokeWidth={1.6}
            />
            <h2 className="mt-4 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কোনো উত্তর-না-পাওয়া প্রশ্ন জমে নেই
            </h2>
            <p className="mt-1.5 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
              কোনো কলের সময় AI উত্তর দিতে না পারলে সেই প্রশ্নগুলো এখানে সব ব্যবসা মিলিয়ে একত্রে দেখাবে।
            </p>
          </div>
        ) : (
          <section className="xona-glass divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
            {unansweredGroups.map((g) => (
              <div
                key={g.normalizedKey}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    “{g.question}”
                  </p>
                  <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    ব্যবসা: {g.tenantNames.join(', ')}
                    {g.latestMs > 0
                      ? ` · সর্বশেষ: ${formatBnDateTime(new Date(g.latestMs).toISOString())}`
                      : ''}
                  </p>
                </div>
                <span className="self-start sm:self-center text-xs font-bold text-[#9A650B] dark:text-[#E9A426] bg-[#E9A426]/14 border border-[#E9A426]/30 rounded-full px-3 py-1 xona-digits shrink-0">
                  {formatBnNumber(g.count)} বার
                </span>
              </div>
            ))}
          </section>
        )
      ) : visibleCalls.length === 0 ? (
        <div className="xona-glass p-10 sm:p-14 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
            {activeSubTab === 'abuse' ? (
              <ShieldAlert className="h-7 w-7" strokeWidth={1.6} />
            ) : (
              <PhoneCall className="h-7 w-7" strokeWidth={1.6} />
            )}
          </div>
          <h2 className="mt-4 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {activeSubTab === 'abuse'
              ? 'কোনো অপব্যবহার ফ্ল্যাগ পাওয়া যায়নি'
              : 'এখনো কোনো কল রেকর্ড নেই'}
          </h2>
          <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
            {activeSubTab === 'abuse'
              ? 'দীর্ঘ কল, বারবার কল, সংক্ষিপ্ত ড্রপ বার্স্ট বা ব্লকড নম্বর শনাক্ত হলে এখানে স্বয়ংক্রিয়ভাবে তালিকাভুক্ত হবে।'
              : activeFilterCount > 0
                ? 'নির্বাচিত ফিল্টারে কোনো কল পাওয়া যায়নি। তারিখ বা ব্যবসা ফিল্টার পরিবর্তন করে দেখুন।'
                : 'যেকোনো ব্যবসায় প্রথম AI কল সম্পন্ন হলে এখানে সাথে সাথে দেখা যাবে।'}
          </p>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedTenantId('all');
                setDateFrom('');
                setDateTo('');
              }}
              className="mt-4 xona-btn-secondary px-4 py-2 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>সব ফিল্টার মুছুন</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Calls Stream Left */}
          <div
            className={`space-y-3 ${selectedCall ? 'lg:col-span-7' : 'lg:col-span-12'}`}
          >
            {visibleCalls.map((call) => {
              const compositeKey = `${call.tenantId}_${call.id}`;
              const bizName =
                tenantMap.get(call.tenantId)?.businessName || call.tenantId;
              const date = getCallDate(call);
              const firstLine = getSummaryFirstLine(call.summary);
              const isSelected = compositeKey === selectedCallId;
              const unansweredCount = Array.isArray(call.unanswered)
                ? call.unanswered.filter((q) => q.trim().length > 0).length
                : 0;
              const flags = abuseMap.get(compositeKey) || [];

              return (
                <div
                  key={compositeKey}
                  className={`xona-glass xona-card-lift p-4 sm:p-5 transition-all ${
                    isSelected ? 'border-[#E9A426] ring-1 ring-[#E9A426]/45' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedCallId(compositeKey)}
                    className="w-full text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Building2
                          className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                          strokeWidth={1.8}
                        />
                        <span className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {bizName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums shrink-0">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
                          <span>{toBanglaNumber(formatDurationDigits(call.durationSeconds))}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          {formatBnNumber(call.minutesUsed ?? 0)} মিনিট
                        </span>
                      </div>
                    </div>

                    <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span>
                        {formatBanglaWeekdayDate(date)} · {toBanglaNumber(formatCallTime(date))}
                      </span>
                      {call.customerName && <span>· {call.customerName}</span>}
                      {call.customerPhone && <span>· {call.customerPhone}</span>}
                      {(call.answeredByName || call.handoffStaffName || call.staffName) ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#2FBF71]/14 px-2 py-0.5 text-[11px] font-semibold text-[#177442] dark:text-[#7CE8AB]">
                          <UserCheck className="h-3 w-3" strokeWidth={2} />
                          <span>
                            {call.direction === 'outbound' ? 'করেছেন' : 'ধরেছেন'}:{' '}
                            {call.answeredByName || call.handoffStaffName || call.staffName}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-2 py-0.5 text-[11px] font-semibold text-[#355952] dark:text-[#C5DBD5]">
                          AI
                        </span>
                      )}
                      {call.orderId && (
                        <span className="inline-flex items-center rounded-full border border-[#E9A426]/40 bg-[#E9A426]/12 px-2 py-0.5 text-[11px] font-mono font-bold text-[#8F5F09] dark:text-[#FFE5A8]">
                          #{call.orderId}
                        </span>
                      )}
                      {(() => {
                        const outcomeBadge = getCallOutcomeBadgeMeta(call);
                        return (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${outcomeBadge.className}`}
                          >
                            {outcomeBadge.label}
                          </span>
                        );
                      })()}
                      {isSafeRecordingUrl(call.recordingUrl, call.tenantId) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#0E6B5C]/14 px-2 py-0.5 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#7CEAD0]">
                          রেকর্ডিং
                        </span>
                      )}
                    </p>

                    <p className="mt-2.5 text-sm text-[#274640] dark:text-[#FAF6F0]/90 line-clamp-2 leading-relaxed">
                      {firstLine || (
                        <span className="italic text-[#4C7169] dark:text-[#B9CFC9]/70">
                          সারাংশ তৈরি হয়নি
                        </span>
                      )}
                    </p>
                  </button>

                  {(unansweredCount > 0 || flags.length > 0) && (
                    <div className="mt-3 pt-2.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {unansweredCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#9A650B] dark:text-[#E9A426] xona-digits">
                            <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.9} />
                            <span>{formatBnNumber(unansweredCount)}টি উত্তর-না-পাওয়া</span>
                          </span>
                        )}
                        {flags.map((flag) => (
                          <span
                            key={flag.code}
                            className={`inline-flex items-center gap-1 text-xs font-bold xona-digits ${
                              flag.severity === 'high'
                                ? 'text-[#E4572E]'
                                : 'text-[#C4820C] dark:text-[#E9A426]'
                            }`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>{flag.label}</span>
                          </span>
                        ))}
                      </div>
                      {flags.length > 0 && onInspectTenant && (
                        <button
                          type="button"
                          onClick={() => onInspectTenant(call.tenantId)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          <span>ব্যবসা যাচাই</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Read-Only Shared Detail Panel Right */}
          <AnimatePresence>
            {selectedCall && (
              <div className="lg:col-span-5">
                <CallDetailPanel
                  call={selectedCall}
                  businessName={
                    tenantMap.get(selectedCall.tenantId)?.businessName ||
                    selectedCall.tenantId
                  }
                  readOnly
                  onClose={() => setSelectedCallId(null)}
                />
              </div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

