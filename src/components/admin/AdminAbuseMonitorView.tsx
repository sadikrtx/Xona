import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  Eye,
  Loader2,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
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
import { detectCallAbuseFlags } from '../../lib/adminAuditUtils';
import { DEMO_TENANT_ID, logAdminAudit } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { adminDb as db } from '../../lib/firebase';
import { DEFAULT_ABUSE_SETTINGS } from '../../lib/securityUtils';
import {
  formatBanglaDateTime,
  type DemoSessionRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';

interface AdminAbuseMonitorViewProps {
  tenants: TenantRecord[];
  recentCalls: TenantCallRecord[];
  onInspectTenant?: (tenant: TenantRecord) => void;
  onNavigateToLimits?: () => void;
}

export function AdminAbuseMonitorView({
  tenants,
  recentCalls,
  onInspectTenant,
  onNavigateToLimits,
}: AdminAbuseMonitorViewProps) {
  const { adminUser } = useAuth();
  const { siteSettingsDoc } = useSiteSettings();
  const [demoSessions, setDemoSessions] = useState<DemoSessionRecord[]>([]);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
  const [pendingSuspendTenant, setPendingSuspendTenant] = useState<TenantRecord | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'demoSessions'), orderBy('createdAt', 'desc'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setDemoSessions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DemoSessionRecord, 'id'>),
          })),
        );
      },
      () => setDemoSessions([]),
    );
    return () => unsub();
  }, []);

  const tenantMap = useMemo(() => {
    const m = new Map<string, TenantRecord>();
    for (const t of tenants) m.set(t.tenantId, t);
    return m;
  }, [tenants]);

  const callAbuseFlagsMap = useMemo(
    () => detectCallAbuseFlags(recentCalls, tenantMap),
    [recentCalls, tenantMap],
  );

  const flaggedCalls = useMemo(() => {
    return recentCalls
      .filter((c) => (callAbuseFlagsMap.get(`${c.tenantId}_${c.id}`)?.length || 0) > 0)
      .map((c) => ({
        call: c,
        tenant: tenantMap.get(c.tenantId) ?? null,
        flags: callAbuseFlagsMap.get(`${c.tenantId}_${c.id}`) || [],
      }));
  }, [recentCalls, callAbuseFlagsMap, tenantMap]);

  const tenantRiskSummary = useMemo(() => {
    const blockedCount = tenants.filter((t) => t.status === 'suspended').length;
    const totalBlockedPhones = tenants.reduce(
      (sum, t) => sum + (t.abuseSettings?.blockedPhones?.length || 0),
      0,
    );
    const totalBlockedOrigins = tenants.reduce(
      (sum, t) => sum + (t.abuseSettings?.blockedOrigins?.length || 0),
      0,
    );
    const demoCapHits = demoSessions.filter(
      (s) => s.endedByCap || s.status === 'capped' || s.status === 'blocked',
    ).length;

    // Identify repeat demo visitors (>= 3 sessions)
    const visitorCounts = new Map<string, number>();
    for (const s of demoSessions) {
      if (s.visitorId) {
        visitorCounts.set(s.visitorId, (visitorCounts.get(s.visitorId) || 0) + 1);
      }
    }
    const heavyDemoVisitors = Array.from(visitorCounts.entries())
      .filter(([, count]) => count >= 3)
      .sort((a, b) => b[1] - a[1]);

    return {
      blockedCount,
      totalBlockedPhones,
      totalBlockedOrigins,
      demoCapHits,
      heavyDemoVisitors,
    };
  }, [tenants, demoSessions]);

  const platformRateLimit =
    siteSettingsDoc?.defaultWidgetRateLimitPerMinute ?? DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute;
  const platformMaxCall =
    siteSettingsDoc?.defaultMaxCallDurationMinutes ?? DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes;
  const platformDailyCap =
    siteSettingsDoc?.defaultDailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap;

  const confirmToggleSuspend = async () => {
    const tenant = pendingSuspendTenant;
    if (!tenant || !adminUser?.email) return;
    setBusyTenantId(tenant.tenantId);
    setFeedback(null);
    const nextStatus = tenant.status === 'suspended' ? 'active' : 'suspended';
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        status: nextStatus,
        statusReason:
          nextStatus === 'suspended'
            ? 'ফ্রড ও অপব্যবহার মনিটর থেকে সাময়িকভাবে স্থগিত করা হয়েছে'
            : null,
        updatedAt: serverTimestamp(),
      });
      void logAdminAudit(db, {
        action: nextStatus === 'suspended' ? 'abuse_suspend_tenant' : 'abuse_unsuspend_tenant',
        category: 'security',
        targetType: 'tenant',
        targetId: tenant.tenantId,
        targetLabel: tenant.businessName,
        details:
          nextStatus === 'suspended'
            ? 'অপব্যবহার মনিটর থেকে ব্যবসা স্থগিত করা হয়েছে।'
            : 'ব্যবসা পুনরায় সচল করা হয়েছে।',
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setFeedback(
        `${tenant.businessName} — ${nextStatus === 'suspended' ? 'স্থগিত করা হয়েছে' : 'সচল করা হয়েছে'}।`,
      );
      setPendingSuspendTenant(null);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'অ্যাকশন সম্পন্ন করা যায়নি।');
    } finally {
      setBusyTenantId(null);
    }
  };

  const suspendedTenants = useMemo(
    () => tenants.filter((t) => t.status === 'suspended'),
    [tenants],
  );
  const blockedEntryRows = useMemo(
    () =>
      tenants
        .filter(
          (t) =>
            (t.abuseSettings?.blockedPhones?.length || 0) > 0 ||
            (t.abuseSettings?.blockedOrigins?.length || 0) > 0,
        )
        .map((t) => ({
          tenant: t,
          phones: t.abuseSettings?.blockedPhones || [],
          origins: t.abuseSettings?.blockedOrigins || [],
        })),
    [tenants],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
            ফ্ল্যাগকৃত কল: {formatBnNumber(flaggedCalls.length)}টি · স্থগিত ব্যবসা: {formatBnNumber(tenantRiskSummary.blockedCount)}টি
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            ঝুঁকি ও অপব্যবহার প্রতিরোধ
          </h1>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            ব্লক তালিকা, রেট-লিমিট, ডেমো সীমা ও সন্দেহজনক কল পর্যবেক্ষণ।
          </p>
        </div>
      </div>

      {/* One-line risk scale legend */}
      <p className="text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9] border-l-2 border-[#E9A426] pl-3">
        ঝুঁকির মাত্রা: <span className="font-semibold text-[#177442] dark:text-[#7CE8AB]">কম</span> (স্বাভাবিক) ·{' '}
        <span className="font-semibold text-[#9A650B] dark:text-[#E9A426]">মাঝারি</span> (একাধিক ক্যাপ হিট বা সতর্কতা) ·{' '}
        <span className="font-semibold text-[#E4572E]">উচ্চ</span> (স্প্যাম বার্স্ট, ব্লক নম্বর বা স্থগিত ব্যবসা)
      </p>

      {feedback && (
        <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-4 py-2.5 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB]">
          {feedback}
        </div>
      )}

      {/* Risk KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-[#E4572E]" />
            <span>সন্দেহজনক কল ফ্ল্যাগ</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(flaggedCalls.length)}টি
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Ban className="h-3.5 w-3.5 text-[#E9A426]" />
            <span>স্থগিত ব্যবসা</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.blockedCount)}টি
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#2FBF71]" />
            <span>ব্লক তালিকা (ফোন / ডোমেইন)</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.totalBlockedPhones)} / {formatBnNumber(tenantRiskSummary.totalBlockedOrigins)}
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#E9A426]" />
            <span>ডেমো ক্যাপ / ভারী ভিজিটর</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.demoCapHits)} / {formatBnNumber(tenantRiskSummary.heavyDemoVisitors.length)}
          </p>
        </div>
      </div>

      {/* Section 1: Flagged Calls */}
      <section className="xona-glass overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between">
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সন্দেহজনক কল সতর্কতা
          </h2>
          <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {formatBnNumber(flaggedCalls.length)}টি
          </span>
        </div>

        {flaggedCalls.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-1.5">
            <CheckCircle2 className="h-7 w-7 mx-auto text-[#2FBF71]" />
            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কোনো স্প্যাম বা অপব্যবহার কল ফ্ল্যাগ নেই
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              শর্ট-বার্স্ট কল, অস্বাভাবিক কল ফ্রিকোয়েন্সি বা ব্লকড নম্বর শনাক্ত হলে এখানে তালিকাভুক্ত হবে।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto xona-scroll-clean">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                  <th className="py-3 px-4 font-semibold">ব্যবসা</th>
                  <th className="py-3 px-4 font-semibold">কলার</th>
                  <th className="py-3 px-4 font-semibold">ফ্ল্যাগ কারণ</th>
                  <th className="py-3 px-4 font-semibold">সময়</th>
                  <th className="py-3 px-4 font-semibold text-right">অ্যাকশন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
                {flaggedCalls.slice(0, 40).map(({ call, tenant, flags }) => (
                  <tr key={call.id} className="hover:bg-[#0E6B5C]/5 dark:hover:bg-[#FAF6F0]/4">
                    <td className="py-3 px-4 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      <span>{tenant?.businessName || call.tenantId}</span>
                      {tenant?.tenantId === DEMO_TENANT_ID && (
                        <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-[#0E6B5C]/12 dark:bg-[#E9A426]/16 px-2 py-0.5 text-[10px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                          সুরক্ষিত ডেমো
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#355952] dark:text-[#B9CFC9]">
                      {call.customerPhone || call.customerName || 'অজ্ঞাত'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {flags.map((f, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 font-semibold text-[#E4572E]"
                          >
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            {f.label}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {typeof call.startedAt === 'object' && call.startedAt !== null
                        ? formatBanglaDateTime(call.startedAt)
                        : call.startedAt || '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {tenant && (
                        <div className="inline-flex items-center gap-2">
                          {onInspectTenant && (
                            <button
                              type="button"
                              onClick={() => onInspectTenant(tenant)}
                              className="xona-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                            >
                              <Eye className="h-3 w-3" />
                              <span>প্রিভিউ</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyTenantId === tenant.tenantId}
                            onClick={() => setPendingSuspendTenant(tenant)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                              tenant.status === 'suspended'
                                ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                                : 'border border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
                            }`}
                          >
                            {busyTenantId === tenant.tenantId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : tenant.status === 'suspended' ? (
                              'সচল করুন'
                            ) : (
                              'স্থগিত করুন'
                            )}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 2: ব্লক তালিকা + ডেমো সীমা (2-col) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="xona-glass p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-2.5">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ব্লক তালিকা
            </h2>
            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              স্থগিত: {formatBnNumber(suspendedTenants.length)} · ফোন: {formatBnNumber(tenantRiskSummary.totalBlockedPhones)} · ডোমেইন: {formatBnNumber(tenantRiskSummary.totalBlockedOrigins)}
            </span>
          </div>

          {suspendedTenants.length === 0 && blockedEntryRows.length === 0 ? (
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] py-4">
              কোনো স্থগিত ব্যবসা বা ব্লক করা নম্বর/ডোমেইন নেই।
            </p>
          ) : (
            <div className="space-y-2.5">
              {suspendedTenants.map((t) => (
                <div
                  key={`sus_${t.tenantId}`}
                  className="rounded-xl border border-[#E4572E]/30 bg-[#E4572E]/[0.05] p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {t.businessName}
                    </p>
                    <p className="text-[11px] text-[#B53714] dark:text-[#FFB09A] truncate">
                      স্থগিত ব্যবসা{t.statusReason ? ` · ${t.statusReason}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyTenantId === t.tenantId}
                    onClick={() => setPendingSuspendTenant(t)}
                    className="shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB] cursor-pointer"
                  >
                    সচল করুন
                  </button>
                </div>
              ))}
              {blockedEntryRows.map(({ tenant, phones, origins }) => (
                <div
                  key={`blk_${tenant.tenantId}`}
                  className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/10 p-3 text-xs space-y-1"
                >
                  <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {tenant.businessName}
                  </p>
                  {phones.length > 0 && (
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      ব্লকড নম্বর ({formatBnNumber(phones.length)}): {phones.slice(0, 4).join(', ')}
                    </p>
                  )}
                  {origins.length > 0 && (
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      ব্লকড ডোমেইন ({formatBnNumber(origins.length)}): {origins.slice(0, 4).join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="xona-glass p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-2.5">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ডেমো সীমা
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#0E6B5C]/12 dark:bg-[#E9A426]/16 px-2.5 py-0.5 text-[10px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              সুরক্ষিত ডেমো
            </span>
          </div>

          <p className="text-xs text-[#355952] dark:text-[#B9CFC9] xona-digits">
            ২-মিনিট ক্যাপে শেষ হয়েছে: <strong>{formatBnNumber(tenantRiskSummary.demoCapHits)}টি</strong> ·
            একাধিকবার কল করা ভিজিটর (≥৩): <strong>{formatBnNumber(tenantRiskSummary.heavyDemoVisitors.length)}জন</strong>
          </p>

          {tenantRiskSummary.heavyDemoVisitors.length === 0 ? (
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] py-2">
              বর্তমানে কোনো অতিরিক্ত ব্যবহারকারী ডেমো ভিজিটর নেই।
            </p>
          ) : (
            <div className="space-y-2">
              {tenantRiskSummary.heavyDemoVisitors.slice(0, 6).map(([visitorId, count]) => (
                <div
                  key={visitorId}
                  className="rounded-xl border border-[#E9A426]/25 bg-[#E9A426]/[0.06] px-3 py-2 flex items-center justify-between text-xs"
                >
                  <span className="font-mono text-[11px] text-[#06231E] dark:text-[#FAF6F0]">
                    {visitorId.slice(0, 18)}
                  </span>
                  <span className="font-bold text-[#9A650B] dark:text-[#E9A426] xona-digits">
                    {formatBnNumber(count)}টি সেশন
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Section 3: রেট-লিমিট (Platform Defaults + Per-Business Controls) */}
      <section className="xona-glass p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="space-y-1">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] inline-flex items-center gap-2">
              <Settings className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>রেট-লিমিট ও ব্যবসা সুরক্ষা</span>
            </h2>
            <p className="text-xs text-[#355952] dark:text-[#B9CFC9] xona-digits tabular-nums">
              ডিফল্ট: {formatBnNumber(platformRateLimit)} কল/মিনিট · সর্বোচ্চ {formatBnNumber(platformMaxCall)} মিনিট/কল · দৈনিক সীমা {formatBnNumber(platformDailyCap)} মিনিট
            </p>
          </div>
          {onNavigateToLimits && (
            <button
              type="button"
              onClick={onNavigateToLimits}
              className="xona-btn-secondary px-3.5 py-2 text-xs font-semibold shrink-0 cursor-pointer self-start md:self-center"
            >
              <span>সেটিংসে ডিফল্ট সীমা পরিবর্তন করুন</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {tenants.slice(0, 12).map((t) => {
            const isDemo = t.tenantId === DEMO_TENANT_ID;
            return (
              <div
                key={t.tenantId}
                className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/10 p-3.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {t.businessName}
                    </p>
                    {isDemo && (
                      <span className="shrink-0 rounded-full bg-[#0E6B5C]/12 dark:bg-[#E9A426]/16 px-2 py-0.5 text-[10px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                        সুরক্ষিত ডেমো
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    রেট: {formatBnNumber(t.abuseSettings?.widgetRateLimitPerMinute ?? platformRateLimit)} কল/মিনিট · দৈনিক: {formatBnNumber(t.abuseSettings?.dailyMinuteCap ?? platformDailyCap)} মিনিট · ব্লক: {formatBnNumber(t.abuseSettings?.blockedPhones?.length ?? 0)}টি
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyTenantId === t.tenantId}
                  onClick={() => setPendingSuspendTenant(t)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    t.status === 'suspended'
                      ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                      : 'border border-[#E4572E]/35 text-[#B53714] dark:text-[#FFB09A]'
                  }`}
                >
                  {t.status === 'suspended' ? 'সচল করুন' : 'স্থগিত করুন'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Suspend / Reactivate Confirmation Modal */}
      {pendingSuspendTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/78 backdrop-blur-sm p-4"
          onClick={() => setPendingSuspendTenant(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {pendingSuspendTenant.status === 'suspended'
                  ? 'ব্যবসা পুনরায় সচল করুন'
                  : 'ব্যবসা স্থগিত নিশ্চিত করুন'}
              </h3>
              <button
                type="button"
                onClick={() => setPendingSuspendTenant(null)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              ব্যবসা: <strong>{pendingSuspendTenant.businessName}</strong>
              {pendingSuspendTenant.status === 'suspended'
                ? ' — এটি পুনরায় সচল করলে মার্চেন্ট প্যানেল ও উইজেট কল আবার চালু হবে।'
                : ' — স্থগিত করলে মার্চেন্ট প্যানেল ও উইজেট কল তাৎক্ষণিকভাবে বন্ধ হয়ে যাবে।'}
            </p>

            {pendingSuspendTenant.tenantId === DEMO_TENANT_ID &&
              pendingSuspendTenant.status !== 'suspended' && (
                <p className="rounded-xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-3 py-2 text-xs font-semibold text-[#8F5F09] dark:text-[#F6CB73]">
                  সতর্কতা: এটি সুরক্ষিত ডেমো ব্যবসা — স্থগিত করলে ল্যান্ডিং পেজের ডেমো কলও বন্ধ হবে।
                </p>
              )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingSuspendTenant(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={busyTenantId === pendingSuspendTenant.tenantId}
                onClick={() => void confirmToggleSuspend()}
                className={`px-4 py-2 rounded-full text-xs font-bold cursor-pointer disabled:opacity-55 inline-flex items-center gap-1.5 ${
                  pendingSuspendTenant.status === 'suspended'
                    ? 'bg-[#2FBF71] text-[#06231E]'
                    : 'bg-[#E4572E] text-[#FAF6F0]'
                }`}
              >
                {busyTenantId === pendingSuspendTenant.tenantId && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {pendingSuspendTenant.status === 'suspended'
                    ? 'সচল নিশ্চিত করুন'
                    : 'স্থগিত নিশ্চিত করুন'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
