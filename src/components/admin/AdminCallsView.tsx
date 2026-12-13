import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Clock,
  Download,
  Filter,
  HelpCircle,
  Loader2,
  PhoneCall,
  ShieldAlert,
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
  getCallTimestampMs,
  getSummaryFirstLine,
} from '../../lib/callHistoryUtils';
import { toBanglaNumber, type TenantCallRecord, type TenantRecord } from '../../types/xona';
import { CallDetailPanel } from '../history/CallDetailPanel';

type CallsSubTab = 'all' | 'unanswered' | 'abuse';

interface AdminCallsViewProps {
  tenants: TenantRecord[];
  urlSubtab?: string;
  onSelectSubtab?: (sub: CallsSubTab) => void;
  onInspectTenant?: (tenantId: string) => void;
}

export function AdminCallsView({
  tenants,
  urlSubtab,
  onSelectSubtab,
  onInspectTenant,
}: AdminCallsViewProps) {
  const [selectedTenantId, setSelectedTenantId] = useState<string>('all');
  const [localSubTab, setLocalSubTab] = useState<CallsSubTab>('all');
  const [calls, setCalls] = useState<TenantCallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);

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
        setCalls(items);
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

  const abuseMap = useMemo(() => detectCallAbuseFlags(calls, tenantMap), [calls, tenantMap]);
  const flaggedCalls = useMemo(
    () => calls.filter((c) => abuseMap.has(`${c.tenantId}_${c.id}`)),
    [calls, abuseMap],
  );
  const unansweredGroups = useMemo(
    () => aggregateCrossTenantUnanswered(calls, tenantMap),
    [calls, tenantMap],
  );

  const visibleCalls = activeSubTab === 'abuse' ? flaggedCalls : calls;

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
      {/* Header + Tenant Filter + CSV Export */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
            মোট {formatBnNumber(calls.length)}টি কল · উত্তর-না-পাওয়া{' '}
            {formatBnNumber(unansweredGroups.length)}টি · ফ্ল্যাগ{' '}
            {formatBnNumber(flaggedCalls.length)}টি
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সকল ব্যবসার কল ও বিশ্লেষণ
          </h1>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
          <div className="flex items-center gap-2 flex-1 sm:flex-initial">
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
              className="xona-input py-2.5 text-sm sm:min-w-[220px]"
            >
              <option value="all">সব ব্যবসা ({formatBnNumber(tenants.length)})</option>
              {tenants.map((t) => (
                <option key={t.tenantId} value={t.tenantId}>
                  {t.businessName}
                </option>
              ))}
            </select>
          </div>

          {(() => {
            const csvDisabled =
              loading || visibleCalls.length === 0 || activeSubTab === 'unanswered';
            return (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={csvDisabled}
                aria-disabled={csvDisabled}
                title={
                  csvDisabled
                    ? 'এক্সপোর্ট করার মতো কোনো কল নেই'
                    : 'বর্তমান তালিকা CSV ফাইল হিসেবে ডাউনলোড করুন'
                }
                className={`inline-flex items-center gap-2 rounded-xl py-2.5 px-4 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
                  csvDisabled
                    ? 'border border-dashed border-[#0F2421]/18 dark:border-[#FAF6F0]/18 bg-[#0F2421]/[0.04] dark:bg-[#FAF6F0]/[0.04] text-[#0F2421]/40 dark:text-[#FAF6F0]/40 cursor-not-allowed select-none'
                    : 'xona-btn-secondary cursor-pointer'
                }`}
              >
                <Download className="h-4 w-4" strokeWidth={1.9} />
                <span>CSV এক্সপোর্ট</span>
              </button>
            );
          })()}
        </div>
      </div>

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
              ? 'দীর্ঘ কল, বারবার কল, সংক্ষিপ্ত ড্রপ বার্স্ট বা ব্লকড নাম্বার শনাক্ত হলে এখানে স্বয়ংক্রিয়ভাবে তালিকাভুক্ত হবে।'
              : selectedTenantId === 'all'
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

                    <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                      {formatBanglaWeekdayDate(date)} · {toBanglaNumber(formatCallTime(date))}
                      {call.customerPhone ? ` · ${call.customerPhone}` : ''}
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

