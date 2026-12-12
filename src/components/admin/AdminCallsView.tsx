import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  Building2,
  Clock,
  Filter,
  HelpCircle,
  PhoneCall,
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
import { db } from '../../lib/firebase';
import {
  formatBanglaWeekdayDate,
  formatCallTime,
  formatDurationDigits,
  getCallDate,
  getCallTimestampMs,
  getSummaryFirstLine,
} from '../../lib/callHistoryUtils';
import type { TenantCallRecord, TenantRecord } from '../../types/xona';
import { CallDetailPanel } from '../history/CallDetailPanel';

interface AdminCallsViewProps {
  tenants: TenantRecord[];
}

export function AdminCallsView({ tenants }: AdminCallsViewProps) {
  const [selectedTenantId, setSelectedTenantId] = useState<string>('all');
  const [calls, setCalls] = useState<TenantCallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);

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
          setCalls(items);
          setLoading(false);
        },
        () => {
          if (!active) return;
          setErrorMsg('এই ব্যবসার কল তালিকা লোড করা যায়নি।');
          setCalls([]);
          setLoading(false);
        },
      );
      return () => {
        active = false;
        unsub();
      };
    }

    // All tenants: try live collectionGroup(db, 'calls') first; fallback to per-tenant reads if rules/index block collectionGroup
    const cgQuery = query(collectionGroup(db, 'calls'), limit(200));
    const unsub = onSnapshot(
      cgQuery,
      (snap) => {
        if (!active) return;
        const items: TenantCallRecord[] = [];
        for (const d of snap.docs) {
          // Only include subcollection docs under tenants/{tenantId}/calls/{sessionId}
          const parentCol = d.ref.parent.parent?.parent?.id;
          const parentTenantId =
            parentCol === 'tenants' ? d.ref.parent.parent?.id : undefined;
          if (!parentTenantId) continue;
          const parsed = parseDoc(d.id, d.data() as Record<string, unknown>, parentTenantId);
          if (parsed) items.push(parsed);
        }
        items.sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a));
        setCalls(items);
        setLoading(false);
      },
      async () => {
        // Fallback: read from each tenant's subcollection directly (zero collectionGroup index needed)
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
          setCalls(merged);
          setLoading(false);
        } catch {
          if (!active) return;
          setErrorMsg('কল তালিকা লোড করা যায়নি। Firestore rules যাচাই করুন।');
          setCalls([]);
          setLoading(false);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [selectedTenantId, tenantIdsKey]);

  const selectedCall = useMemo(
    () => calls.find((c) => c.id === selectedCallId) ?? null,
    [calls, selectedCallId],
  );

  return (
    <div className="space-y-6">
      {/* Header + Tenant Filter */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
            মোট {calls.length}টি কল
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সকল ব্যবসার কল
          </h1>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          <Filter
            className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
            strokeWidth={1.8}
          />
          <select
            aria-label="ব্যবসা অনুযায়ী ফিল্টার"
            value={selectedTenantId}
            onChange={(e) => {
              setSelectedTenantId(e.target.value);
              setSelectedCallId(null);
            }}
            className="xona-input py-2.5 text-sm sm:min-w-[240px]"
          >
            <option value="all">সব ব্যবসা ({tenants.length})</option>
            {tenants.map((t) => (
              <option key={t.tenantId} value={t.tenantId}>
                {t.businessName}
              </option>
            ))}
          </select>
        </div>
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
        <div className="xona-glass p-6 space-y-3">
          <div className="h-16 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
          <div className="h-16 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
          <div className="h-16 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
        </div>
      ) : calls.length === 0 ? (
        /* Honest Admin-Style Empty State */
        <div className="xona-glass p-10 sm:p-14 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
            <PhoneCall className="h-7 w-7" strokeWidth={1.6} />
          </div>
          <h2 className="mt-4 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            এখনো কোনো কল রেকর্ড নেই
          </h2>
          <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
            {selectedTenantId === 'all'
              ? 'যেকোনো টেন্যান্টে প্রথম AI কল সম্পন্ন হলে এখানে সাথে সাথে দেখা যাবে।'
              : 'নির্বাচিত ব্যবসার জন্য এখনো কোনো সম্পন্ন কল পাওয়া যায়নি।'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Calls Stream Left */}
          <div
            className={`space-y-3 ${selectedCall ? 'lg:col-span-7' : 'lg:col-span-12'}`}
          >
            {calls.map((call) => {
              const bizName =
                tenantMap.get(call.tenantId)?.businessName || call.tenantId;
              const date = getCallDate(call);
              const firstLine = getSummaryFirstLine(call.summary);
              const isSelected = call.id === selectedCallId;
              const unansweredCount = Array.isArray(call.unanswered)
                ? call.unanswered.filter((q) => q.trim().length > 0).length
                : 0;

              return (
                <button
                  key={`${call.tenantId}_${call.id}`}
                  type="button"
                  onClick={() => setSelectedCallId(call.id)}
                  className={`w-full text-left xona-glass xona-card-lift p-4 sm:p-5 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#E9A426] ring-1 ring-[#E9A426]/45'
                      : ''
                  }`}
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

                    <div className="flex items-center gap-2.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums shrink-0">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
                        <span>{formatDurationDigits(call.durationSeconds)}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                        {call.minutesUsed ?? 0} মিনিট
                      </span>
                    </div>
                  </div>

                  <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {formatBanglaWeekdayDate(date)} · {formatCallTime(date)}
                  </p>

                  <p className="mt-2.5 text-sm text-[#274640] dark:text-[#FAF6F0]/90 line-clamp-2 leading-relaxed">
                    {firstLine || (
                      <span className="italic text-[#4C7169] dark:text-[#B9CFC9]/70">
                        সারাংশ তৈরি হয়নি
                      </span>
                    )}
                  </p>

                  {unansweredCount > 0 && (
                    <div className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                      <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>{unansweredCount}টি উত্তর-না-পাওয়া প্রশ্ন</span>
                    </div>
                  )}
                </button>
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
