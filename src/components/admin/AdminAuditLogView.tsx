import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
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
  rawAction: string;
  actionLabel: string;
  targetLabel: string;
  targetId: string;
  details: string;
  beforeText?: string | null;
  afterText?: string | null;
  actorEmail: string;
  createdAtMs: number;
  createdAtFormatted: string;
}

const ACTION_LABELS_BN: Record<string, string> = {
  impersonation_start: 'ব্যবসা প্রিভিউ শুরু',
  impersonation_end: 'ব্যবসা প্রিভিউ শেষ',
  tenant_suspend: 'ব্যবসা স্থগিত',
  tenant_unsuspend: 'ব্যবসা পুনরায় সচল',
  abuse_suspend_tenant: 'ঝুঁকি থেকে ব্যবসা স্থগিত',
  abuse_unsuspend_tenant: 'ঝুঁকি থেকে ব্যবসা সচল',
  ticket_create: 'নতুন টিকিট তৈরি',
  ticket_open: 'টিকিট খোলা হয়েছে',
  ticket_in_progress: 'টিকিট চলমান',
  ticket_resolved: 'টিকিট সমাধান সম্পন্ন',
  incident_create: 'নতুন ইনসিডেন্ট লগ',
  incident_investigating: 'ইনসিডেন্ট তদন্তে',
  incident_identified: 'কারণ শনাক্ত',
  incident_monitoring: 'ইনসিডেন্ট পর্যবেক্ষণে',
  incident_resolved: 'ইনসিডেন্ট সমাধান',
  plan_create: 'নতুন প্যাকেজ তৈরি',
  plan_update: 'প্যাকেজ হালনাগাদ',
  plan_delete: 'প্যাকেজ মুছে ফেলা',
  plan_sync: 'প্যাকেজ সিঙ্ক',
  plan_reorder: 'প্যাকেজ ক্রম পরিবর্তন',
  settings_update: 'সেটিংস সংরক্ষণ',
  launch_update: 'লঞ্চ কন্ট্রোল সংরক্ষণ',
  demo_toggle: 'ডেমো চালু/বন্ধ',
  payverify_update: 'PayVerify সেটিংস হালনাগাদ',
  backup_export: 'ব্যাকআপ ডাউনলোড',
  minute_adjust: 'মিনিট সমন্বয়',
  order_approve: 'অর্ডার অনুমোদন',
  order_reject: 'অর্ডার বাতিল',
};

function formatAuditActionBn(raw: string): string {
  if (ACTION_LABELS_BN[raw]) return ACTION_LABELS_BN[raw];
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const CATEGORY_OPTIONS: { id: 'all' | AdminAuditCategory; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'impersonation', label: 'প্রিভিউ' },
  { id: 'tenant', label: 'ব্যবসা' },
  { id: 'billing', label: 'বিলিং ও মিনিট' },
  { id: 'demo', label: 'ডেমো' },
  { id: 'launch', label: 'লঞ্চ কন্ট্রোল' },
  { id: 'plans', label: 'প্যাকেজ' },
  { id: 'incident', label: 'ইনসিডেন্ট' },
  { id: 'ticket', label: 'টিকিট' },
  { id: 'security', label: 'নিরাপত্তা' },
  { id: 'settings', label: 'সেটিংস' },
];

const CATEGORY_LABELS: Record<AdminAuditCategory, string> = {
  tenant: 'ব্যবসা',
  impersonation: 'প্রিভিউ',
  billing: 'বিলিং',
  plans: 'প্যাকেজ',
  launch: 'লঞ্চ',
  demo: 'ডেমো',
  security: 'নিরাপত্তা',
  incident: 'ইনসিডেন্ট',
  ticket: 'টিকিট',
  settings: 'সেটিংস',
};

type AuditDateRange = 'all' | 'today' | '7d' | '30d' | 'custom';

const DATE_RANGE_OPTIONS: { id: AuditDateRange; label: string }[] = [
  { id: 'all', label: 'সব সময়' },
  { id: 'today', label: 'আজ' },
  { id: '7d', label: 'গত ৭ দিন' },
  { id: '30d', label: 'গত ৩০ দিন' },
  { id: 'custom', label: 'কাস্টম তারিখ' },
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
  const [actorFilter, setActorFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<AuditDateRange>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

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
      rawAction: item.action,
      actionLabel: formatAuditActionBn(item.action),
      targetLabel: item.targetLabel || item.targetId,
      targetId: item.targetId,
      details: item.details,
      beforeText: null,
      afterText: null,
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
        rawAction: item.actionType,
        actionLabel: meta.label,
        targetLabel: item.tenantName || item.tenantId,
        targetId: item.orderId || item.tenantId,
        details: `${item.deltaMinutes >= 0 ? '+' : ''}${formatBnNumber(item.deltaMinutes)} মিনিট · ${item.reason}`,
        beforeText: `ব্যালেন্স: ${formatBnNumber(item.balanceBefore)} মিনিট`,
        afterText: `ব্যালেন্স: ${formatBnNumber(item.balanceAfter)} মিনিট`,
        actorEmail: item.actorEmail,
        createdAtMs: parseDateValue(item.createdAt)?.getTime() ?? 0,
        createdAtFormatted: formatBanglaDateTime(item.createdAt),
      };
    });

    return [...fromAdmin, ...fromBilling].sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [adminLogs, billingLogs]);

  const adminActors = useMemo(() => {
    const set = new Set<string>();
    for (const r of unifiedRows) {
      if (r.actorEmail) set.add(r.actorEmail);
    }
    return Array.from(set).sort();
  }, [unifiedRows]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    let minTimeMs =
      dateRange === 'today'
        ? getDhakaTodayStartMs()
        : dateRange === '7d'
          ? Date.now() - 7 * 86_400_000
          : dateRange === '30d'
            ? Date.now() - 30 * 86_400_000
            : 0;
    let maxTimeMs = 0;

    if (dateRange === 'custom') {
      if (dateFrom) {
        const parsed = new Date(`${dateFrom}T00:00:00+06:00`).getTime();
        if (Number.isFinite(parsed)) minTimeMs = parsed;
      }
      if (dateTo) {
        const parsed = new Date(`${dateTo}T23:59:59+06:00`).getTime();
        if (Number.isFinite(parsed)) maxTimeMs = parsed;
      }
    }

    return unifiedRows.filter((row) => {
      if (category !== 'all' && row.category !== category) return false;
      if (actorFilter !== 'all' && row.actorEmail !== actorFilter) return false;
      if (minTimeMs > 0 && (row.createdAtMs === 0 || row.createdAtMs < minTimeMs)) return false;
      if (maxTimeMs > 0 && (row.createdAtMs === 0 || row.createdAtMs > maxTimeMs)) return false;
      if (!q) return true;
      return (
        row.actionLabel.toLowerCase().includes(q) ||
        row.rawAction.toLowerCase().includes(q) ||
        row.targetLabel.toLowerCase().includes(q) ||
        row.targetId.toLowerCase().includes(q) ||
        row.details.toLowerCase().includes(q) ||
        row.actorEmail.toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, category, actorFilter, dateRange, dateFrom, dateTo, searchTerm]);

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '').replace(/\r?\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = ['Time', 'Category', 'Action', 'Target', 'Target ID', 'Actor', 'Before', 'After', 'Details'];
    const rows = filtered.map((r) =>
      [
        r.createdAtMs ? new Date(r.createdAtMs).toISOString() : '',
        r.category,
        r.actionLabel,
        r.targetLabel,
        r.targetId,
        r.actorEmail,
        r.beforeText || '',
        r.afterText || '',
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
            মোট রেকর্ড: {formatBnNumber(unifiedRows.length)}টি (অপরিবর্তনযোগ্য লগ)
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            অডিট লগ
          </h1>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সকল অ্যাডমিন অ্যাকশন ও মিনিট সমন্বয়ের অপরিবর্তনযোগ্য ইতিহাস।
          </p>
        </div>

        <button
          type="button"
          disabled={filtered.length === 0}
          onClick={handleExportCsv}
          className="xona-btn-secondary px-4 py-2.5 text-xs font-semibold shrink-0 disabled:opacity-50 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>CSV এক্সপোর্ট</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="xona-glass p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-6">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
              strokeWidth={1.8}
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="যেমন: ব্যবসা, অ্যাডমিন ইমেইল বা অ্যাকশন খুঁজুন..."
              className="xona-input pl-10 py-2 text-sm placeholder:italic"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="অ্যাডমিন অনুযায়ী ফিল্টার"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              className="xona-input py-2 text-xs"
            >
              <option value="all">সব অ্যাডমিন ({formatBnNumber(adminActors.length)})</option>
              {adminActors.map((email) => (
                <option key={email} value={email}>
                  {email}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="সময়সীমা ফিল্টার"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as AuditDateRange)}
              className="xona-input py-2 text-xs"
            >
              {DATE_RANGE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {dateRange === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#355952] dark:text-[#B9CFC9]">
              <span>তারিখ থেকে</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="xona-input py-1.5 text-xs w-auto"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[#355952] dark:text-[#B9CFC9]">
              <span>পর্যন্ত</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="xona-input py-1.5 text-xs w-auto"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {CATEGORY_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCategory(opt.id)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                category === opt.id
                  ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                  : 'border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Unified Immutable Audit Table with Expandable Details */}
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
              ফিল্টার পরিবর্তন করে দেখুন অথবা নতুন কোনো অ্যাডমিন অ্যাকশনের পর এখানে রেকর্ড দেখাবে।
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto xona-scroll-clean">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                  <th className="py-3 px-4 font-semibold w-8"></th>
                  <th className="py-3 px-4 font-semibold">সময়</th>
                  <th className="py-3 px-4 font-semibold">অ্যাকশন</th>
                  <th className="py-3 px-4 font-semibold">লক্ষ্য</th>
                  <th className="py-3 px-4 font-semibold">অ্যাডমিন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
                {filtered.map((row) => {
                  const isOpen = expandedId === row.id;
                  return (
                    <Fragment key={row.id}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : row.id)}
                        className="hover:bg-[#0E6B5C]/5 dark:hover:bg-[#FAF6F0]/4 transition-colors cursor-pointer"
                      >
                        <td className="py-3 pl-4 pr-1 text-[#4C7169] dark:text-[#B9CFC9]">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 shrink-0" />
                            {row.createdAtFormatted}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                            {row.actionLabel}
                          </span>
                          <p className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                            {CATEGORY_LABELS[row.category] || row.category}
                          </p>
                        </td>
                        <td className="py-3 px-4 min-w-[200px]">
                          <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                            {row.targetLabel}
                          </p>
                          <p className="mt-0.5 text-[#4C7169] dark:text-[#B9CFC9] line-clamp-1">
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
                      {isOpen && (
                        <tr key={`${row.id}_detail`} className="bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45">
                          <td colSpan={5} className="px-6 py-4 space-y-2.5 text-xs">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                              <span>
                                আইডি: <span className="font-mono text-[#06231E] dark:text-[#FAF6F0]">{row.targetId || '—'}</span>
                              </span>
                              <span>
                                অ্যাকশন কোড: <span className="font-mono text-[#06231E] dark:text-[#FAF6F0]">{row.rawAction}</span>
                              </span>
                              <span>
                                উৎস: {row.source === 'billing' ? 'বিলিং ও মিনিট লগ' : 'অ্যাডমিন লগ'}
                              </span>
                            </div>
                            {(row.beforeText || row.afterText) && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/70 dark:bg-[#0A2E27]/60 px-3 py-2">
                                  <p className="text-[10px] font-bold text-[#4C7169] dark:text-[#B9CFC9]">আগে</p>
                                  <p className="mt-0.5 font-semibold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                                    {row.beforeText || '—'}
                                  </p>
                                </div>
                                <div className="rounded-xl border border-[#2FBF71]/30 bg-[#2FBF71]/[0.07] px-3 py-2">
                                  <p className="text-[10px] font-bold text-[#177442] dark:text-[#7CE8AB]">পরে</p>
                                  <p className="mt-0.5 font-semibold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                                    {row.afterText || '—'}
                                  </p>
                                </div>
                              </div>
                            )}
                            <p className="text-[#274640] dark:text-[#FAF6F0]/90 leading-relaxed whitespace-pre-wrap">
                              {row.details}
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
