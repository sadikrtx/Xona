import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Download,
  FileSearch,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { downloadCsvFile } from '../../lib/adminOpsUtils';
import { formatBnNumber, getAuditActionMeta } from '../../lib/billingUtils';
import { parseDateValue } from '../../lib/callHistoryUtils';
import { adminDb as db } from '../../lib/firebase';
import {
  formatBanglaDateTime,
  type AdminAuditCategory,
  type AdminAuditLogRecord,
  type BillingAuditRecord,
} from '../../types/xona';

interface UnifiedAuditRow {
  id: string;
  source: 'admin' | 'billing';
  category: AdminAuditCategory;
  actionLabel: string;
  targetLabel: string;
  targetId: string;
  details: string;
  actorEmail: string;
  createdAtMs: number;
  createdAtFormatted: string;
}

const CATEGORY_OPTIONS: { id: 'all' | AdminAuditCategory; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'impersonation', label: 'প্রিভিউ/ইমপার্সোনেশন' },
  { id: 'tenant', label: 'কাস্টমার/টেন্যান্ট' },
  { id: 'billing', label: 'বিলিং ও মিনিট' },
  { id: 'demo', label: 'পাবলিক ডেমো' },
  { id: 'launch', label: 'লঞ্চ কন্ট্রোল' },
  { id: 'plans', label: 'প্যাকেজ' },
  { id: 'incident', label: 'সিস্টেম ইনসিডেন্ট' },
  { id: 'ticket', label: 'সাপোর্ট টিকিট' },
  { id: 'security', label: 'নিরাপত্তা' },
  { id: 'settings', label: 'সেটিংস' },
];

const CATEGORY_LABELS: Record<AdminAuditCategory, string> = {
  tenant: 'টেন্যান্ট',
  impersonation: 'ইমপার্সোনেশন',
  billing: 'বিলিং',
  plans: 'প্যাকেজ',
  launch: 'লঞ্চ',
  demo: 'পাবলিক ডেমো',
  security: 'নিরাপত্তা',
  incident: 'ইনসিডেন্ট',
  ticket: 'টিকিট',
  settings: 'সেটিংস',
};

type AuditDateRange = 'all' | 'today' | '7d' | '30d';

const DATE_RANGE_OPTIONS: { id: AuditDateRange; label: string }[] = [
  { id: 'all', label: 'সব সময়' },
  { id: 'today', label: 'আজ' },
  { id: '7d', label: 'গত ৭ দিন' },
  { id: '30d', label: 'গত ৩০ দিন' },
];

function getDhakaTodayStartMs(): number {
  try {
    const todayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const parsed = new Date(`${todayKey}T00:00:00+06:00`).getTime();
    if (Number.isFinite(parsed)) return parsed;
  } catch {
    // fallback below
  }
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.getTime();
}

export function AdminAuditLogView() {
  const [adminLogs, setAdminLogs] = useState<AdminAuditLogRecord[]>([]);
  const [billingLogs, setBillingLogs] = useState<BillingAuditRecord[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(true);
  const [loadingBilling, setLoadingBilling] = useState(true);
  const [category, setCategory] = useState<'all' | AdminAuditCategory>('all');
  const [dateRange, setDateRange] = useState<AuditDateRange>('all');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const q = query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(150));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setAdminLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AdminAuditLogRecord, 'id'>),
          })),
        );
        setLoadingAdmin(false);
      },
      () => {
        setAdminLogs([]);
        setLoadingAdmin(false);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const q = query(collection(db, 'billingAudit'), orderBy('createdAt', 'desc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setBillingLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillingAuditRecord, 'id'>),
          })),
        );
        setLoadingBilling(false);
      },
      () => {
        setBillingLogs([]);
        setLoadingBilling(false);
      },
    );
    return () => unsub();
  }, []);

  const unifiedRows = useMemo<UnifiedAuditRow[]>(() => {
    const fromAdmin: UnifiedAuditRow[] = adminLogs.map((item) => ({
      id: `adm_${item.id}`,
      source: 'admin',
      category: item.category,
      actionLabel: item.action,
      targetLabel: item.targetLabel || item.targetId,
      targetId: item.targetId,
      details: item.details,
      actorEmail: item.actorEmail,
      createdAtMs: parseDateValue(item.createdAt)?.getTime() ?? 0,
      createdAtFormatted: formatBanglaDateTime(item.createdAt),
    }));

    const fromBilling: UnifiedAuditRow[] = billingLogs.map((item) => {
      const meta = getAuditActionMeta(item.actionType);
      return {
        id: `bil_${item.id}`,
        source: 'billing',
        category: 'billing',
        actionLabel: meta.label,
        targetLabel: item.tenantName || item.tenantId,
        targetId: item.orderId || item.tenantId,
        details: `${item.deltaMinutes >= 0 ? '+' : ''}${formatBnNumber(item.deltaMinutes)} মিনিট (${formatBnNumber(item.balanceBefore)} → ${formatBnNumber(item.balanceAfter)}) · ${item.reason}`,
        actorEmail: item.actorEmail,
        createdAtMs: parseDateValue(item.createdAt)?.getTime() ?? 0,
        createdAtFormatted: formatBanglaDateTime(item.createdAt),
      };
    });

    return [...fromAdmin, ...fromBilling].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [adminLogs, billingLogs]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const minTimeMs =
      dateRange === 'today'
        ? getDhakaTodayStartMs()
        : dateRange === '7d'
          ? Date.now() - 7 * 86_400_000
          : dateRange === '30d'
            ? Date.now() - 30 * 86_400_000
            : 0;

    return unifiedRows.filter((row) => {
      if (category !== 'all' && row.category !== category) return false;
      if (minTimeMs > 0 && row.createdAtMs > 0 && row.createdAtMs < minTimeMs) return false;
      if (minTimeMs > 0 && row.createdAtMs === 0) return false;
      if (!q) return true;
      return (
        row.actionLabel.toLowerCase().includes(q) ||
        row.targetLabel.toLowerCase().includes(q) ||
        row.targetId.toLowerCase().includes(q) ||
        row.details.toLowerCase().includes(q) ||
        row.actorEmail.toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, category, dateRange, searchTerm]);

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '').replace(/\r?\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = ['Time', 'Category', 'Action', 'Target', 'Target ID', 'Actor', 'Details'];
    const rows = filtered.map((r) =>
      [
        r.createdAtMs ? new Date(r.createdAtMs).toISOString() : '',
        r.category,
        r.actionLabel,
        r.targetLabel,
        r.targetId,
        r.actorEmail,
        r.details,
      ]
        .map(esc)
        .join(','),
    );
    downloadCsvFile(
      `xona-admin-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      `\uFEFF${headers.join(',')}\n${rows.join('\n')}`,
    );
  };

  const loading = loadingAdmin || loadingBilling;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
            মোট অডিট রেকর্ড: {formatBnNumber(unifiedRows.length)}টি (অপরিবর্তনযোগ্য লগ)
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সুপার অ্যাডমিন অডিট লগ
          </h1>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            রিড-অনলি কাস্টমার প্রিভিউ, টেন্যান্ট স্থগিত/সক্রিয়, মিনিট সমন্বয়, ডেমো পরিবর্তন ও বিলিং অনুমোদনের সম্পূর্ণ রেকর্ড।
          </p>
        </div>

        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={handleExportCsv}
          className="xona-btn-secondary px-4 py-2.5 text-xs font-semibold shrink-0 disabled:opacity-50 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>অডিট CSV ডাউনলোড</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="xona-glass p-4 space-y-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
            strokeWidth={1.8}
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="অ্যাডমিন ইমেইল, টেন্যান্ট, অ্যাকশন বা বিবরণ খুঁজুন..."
            className="xona-input pl-10 py-2.5 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCategory(opt.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  category === opt.id
                    ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                    : 'border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DATE_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDateRange(opt.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer xona-digits ${
                  dateRange === opt.id
                    ? 'bg-[#E9A426] text-[#06231E]'
                    : 'border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#E9A426]/60'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Unified Immutable Audit Table */}
      <div className="xona-glass overflow-hidden">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>অডিট লগ লোড হচ্ছে...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-2">
            <FileSearch className="h-8 w-8 mx-auto text-[#0E6B5C]/50 dark:text-[#E9A426]/60" />
            <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
              কোনো অডিট রেকর্ড পাওয়া যায়নি
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              সুপার অ্যাডমিন থেকে কোনো প্রিভিউ, স্থগিত/সচল, মিনিট পরিবর্তন বা ডেমো অ্যাকশন নিলে এখানে স্বয়ংক্রিয়ভাবে রেকর্ড হবে।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto xona-scroll-clean">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                  <th className="py-3 px-4 font-semibold">সময়</th>
                  <th className="py-3 px-4 font-semibold">বিভাগ</th>
                  <th className="py-3 px-4 font-semibold">লক্ষ্য ও বিবরণ</th>
                  <th className="py-3 px-4 font-semibold">অ্যাডমিন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
                {filtered.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-[#0E6B5C]/5 dark:hover:bg-[#FAF6F0]/4 transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 shrink-0" />
                        {row.createdAtFormatted}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                        {CATEGORY_LABELS[row.category] || row.category}
                      </span>
                      <p className="text-[11px] font-mono text-[#4C7169] dark:text-[#B9CFC9]">
                        {row.actionLabel}
                      </p>
                    </td>
                    <td className="py-3 px-4 min-w-[260px]">
                      <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                        {row.targetLabel}
                      </p>
                      <p className="mt-0.5 text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                        {row.details}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-[#355952] dark:text-[#B9CFC9]">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#2FBF71] shrink-0" />
                        {row.actorEmail}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
