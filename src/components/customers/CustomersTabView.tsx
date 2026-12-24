import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Ban,
  BookUser,
  Download,
  Lock,
  Merge,
  PhoneCall,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  exportCustomersToCsvWithAudit,
  findDuplicateCustomerGroups,
  formatBdtCompact,
  mergeDuplicateCustomers,
  syncRecentCallsToCustomers,
} from '../../lib/customerCrmUtils';
import {
  formatBanglaDateTimeWithSeparator,
  formatShortBanglaDate,
  parseDateValue,
} from '../../lib/callHistoryUtils';
import { normalizeDigitsToEnglish } from '../../lib/campaignUtils';
import {
  toBanglaNumber,
  type CustomerRecord,
  type TenantRecord,
} from '../../types/xona';
import { CustomerCrmImportModal } from './CustomerCrmImportModal';
import { CustomerDetailDrawer } from './CustomerDetailDrawer';

type CrmFilterId =
  | 'all'
  | 'repeat'
  | 'confirmed'
  | 'cancelled'
  | 'no-answer'
  | 'do-not-call';

type CrmSortField = 'lastCallAt' | 'totalValueBdt';

const PAGE_SIZE = 25;

const FILTER_OPTIONS: { id: CrmFilterId; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'repeat', label: 'রিপিট ক্রেতা' },
  { id: 'confirmed', label: 'অর্ডার কনফার্ম' },
  { id: 'cancelled', label: 'বাতিল' },
  { id: 'no-answer', label: 'উত্তর নেই' },
  { id: 'do-not-call', label: 'কল করবেন না' },
];

interface CustomersTabViewProps {
  tenantId: string;
  tenant: TenantRecord;
  actorUid: string;
  actorName: string;
  actorRole: 'owner' | 'staff';
  canExportCrm: boolean;
  onDialCustomer: (phone: string, name: string, mode: 'ai' | 'staff') => void;
}

export const CustomersTabView: React.FC<CustomersTabViewProps> = ({
  tenantId,
  tenant,
  actorUid,
  actorName,
  actorRole,
  canExportCrm,
  onDialCustomer,
}) => {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [filter, setFilter] = useState<CrmFilterId>('all');
  const [sortBy, setSortBy] = useState<CrmSortField>('lastCallAt');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [knownPhoneSet, setKnownPhoneSet] = useState<Set<string>>(new Set());

  const [syncingCalls, setSyncingCalls] = useState(false);
  const [mergingDuplicates, setMergingDuplicates] = useState(false);
  const [scannedDuplicates, setScannedDuplicates] = useState<CustomerRecord[]>([]);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const didInitialSyncRef = useRef(false);

  // Lightweight tenant-wide duplicate scan (beyond page 1)
  const refreshDuplicateScan = useCallback(async () => {
    if (!tenantId) return;
    try {
      const snap = await getDocs(
        query(collection(db, 'tenants', tenantId, 'customers'), limit(300)),
      );
      setScannedDuplicates(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CustomerRecord, 'id'>),
        })),
      );
    } catch {
      // fallback to currently loaded customers
    }
  }, [tenantId]);

  // Build Firestore paged query constraints (avoids composite index pitfalls cleanly)
  const buildFirstPageConstraints = useCallback((): QueryConstraint[] => {
    const constraints: QueryConstraint[] = [];
    if (filter === 'do-not-call') {
      constraints.push(where('doNotCall', '==', true));
    } else if (sortBy === 'totalValueBdt') {
      constraints.push(orderBy('totalValueBdt', 'desc'));
    } else {
      constraints.push(orderBy('lastCallAt', 'desc'));
    }
    constraints.push(limit(PAGE_SIZE + 1));
    return constraints;
  }, [filter, sortBy]);

  // Real-time first page subscription (<1s initial paint)
  useEffect(() => {
    if (!tenantId) return;
    setLoading(true);
    lastDocRef.current = null;

    const q = query(
      collection(db, 'tenants', tenantId, 'customers'),
      ...buildFirstPageConstraints(),
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs;
        const pageSlice = docs.slice(0, PAGE_SIZE);
        const mapped = pageSlice.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CustomerRecord, 'id'>),
        }));
        lastDocRef.current = pageSlice[pageSlice.length - 1] ?? null;
        setHasMore(docs.length > PAGE_SIZE);
        setCustomers(mapped);
        setLoading(false);
      },
      (err) => {
        console.warn('Customers snapshot fallback:', err);
        // Fallback unordered query if composite index is absent
        getDocs(query(collection(db, 'tenants', tenantId, 'customers'), limit(PAGE_SIZE)))
          .then((fallbackSnap) => {
            setCustomers(
              fallbackSnap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<CustomerRecord, 'id'>),
              })),
            );
            setHasMore(false);
            setLoading(false);
          })
          .catch(() => setLoading(false));
      },
    );

    return () => unsub();
  }, [tenantId, buildFirstPageConstraints]);

  // One-time background sync of recent calls -> customer cards on first visit + duplicate scan
  useEffect(() => {
    if (!tenantId || didInitialSyncRef.current) return;
    didInitialSyncRef.current = true;
    void syncRecentCallsToCustomers(db, tenantId, 35).finally(() => {
      void refreshDuplicateScan();
    });
  }, [tenantId, refreshDuplicateScan]);

  const handleLoadMore = async () => {
    if (!lastDocRef.current || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const constraints: QueryConstraint[] = [];
      if (filter === 'do-not-call') {
        constraints.push(where('doNotCall', '==', true));
      } else {
        constraints.push(
          orderBy(sortBy === 'totalValueBdt' ? 'totalValueBdt' : 'lastCallAt', 'desc'),
        );
      }
      constraints.push(startAfter(lastDocRef.current));
      constraints.push(limit(PAGE_SIZE + 1));

      const snap = await getDocs(query(collection(db, 'tenants', tenantId, 'customers'), ...constraints));
      const pageSlice = snap.docs.slice(0, PAGE_SIZE);
      const moreMapped = pageSlice.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CustomerRecord, 'id'>),
      }));
      lastDocRef.current = pageSlice[pageSlice.length - 1] ?? lastDocRef.current;
      setHasMore(snap.docs.length > PAGE_SIZE);
      setCustomers((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const item of moreMapped) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
    } catch (err) {
      console.warn('Load more customers error:', err);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpenImport = async () => {
    // Load full set of normalized phones for honest duplicate detection even beyond page 1
    const set = new Set(customers.map((c) => c.normalizedPhone));
    try {
      const snap = await getDocs(
        query(collection(db, 'tenants', tenantId, 'customers'), limit(500)),
      );
      for (const d of snap.docs) {
        const norm = d.data()?.normalizedPhone;
        if (typeof norm === 'string' && norm) set.add(norm);
      }
    } catch {
      // keep currently loaded set
    }
    setKnownPhoneSet(set);
    setImportOpen(true);
  };

  const handleManualSync = async () => {
    if (syncingCalls) return;
    setSyncingCalls(true);
    setBannerNotice(null);
    try {
      const count = await syncRecentCallsToCustomers(db, tenantId, 50);
      await refreshDuplicateScan();
      setBannerNotice(
        count > 0
          ? `${toBanglaNumber(count)}টি সাম্প্রতিক কল থেকে কাস্টমার কার্ড হালনাগাদ হয়েছে।`
          : 'সব সাম্প্রতিক কল ইতিমধ্যেই কাস্টমার বইয়ে যুক্ত আছে।',
      );
    } finally {
      setSyncingCalls(false);
    }
  };

  const duplicateGroups = useMemo(() => {
    // Combine live-subscribed page with tenant-wide scan so duplicates on page 2+ are caught
    const byId = new Map<string, CustomerRecord>();
    for (const c of scannedDuplicates) byId.set(c.id, c);
    for (const c of customers) byId.set(c.id, c);
    return findDuplicateCustomerGroups(Array.from(byId.values()));
  }, [customers, scannedDuplicates]);

  const totalExtraDuplicateCards = useMemo(
    () => duplicateGroups.reduce((acc, g) => acc + Math.max(0, g.docs.length - 1), 0),
    [duplicateGroups],
  );

  const handleMergeDuplicates = async () => {
    if (mergingDuplicates || duplicateGroups.length === 0) return;
    setMergingDuplicates(true);
    setBannerNotice(null);
    try {
      const groupCount = duplicateGroups.length;
      const extraCards = totalExtraDuplicateCards;
      for (const group of duplicateGroups) {
        await mergeDuplicateCustomers(db, tenantId, group.normalizedPhone, group.docs);
      }
      await refreshDuplicateScan();
      setBannerNotice(
        `${toBanglaNumber(groupCount)}টি নাম্বারের অতিরিক্ত ${toBanglaNumber(extraCards)}টি ডুপ্লিকেট কার্ড একত্রিত করা হয়েছে।`,
      );
    } catch (err) {
      console.error('Merge duplicates failed:', err);
      setBannerNotice('ডুপ্লিকেট মার্জ করতে সমস্যা হয়েছে। পুনরায় চেষ্টা করুন।');
    } finally {
      setMergingDuplicates(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = normalizeDigitsToEnglish(searchQuery.trim().toLowerCase());

    const list = customers.filter((c) => {
      if (filter === 'repeat' && (c.totalCalls || 0) < 2 && (c.confirmedOrders || 0) < 2) {
        return false;
      }
      if (filter === 'confirmed' && (c.confirmedOrders || 0) === 0) {
        return false;
      }
      if (filter === 'cancelled' && (c.cancelledOrders || 0) === 0) {
        return false;
      }
      if (
        filter === 'no-answer' &&
        c.lastCallStatus !== 'no-answer' &&
        (c.noAnswerCalls || 0) === 0
      ) {
        return false;
      }
      if (filter === 'do-not-call' && !c.doNotCall) {
        return false;
      }

      if (q) {
        const hayName = (c.name || '').toLowerCase();
        const hayPhone = (c.normalizedPhone || c.phone || '').toLowerCase();
        const hayTags = (c.tags || []).join(' ').toLowerCase();
        if (!hayName.includes(q) && !hayPhone.includes(q) && !hayTags.includes(q)) {
          return false;
        }
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'totalValueBdt') {
        return (b.totalValueBdt || 0) - (a.totalValueBdt || 0);
      }
      const aMs = parseDateValue(a.lastCallAt)?.getTime() ?? parseDateValue(a.updatedAt)?.getTime() ?? 0;
      const bMs = parseDateValue(b.lastCallAt)?.getTime() ?? parseDateValue(b.updatedAt)?.getTime() ?? 0;
      return bMs - aMs;
    });
  }, [customers, filter, searchQuery, sortBy]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  const handleExportCsv = async () => {
    if (!canExportCrm || exportingCsv || filteredCustomers.length === 0) return;
    setExportingCsv(true);
    setBannerNotice(null);
    try {
      const filterLabel = FILTER_OPTIONS.find((f) => f.id === filter)?.label || 'সব';
      const summary = searchQuery.trim()
        ? `${filterLabel} · খুঁজুন: ${searchQuery.trim()}`
        : filterLabel;
      await exportCustomersToCsvWithAudit(db, {
        tenantId,
        customers: filteredCustomers,
        actorUid,
        actorName,
        actorRole,
        businessName: tenant.businessName,
        filterSummary: summary,
      });
      setBannerNotice(
        `${toBanglaNumber(filteredCustomers.length)} জন কাস্টমারের CSV ডাউনলোড হয়েছে (লগ সংরক্ষিত)।`,
      );
    } catch (err) {
      console.error('CRM CSV export failed:', err);
      setBannerNotice('CSV এক্সপোর্ট করা যায়নি। আপনার অনুমতি যাচাই করুন।');
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Caller Book Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <BookUser className="w-6 h-6 text-[#0E6B5C] dark:text-[#E9A426]" />
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              কাস্টমার কল বই
            </h1>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-[#355952] dark:text-[#A3C2BB]">
            প্রতিটি কল থেকে তৈরি কাস্টমার কার্ড · যেকোনো কার্ডে ট্যাপ করে কল ইতিহাস, নোট ও দ্রুত অ্যাকশন দেখুন
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncingCalls}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] text-xs font-bold hover:border-[#0E6B5C] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingCalls ? 'animate-spin' : ''}`} />
            <span>কল সিঙ্ক</span>
          </button>

          <button
            type="button"
            onClick={handleOpenImport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0E6B5C] hover:bg-[#0B564A] text-[#FAF6F0] text-xs font-bold transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>যোগ / CSV ইম্পোর্ট</span>
          </button>

          {canExportCrm ? (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv || filteredCustomers.length === 0}
              aria-disabled={exportingCsv || filteredCustomers.length === 0}
              title={
                filteredCustomers.length === 0
                  ? 'কোনো কাস্টমার না থাকায় CSV এক্সপোর্ট বন্ধ আছে'
                  : 'ফিল্টার করা কাস্টমার CSV ডাউনলোড করুন'
              }
              className={
                exportingCsv || filteredCustomers.length === 0
                  ? 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.05] dark:bg-[#FAF6F0]/[0.04] text-xs font-bold text-[#6B857F] dark:text-[#7E9B94] opacity-65 cursor-not-allowed select-none'
                  : 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#0E6B5C]/40 bg-[#FFFFFF] dark:bg-[#0B2823] text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0] hover:bg-[#0E6B5C]/10 transition-colors cursor-pointer'
              }
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingCsv ? 'তৈরি হচ্ছে...' : 'CSV এক্সপোর্ট'}</span>
            </button>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#D8CBBB]/70 dark:border-[#17463E] text-[11px] font-semibold text-[#7D928C]"
              title="শুধু ওনার বা অনুমতিপ্রাপ্ত স্টাফ কাস্টমার CSV এক্সপোর্ট করতে পারবেন"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>এক্সপোর্ট অনুমতি নেই</span>
            </span>
          )}
        </div>
      </div>

      {/* Notices & Duplicate Merge Banner */}
      {bannerNotice && (
        <div className="rounded-2xl border border-[#0E6B5C]/35 bg-[#0E6B5C]/10 px-4 py-2.5 text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0]">
          {bannerNotice}
        </div>
      )}

      {duplicateGroups.length > 0 && (
        <div className="rounded-2xl border border-[#E9A426]/50 bg-[#E9A426]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold text-[#9A650B] dark:text-[#FFE09A] xona-digits">
            একই নাম্বারে {toBanglaNumber(duplicateGroups.length)}টি গ্রুপে মোট{' '}
            {toBanglaNumber(totalExtraDuplicateCards)}টি অতিরিক্ত ডুপ্লিকেট কার্ড পাওয়া গেছে।
          </div>
          <button
            type="button"
            onClick={handleMergeDuplicates}
            disabled={mergingDuplicates}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#E9A426] hover:bg-[#D99117] text-[#06231E] text-xs font-extrabold transition-colors"
          >
            <Merge className="w-3.5 h-3.5" />
            {mergingDuplicates ? 'মার্জ হচ্ছে...' : 'সব ডুপ্লিকেট মার্জ করুন'}
          </button>
        </div>
      )}

      {/* Search + Sort + Filter Controls */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#7D928C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="নাম, মোবাইল নাম্বার বা ট্যাগ লিখে খুঁজুন..."
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] text-sm placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setSortBy((prev) => (prev === 'lastCallAt' ? 'totalValueBdt' : 'lastCallAt'))
            }
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] text-xs font-bold hover:border-[#0E6B5C] shrink-0 transition-colors"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>
              সাজানো: {sortBy === 'lastCallAt' ? 'শেষ কল অনুযায়ী' : 'অর্ডার মূল্য (৳)'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#06231E] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                    : 'bg-[#F2ECE1] dark:bg-[#0B2823] text-[#355952] dark:text-[#B9CFC9] hover:bg-[#E7DFD1] dark:hover:bg-[#17463E]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Caller Book Directory Cards */}
      {loading ? (
        <div className="rounded-3xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-8 text-center text-sm text-[#355952] dark:text-[#A3C2BB]">
          কাস্টমার কল বই লোড হচ্ছে...
        </div>
      ) : filteredCustomers.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF]/70 dark:bg-[#0B2823]/70 p-8 text-center space-y-2">
          <BookUser className="w-8 h-8 mx-auto text-[#7D928C]" />
          <p className="text-sm font-bold">
            {customers.length === 0
              ? 'এখনো কোনো কাস্টমার কার্ড তৈরি হয়নি'
              : 'এই ফিল্টারে কোনো কাস্টমার পাওয়া যায়নি'}
          </p>
          <p className="text-xs text-[#355952] dark:text-[#96B9B2] max-w-md mx-auto">
            {customers.length === 0
              ? 'যেকোনো ইনবাউন্ড, টেস্ট কল বা ক্যাম্পেইন কল হলেই নাম্বার অনুযায়ী এখানে কাস্টমার কার্ড তৈরি হবে — অথবা CSV থেকে তালিকা ইম্পোর্ট করুন।'
              : 'সার্চ বা ফিল্টার পরিবর্তন করে আবার দেখুন।'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredCustomers.map((c) => {
            const firstDt = parseDateValue(c.firstCallAt);
            const lastDt = parseDateValue(c.lastCallAt);
            const initials = (c.name || c.operator || 'ক')
              .trim()
              .slice(0, 2)
              .toUpperCase();

            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedCustomerId(c.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedCustomerId(c.id);
                  }
                }}
                className={`w-full text-left rounded-2xl border p-4 transition-all hover:shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer ${
                  c.doNotCall
                    ? 'border-[#E4572E]/40 bg-[#FFF7F5] dark:bg-[#231210]'
                    : 'border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] hover:border-[#0E6B5C]'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center text-sm font-extrabold shrink-0 ${
                      c.doNotCall
                        ? 'bg-[#E4572E]/15 text-[#B53714] dark:text-[#FF9E82]'
                        : 'bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#7CEAD0]'
                    }`}
                  >
                    {c.doNotCall ? <Ban className="w-5 h-5" /> : initials}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-extrabold text-sm sm:text-base truncate">
                        {c.name || 'নাম অজানা'}
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                        {c.normalizedPhone}
                      </span>
                      {c.doNotCall && (
                        <span className="text-[11px] font-bold text-[#B53714] dark:text-[#FF9E82]">
                          · কল করবেন না
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#355952] dark:text-[#A3C2BB] xona-digits">
                      <span>{c.operator}</span>
                      <span>·</span>
                      <span>প্রথম: {formatShortBanglaDate(firstDt)}</span>
                      <span>·</span>
                      <span>
                        শেষ: {lastDt ? formatBanglaDateTimeWithSeparator(lastDt) : '—'}
                      </span>
                    </div>

                    {(c.tags || []).length > 0 && (
                      <div className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#7CEAD0] truncate">
                        {(c.tags || []).map((t) => `#${t}`).join('  ')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Ledger Metrics + One-Click Human Call */}
                <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 border-t sm:border-t-0 pt-2.5 sm:pt-0 border-[#D8CBBB]/60 dark:border-[#17463E]/60">
                  <div className="flex items-center gap-3 text-xs xona-digits">
                    <span className="inline-flex items-center gap-1 font-bold">
                      <PhoneCall className="w-3.5 h-3.5 text-[#0E6B5C] dark:text-[#7CEAD0]" />
                      {toBanglaNumber(c.totalCalls || 0)} কল
                    </span>
                    <span className="text-[#1D884F] dark:text-[#6EE7A8] font-bold">
                      {toBanglaNumber(c.confirmedOrders || 0)} কনফার্ম
                    </span>
                    {(c.cancelledOrders || 0) > 0 && (
                      <span className="text-[#B53714] dark:text-[#FF9E82] font-bold">
                        {toBanglaNumber(c.cancelledOrders)} বাতিল
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-sm font-extrabold xona-digits text-[#06231E] dark:text-[#E9A426]">
                      {(c.totalValueBdt || 0) > 0 ? formatBdtCompact(c.totalValueBdt) : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDialCustomer(c.normalizedPhone, c.name || '', 'staff');
                      }}
                      title="সরাসরি মানুষের কল করুন"
                      aria-label={`${c.name || c.normalizedPhone} কে সরাসরি কল করুন`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0E6B5C] hover:bg-[#0B564A] dark:bg-[#E9A426] dark:text-[#06231E] text-[#FAF6F0] text-xs font-bold transition-colors cursor-pointer"
                    >
                      <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                      <span>কল</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}

          {hasMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="px-5 py-2.5 rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] text-xs font-bold hover:border-[#0E6B5C] disabled:opacity-50 transition-colors"
              >
                {loadingMore ? 'লোড হচ্ছে...' : 'আরও কাস্টমার দেখুন'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Import / Manual Add Modal */}
      <CustomerCrmImportModal
        isOpen={importOpen}
        tenantId={tenantId}
        existingPhones={knownPhoneSet}
        onClose={() => setImportOpen(false)}
        onImported={(count) => {
          setBannerNotice(`${toBanglaNumber(count)} জন কাস্টমার সফলভাবে কল বইয়ে যোগ হয়েছে।`);
          void refreshDuplicateScan();
        }}
      />

      {/* Detail Slide-over Drawer */}
      <CustomerDetailDrawer
        customer={selectedCustomer}
        tenantId={tenantId}
        actorUid={actorUid}
        actorName={actorName}
        isOwner={actorRole === 'owner'}
        anonymiseCallsOnDelete={Boolean(tenant.crmSettings?.anonymiseCallsOnCustomerDelete)}
        onClose={() => setSelectedCustomerId(null)}
        onDialAction={(phone, name, mode) => {
          setSelectedCustomerId(null);
          onDialCustomer(phone, name, mode);
        }}
        onDeleted={(deletedId, msg) => {
          setSelectedCustomerId((prev) => (prev === deletedId ? null : prev));
          setBannerNotice(msg);
          void refreshDuplicateScan();
        }}
      />
    </div>
  );
};
