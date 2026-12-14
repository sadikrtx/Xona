import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
import { detectCallAbuseFlags } from '../../lib/adminAuditUtils';
import { DEMO_TENANT_ID, logAdminAudit } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { adminDb as db } from '../../lib/firebase';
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
}

export function AdminAbuseMonitorView({
  tenants,
  recentCalls,
  onInspectTenant,
}: AdminAbuseMonitorViewProps) {
  const { adminUser } = useAuth();
  const [demoSessions, setDemoSessions] = useState<DemoSessionRecord[]>([]);
  const [busyTenantId, setBusyTenantId] = useState<string | null>(null);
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
      .filter((c) => (callAbuseFlagsMap.get(c.id)?.length || 0) > 0)
      .map((c) => ({
        call: c,
        tenant: tenantMap.get(c.tenantId) ?? null,
        flags: callAbuseFlagsMap.get(c.id) || [],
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

  const handleToggleSuspend = async (tenant: TenantRecord) => {
    if (!adminUser?.email || tenant.tenantId === DEMO_TENANT_ID) return;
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
            ? 'অপব্যবহার মনিটর থেকে টেন্যান্ট স্থগিত করা হয়েছে।'
            : 'টেন্যান্ট পুনরায় সক্রিয় করা হয়েছে।',
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setFeedback(
        `${tenant.businessName} — ${nextStatus === 'suspended' ? 'স্থগিত করা হয়েছে' : 'সক্রিয় করা হয়েছে'}।`,
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'অ্যাকশন সম্পন্ন করা যায়নি।');
    } finally {
      setBusyTenantId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
          ফ্ল্যাগকৃত কল: {formatBnNumber(flaggedCalls.length)}টি · স্থগিত টেন্যান্ট: {formatBnNumber(tenantRiskSummary.blockedCount)}টি
        </p>
        <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          ফ্রড ও অপব্যবহার মনিটরিং
        </h1>
        <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          শর্ট-বার্স্ট স্প্যাম কল, ব্লকড নাম্বার/অরিজিন, টেন্যান্ট রেট-লিমিট এবং পাবলিক ডেমো ভিজিটর সীমা পর্যবেক্ষণ।
        </p>
      </div>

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
            <span>স্থগিত টেন্যান্ট</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.blockedCount)}টি
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#2FBF71]" />
            <span>ব্লক তালিকা (ফোন/ডোমেইন)</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.totalBlockedPhones)} / {formatBnNumber(tenantRiskSummary.totalBlockedOrigins)}
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#E9A426]" />
            <span>ডেমো ২-মি. ক্যাপ / ভারী ভিজিটর</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(tenantRiskSummary.demoCapHits)} / {formatBnNumber(tenantRiskSummary.heavyDemoVisitors.length)}
          </p>
        </div>
      </div>

      {/* Flagged Calls Table */}
      <section className="xona-glass overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between">
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            স্বয়ংক্রিয়ভাবে শনাক্ত সন্দেহজনক কল
          </h2>
          <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {formatBnNumber(flaggedCalls.length)}টি সতর্কতা
          </span>
        </div>

        {flaggedCalls.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <CheckCircle2 className="h-8 w-8 mx-auto text-[#2FBF71]" />
            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কোনো ফ্রড বা স্প্যাম কল ফ্ল্যাগ পাওয়া যায়নি
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              বারবার শর্ট-বার্স্ট কল, অস্বাভাবিক কল ফ্রিকোয়েন্সি বা ব্লকড নাম্বার শনাক্ত হলে এখানে স্বয়ংক্রিয়ভাবে তালিকাভুক্ত হবে।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto xona-scroll-clean">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                  <th className="py-3 px-4 font-semibold">টেন্যান্ট</th>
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
                      {tenant?.businessName || call.tenantId}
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
                          {tenant.tenantId !== DEMO_TENANT_ID && (
                            <button
                              type="button"
                              disabled={busyTenantId === tenant.tenantId}
                              onClick={() => void handleToggleSuspend(tenant)}
                              className="rounded-lg border border-[#E4572E]/40 bg-[#E4572E]/10 px-2.5 py-1 text-[11px] font-semibold text-[#B53714] dark:text-[#FFB09A] cursor-pointer"
                            >
                              {busyTenantId === tenant.tenantId ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : tenant.status === 'suspended' ? (
                                'সক্রিয় করুন'
                              ) : (
                                'স্থগিত করুন'
                              )}
                            </button>
                          )}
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

      {/* Tenant Guardrails Overview */}
      <section className="xona-glass p-5 space-y-3">
        <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
          টেন্যান্ট অপব্যবহার সুরক্ষা কনফিগারেশন
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {tenants.slice(0, 12).map((t) => (
            <div
              key={t.tenantId}
              className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/10 p-3.5 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {t.businessName}
                </p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  রেট: {formatBnNumber(t.abuseSettings?.widgetRateLimitPerMinute ?? 3)}/মি. · সর্বোচ্চ কল: {formatBnNumber(t.abuseSettings?.maxCallDurationMinutes ?? 15)} মি. · ব্লক: {formatBnNumber(t.abuseSettings?.blockedPhones?.length ?? 0)}
                </p>
              </div>
              {t.tenantId !== DEMO_TENANT_ID && (
                <button
                  type="button"
                  disabled={busyTenantId === t.tenantId}
                  onClick={() => void handleToggleSuspend(t)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    t.status === 'suspended'
                      ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                      : 'border border-[#E4572E]/35 text-[#B53714] dark:text-[#FFB09A]'
                  }`}
                >
                  {t.status === 'suspended' ? 'আনব্লক' : 'ব্লক'}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
