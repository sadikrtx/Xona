import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Download,
  Loader2,
  PhoneCall,
  Rocket,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { downloadCsvFile, resolveDemoStatusMeta } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { parseDateValue } from '../../lib/callHistoryUtils';
import { adminDb as db } from '../../lib/firebase';
import { evaluatePublicDemoAvailability, getDhakaDateKey } from '../../lib/launchDefaults';
import {
  formatBanglaDateTime,
  formatCallDuration,
  type AdminTabId,
  type DemoSessionRecord,
} from '../../types/xona';

interface AdminDemoAnalyticsViewProps {
  onNavigateTab?: (tab: AdminTabId) => void;
}

const STATUS_LABELS: Record<DemoSessionRecord['status'], string> = {
  started: 'শুরু হয়েছে',
  completed: 'সম্পন্ন',
  capped: '২-মিনিট সীমায় শেষ',
  blocked: 'ব্লকড',
  failed: 'ব্যর্থ',
};

export function AdminDemoAnalyticsView({ onNavigateTab }: AdminDemoAnalyticsViewProps) {
  const { workerUrl, launchSettings, demoUsage } = useSiteSettings();
  const [sessions, setSessions] = useState<DemoSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const q = query(collection(db, 'demoSessions'), orderBy('createdAt', 'desc'), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setSessions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DemoSessionRecord, 'id'>),
          })),
        );
        setLoading(false);
      },
      () => {
        setSessions([]);
        setLoading(false);
      },
    );
    return () => unsub();
  }, []);

  const availability = useMemo(
    () => evaluatePublicDemoAvailability({ launchSettings, workerUrl, demoUsage }),
    [launchSettings, workerUrl, demoUsage],
  );

  const stats = useMemo(() => {
    const todayKey = getDhakaDateKey();
    const visitors = new Set<string>();
    const convertedVisitors = new Set<string>();
    let totalDurationSec = 0;
    let cappedCount = 0;
    let todayCalls = 0;

    for (const s of sessions) {
      if (s.visitorId) visitors.add(s.visitorId);
      if (s.convertedToSignup && s.visitorId) convertedVisitors.add(s.visitorId);
      totalDurationSec += Math.max(0, Number(s.durationSeconds || 0));
      if (s.endedByCap || s.status === 'capped') cappedCount += 1;
      if (s.dateKey === todayKey) todayCalls += 1;
    }

    const totalCalls = Math.max(sessions.length, Number(demoUsage?.totalCalls || 0));
    const uniqueVisitors = visitors.size;
    const conversions = convertedVisitors.size;
    const conversionRate =
      uniqueVisitors > 0 ? Number(((conversions / uniqueVisitors) * 100).toFixed(1)) : 0;
    const avgDurationSec = sessions.length > 0 ? Math.round(totalDurationSec / sessions.length) : 0;

    return {
      totalCalls,
      todayCalls: Math.max(
        todayCalls,
        demoUsage?.todayDateKey === todayKey ? Number(demoUsage.todayCalls || 0) : 0,
      ),
      uniqueVisitors,
      conversions,
      conversionRate,
      avgDurationSec,
      cappedCount,
    };
  }, [sessions, demoUsage]);

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '').replace(/\r?\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Session ID',
      'Date',
      'Visitor ID',
      'Status',
      'Duration Sec',
      'Minutes Used',
      'Ended By Cap',
      'Converted To Signup',
      'Origin',
      'Created At',
    ];
    const rows = sessions.map((s) =>
      [
        s.sessionId,
        s.dateKey,
        s.visitorId,
        s.status,
        s.durationSeconds,
        s.minutesUsed,
        s.endedByCap ? 'Yes' : 'No',
        s.convertedToSignup ? 'Yes' : 'No',
        s.origin,
        parseDateValue(s.createdAt)?.toISOString() || '',
      ]
        .map(esc)
        .join(','),
    );
    downloadCsvFile(
      `xona-demo-analytics-${new Date().toISOString().slice(0, 10)}.csv`,
      `\uFEFF${headers.join(',')}\n${rows.join('\n')}`,
    );
  };

  const budgetPct = Math.min(
    100,
    Math.round(
      (availability.budgetUsedMinutes / Math.max(1, availability.budgetTotalMinutes)) * 100,
    ),
  );
  const dailyPct = Math.min(
    100,
    Math.round((availability.dailyUsedMinutes / Math.max(1, availability.dailyCapMinutes)) * 100),
  );

  const demoStatusMeta = resolveDemoStatusMeta(availability.available);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            পাবলিক ডেমো: {demoStatusMeta.labelBn} ({availability.statusLabelBn}) · আলাদা Xona Demo টেন্যান্ট
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            পাবলিক লাইভ ডেমো অ্যানালিটিক্স
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('launch')}
              className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>ডেমো কন্ট্রোল (Launch)</span>
            </button>
          )}
          <button
            type="button"
            disabled={sessions.length === 0}
            onClick={handleExportCsv}
            className="xona-btn-secondary px-4 py-2 text-xs disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV রপ্তানি</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <PhoneCall className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>মোট ডেমো কল</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(stats.totalCalls)}টি
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            আজ: {formatBnNumber(stats.todayCalls)}টি · সীমায় শেষ: {formatBnNumber(stats.cappedCount)}টি
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>ব্যবহৃত ডেমো মিনিট</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(Number(availability.budgetUsedMinutes.toFixed(1)))} মিনিট
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            গড় কল: {formatCallDuration(stats.avgDurationSec)} · বাকি: {formatBnNumber(Number(availability.budgetRemainingMinutes.toFixed(1)))} মিনিট
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>ইউনিক ভিজিটর</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {formatBnNumber(stats.uniqueVisitors)}জন
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            দৈনিক সীমা: {formatBnNumber(launchSettings.demoMaxCallsPerVisitorPerDay)} কল/ভিজিটর
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <TrendingUp
              className={`h-3.5 w-3.5 ${
                stats.uniqueVisitors > 0 ? 'text-[#2FBF71]' : 'text-[#4C7169] dark:text-[#B9CFC9]'
              }`}
            />
            <span>সাইনআপ কনভার্সন</span>
          </p>
          <p
            className={`mt-1 font-serif-bn text-2xl font-bold xona-digits ${
              stats.uniqueVisitors > 0
                ? 'text-[#2FBF71]'
                : 'text-[#4C7169] dark:text-[#B9CFC9]'
            }`}
          >
            {stats.uniqueVisitors === 0
              ? '—'
              : `${formatBnNumber(stats.conversions)}জন (${formatBnNumber(stats.conversionRate)}%)`}
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
            {stats.uniqueVisitors === 0
              ? 'ডেমো সেশন শুরু হলে হার গণনা হবে'
              : 'ডেমো কল শেষে নতুন সাইনআপ'}
          </p>
        </div>
      </div>

      {/* Budget & Daily Cap Gauges */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="xona-glass p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
              মোট ডেমো মিনিট বাজেট ব্যবহার
            </span>
            <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
              {formatBnNumber(budgetPct)}% ({formatBnNumber(Number(availability.budgetUsedMinutes.toFixed(1)))} / {formatBnNumber(availability.budgetTotalMinutes)} মিনিট)
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 overflow-hidden">
            <div
              className={`h-full rounded-full ${budgetPct >= 90 ? 'bg-[#E4572E]' : 'bg-[#0E6B5C] dark:bg-[#2FBF71]'}`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <div className="xona-glass p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
              আজকের দৈনিক কোটা ব্যবহার
            </span>
            <span className="font-bold text-[#E9A426] xona-digits">
              {formatBnNumber(dailyPct)}% ({formatBnNumber(Number(availability.dailyUsedMinutes.toFixed(1)))} / {formatBnNumber(availability.dailyCapMinutes)} মিনিট)
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 overflow-hidden">
            <div
              className={`h-full rounded-full ${dailyPct >= 90 ? 'bg-[#E4572E]' : 'bg-[#E9A426]'}`}
              style={{ width: `${dailyPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Recent Demo Sessions Table */}
      <section className="xona-glass overflow-hidden">
        <div className="px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between">
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সাম্প্রতিক পাবলিক ডেমো সেশন
          </h2>
          <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            মোট {formatBnNumber(sessions.length)}টি সেশন
          </span>
        </div>

        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>ডেমো অ্যানালিটিক্স লোড হচ্ছে...</span>
          </div>
        ) : sessions.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2.5">
            <Sparkles className="h-8 w-8 mx-auto text-[#0E6B5C]/50 dark:text-[#E9A426]/60" />
            <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
              এখনো কোনো পাবলিক ডেমো সেশন রেকর্ড হয়নি
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
              {availability.available
                ? 'পাবলিক ডেমো বর্তমানে চালু আছে — ল্যান্ডিং পেজ থেকে প্রথম ভিজিটর কল করলে প্রতিটি লাইভ সেশন ও কনভার্সন এখানে দেখাবে।'
                : `পাবলিক ডেমো বর্তমানে বন্ধ (${availability.statusLabelBn})। লঞ্চ কন্ট্রোল থেকে ডেমো চালু করলে ল্যান্ডিং পেজের কল এখানে রেকর্ড হবে।`}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto xona-scroll-clean">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                  <th className="py-3 px-4 font-semibold">সময়</th>
                  <th className="py-3 px-4 font-semibold">ভিজিটর</th>
                  <th className="py-3 px-4 font-semibold">অবস্থা</th>
                  <th className="py-3 px-4 font-semibold">সময়কাল</th>
                  <th className="py-3 px-4 font-semibold">সাইনআপ</th>
                  <th className="py-3 px-4 font-semibold">অরিজিন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
                {sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-[#0E6B5C]/5 dark:hover:bg-[#FAF6F0]/4">
                    <td className="py-3 px-4 whitespace-nowrap text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {formatBanglaDateTime(s.createdAt)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#06231E] dark:text-[#FAF6F0]">
                      {s.visitorId.slice(0, 14)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          s.status === 'capped'
                            ? 'text-[#E9A426]'
                            : s.status === 'completed'
                              ? 'text-[#2FBF71]'
                              : 'text-[#4C7169] dark:text-[#B9CFC9]'
                        }`}
                      >
                        {STATUS_LABELS[s.status] || s.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap xona-digits text-[#06231E] dark:text-[#FAF6F0]">
                      {formatCallDuration(s.durationSeconds)} ({formatBnNumber(s.minutesUsed)} মিনিট)
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {s.convertedToSignup ? (
                        <span className="font-bold text-[#2FBF71]">কনভার্টেড ✓</span>
                      ) : (
                        <span className="text-[#4C7169] dark:text-[#B9CFC9]">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      {s.origin || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
