import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  Building2,
  CreditCard,
  Layers,
  LayoutDashboard,
  LogOut,
  PhoneCall,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { AdminBillingOrdersView } from '../components/admin/AdminBillingOrdersView';
import { AdminCallsView } from '../components/admin/AdminCallsView';
import { AdminPlansView } from '../components/admin/AdminPlansView';
import { BrandWordmark } from '../components/BrandWordmark';
import { CountUpNumber } from '../components/CountUpNumber';
import { AdminSettingsScene } from '../components/PanelEmptyScenes';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  formatBanglaDate,
  formatTodayBanglaWithWeekday,
  getPlanLabel,
  getStatusLabel,
  toBanglaNumber,
  type AdminTabId,
  type TenantRecord,
} from '../types/xona';

const ADMIN_TABS: {
  id: AdminTabId;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
}[] = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', mobileLabel: 'ড্যাশবোর্ড', icon: LayoutDashboard },
  { id: 'customers', label: 'কাস্টমার', mobileLabel: 'কাস্টমার', icon: Users },
  { id: 'calls', label: 'কল', mobileLabel: 'কল', icon: PhoneCall },
  { id: 'billing', label: 'মিনিট ও বিলিং', mobileLabel: 'বিলিং', icon: CreditCard },
  { id: 'plans', label: 'প্ল্যান', mobileLabel: 'প্ল্যান', icon: Layers },
  { id: 'settings', label: 'সেটিংস', mobileLabel: 'সেটিংস', icon: Settings },
];

export function AdminPanel() {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { authReady, user, isSuperAdmin, logOut } = useAuth();
  const { siteName } = useSiteSettings();

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [loadingTenants, setLoadingTenants] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  const activeTab: AdminTabId = ADMIN_TABS.some((t) => t.id === tab)
    ? (tab as AdminTabId)
    : 'dashboard';

  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) return;
    setLoadingTenants(true);

    const tenantsQuery = query(
      collection(db, 'tenants'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );

    const unsubscribe = onSnapshot(
      tenantsQuery,
      (snapshot) => {
        const list: TenantRecord[] = snapshot.docs.map((d) => d.data() as TenantRecord);
        setTenants(list);
        setLoadingTenants(false);
      },
      (error) => {
        setLoadingTenants(false);
        handleFirestoreError(error, OperationType.LIST, 'tenants');
      },
    );

    return () => unsubscribe();
  }, [authReady, user, isSuperAdmin]);

  const selectTab = (next: AdminTabId) => {
    navigate(next === 'dashboard' ? '/admin' : `/admin/${next}`);
  };

  const handleSignOut = async () => {
    await logOut();
    navigate('/login', { replace: true });
  };

  const filteredTenants = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.businessName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q),
    );
  }, [tenants, searchTerm]);

  const activeTenantsCount = useMemo(
    () => tenants.filter((t) => t.status === 'active').length,
    [tenants],
  );

  const totalMinutesSum = useMemo(
    () =>
      tenants.reduce(
        (acc, t) => acc + (typeof t.minutesBalance === 'number' ? t.minutesBalance : 0),
        0,
      ),
    [tenants],
  );

  const activeTabObj = ADMIN_TABS.find((t) => t.id === activeTab) ?? ADMIN_TABS[0];

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex">
      {/* DESIGNED DESKTOP SIDEBAR */}
      <aside className="hidden lg:flex lg:w-[264px] lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#F5EFE6]/92 dark:bg-[#0A2E27]/82 backdrop-blur-xl z-30">
        <div className="h-[72px] px-6 flex items-center border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 shrink-0">
          <Link
            to="/admin"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md"
          >
            <BrandWordmark className="text-2xl" />
          </Link>
        </div>

        {/* Super Admin Badge Card with Marigold Ring */}
        <div className="px-4 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-3 rounded-2xl bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/65 border border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 px-3.5 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 text-[#0E6B5C] dark:text-[#E9A426] shadow-[0_0_16px_-4px_rgba(233,164,38,0.55)]">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                Super Admin
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {user?.email ?? ''}
              </p>
            </div>
          </div>
        </div>

        <nav
          className="flex-1 overflow-y-auto px-3 py-3 space-y-1"
          aria-label="সুপার অ্যাডমিন নেভিগেশন"
        >
          {ADMIN_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`relative w-full flex items-center gap-3 rounded-2xl px-4 py-2.5 text-sm transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#E9A426]/14 dark:bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0] font-semibold shadow-[inset_0_0_24px_rgba(233,164,38,0.12)]'
                    : 'text-[#2C4E47] hover:bg-[#0E6B5C]/[0.08] dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/[0.05] dark:hover:text-[#FAF6F0] font-medium'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-[3.5px] rounded-r-full bg-[#E9A426] shadow-[0_0_12px_rgba(233,164,38,0.85)]"
                  />
                )}
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    isActive ? 'text-[#0E6B5C] dark:text-[#E9A426]' : ''
                  }`}
                  strokeWidth={1.8}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Pinned Bottom Summary + Sign Out */}
        <div className="p-3.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-2.5 shrink-0">
          <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/75 px-3.5 py-2.5 flex items-center justify-between text-xs">
            <span className="text-[#4C7169] dark:text-[#B9CFC9]">মোট ব্যবসা</span>
            <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
              {toBanglaNumber(tenants.length)}
            </span>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-3.5 py-2.5 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] transition-colors hover:border-[#E4572E]/55 hover:bg-[#E4572E]/10 hover:text-[#E4572E] cursor-pointer"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.8} />
            <span>লগআউট</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[264px]">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-16 sm:h-[72px] border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/88 dark:bg-[#06231E]/86 backdrop-blur-xl px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden shrink-0">
              <BrandWordmark className="text-xl" />
            </div>
            <span
              aria-hidden="true"
              className="lg:hidden h-4 w-[1px] bg-[#0E6B5C]/20 dark:bg-[#FAF6F0]/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="lg:hidden text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                Super Admin
              </p>
              <p className="hidden lg:block font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {activeTabObj.label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={handleSignOut}
              className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 px-3 py-2 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E4572E]/60 hover:text-[#E4572E] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>লগআউট</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 lg:pb-12 max-w-6xl w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {/* POLISHED SUPER ADMIN BENTO DASHBOARD */}
              {activeTab === 'dashboard' && (
                <div className="space-y-6">
                  <div>
                    <p className="text-xs sm:text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      {formatTodayBanglaWithWeekday()}
                    </p>
                    <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl lg:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {siteName} কন্ট্রোল সেন্টার
                    </h1>
                  </div>

                  {/* Asymmetric Admin Bento Row 1: Total Customers (5 cols) + Total Minutes Balance (4 cols) + Settings/Plans Shortcuts (3 cols) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-5 items-stretch">
                    {/* Large Tile: মোট কাস্টমার */}
                    <section className="md:col-span-2 lg:col-span-5 relative overflow-hidden xona-glass p-6 sm:p-7 flex flex-col justify-between">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-14 -right-12 h-44 w-44 rounded-full blur-3xl opacity-30 dark:opacity-45"
                        style={{
                          background:
                            'radial-gradient(circle, rgba(233, 164, 38, 0.55) 0%, rgba(14, 107, 92, 0.35) 55%, transparent 72%)',
                        }}
                      />

                      <div className="relative z-10 flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#2C4E47] dark:text-[#B9CFC9]">
                          মোট কাস্টমার
                        </span>
                        <Building2
                          className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]"
                          strokeWidth={1.8}
                        />
                      </div>

                      <div className="relative z-10 my-6">
                        {loadingTenants ? (
                          <div className="h-14 w-28 rounded-xl bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 animate-pulse" />
                        ) : (
                          <div className="flex items-baseline gap-2.5">
                            <CountUpNumber
                              value={tenants.length}
                              className="font-serif-bn text-5xl sm:text-6xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
                            />
                            <span className="text-base text-[#4C7169] dark:text-[#B9CFC9]">
                              টি ব্যবসা
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="relative z-10 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2 text-xs">
                        <span className="text-[#2FBF71] font-semibold tabular-nums">
                          সক্রিয়: {toBanglaNumber(activeTenantsCount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => selectTab('customers')}
                          className="inline-flex items-center gap-1 font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          <span>সব কাস্টমার</span>
                          <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                      </div>
                    </section>

                    {/* Companion Tile: মোট মিনিট ব্যালান্স across tenants */}
                    <section className="lg:col-span-4 xona-glass p-6 sm:p-7 flex flex-col justify-between">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#2C4E47] dark:text-[#B9CFC9]">
                          মোট মিনিট ব্যালান্স
                        </span>
                        <Wallet
                          className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]"
                          strokeWidth={1.8}
                        />
                      </div>

                      <div className="my-6">
                        {loadingTenants ? (
                          <div className="h-12 w-24 rounded-xl bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 animate-pulse" />
                        ) : (
                          <div className="flex items-baseline gap-2">
                            <CountUpNumber
                              value={totalMinutesSum}
                              className="font-serif-bn text-4xl sm:text-5xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
                            />
                            <span className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                              মিনিট
                            </span>
                          </div>
                        )}
                      </div>

                      <p className="pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                        সকল নিবন্ধিত টেন্যান্টের সম্মিলিত ব্যালান্স
                      </p>
                    </section>

                    {/* Settings Shortcut Tile linking to প্ল্যান and সেটিংস */}
                    <section className="lg:col-span-3 xona-glass p-6 flex flex-col justify-between gap-4">
                      <div>
                        <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          প্ল্যাটফর্ম নিয়ন্ত্রণ
                        </p>
                        <h2 className="mt-1 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          ব্র্যান্ড ও প্ল্যান
                        </h2>
                      </div>

                      <div className="space-y-2.5">
                        <button
                          type="button"
                          onClick={() => selectTab('plans')}
                          className="w-full flex items-center justify-between gap-2 rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-3 text-sm font-semibold transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Layers className="h-4 w-4 text-[#E9A426]" strokeWidth={1.8} />
                            <span>প্ল্যান</span>
                          </span>
                          <ArrowUpRight className="h-4 w-4 opacity-80" strokeWidth={2} />
                        </button>

                        <button
                          type="button"
                          onClick={() => selectTab('settings')}
                          className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 px-4 py-3 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] transition-colors hover:border-[#E9A426] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Settings className="h-4 w-4" strokeWidth={1.8} />
                            <span>সেটিংস</span>
                          </span>
                          <ArrowUpRight className="h-4 w-4 opacity-70" strokeWidth={2} />
                        </button>
                      </div>
                    </section>
                  </div>

                  {/* Recent Tenants Tile (Latest 5, real Firestore data) */}
                  <section className="xona-glass p-6 sm:p-8">
                    <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                      <div>
                        <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          সাম্প্রতিক কাস্টমার
                        </h2>
                        <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                          সর্বশেষ নিবন্ধিত ৫টি ব্যবসা
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectTab('customers')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer shrink-0"
                      >
                        <span>সব দেখুন</span>
                        <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </div>

                    {loadingTenants ? (
                      <div className="py-6 space-y-3">
                        <div className="h-11 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
                        <div className="h-11 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
                      </div>
                    ) : tenants.length === 0 ? (
                      <div className="py-10 text-center">
                        <Building2
                          className="mx-auto h-8 w-8 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/40"
                          strokeWidth={1.6}
                        />
                        <p className="mt-3 font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          এখনো কোনো কাস্টমার নিবন্ধন করেনি
                        </p>
                        <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                          নতুন কোনো ব্যবসা সাইনআপ করলে এখানে সাথে সাথে দেখা যাবে।
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                        {tenants.slice(0, 5).map((item) => (
                          <div
                            key={item.tenantId}
                            className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E9A426]/55 bg-[#0E6B5C]/10 dark:bg-[#0E6B5C]/35 font-serif-bn text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                {Array.from(item.businessName.trim())[0] || 'B'}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                  {item.businessName}
                                </p>
                                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                                  {item.ownerEmail}
                                </p>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#42665E] dark:text-[#B9CFC9] shrink-0 tabular-nums pl-12 sm:pl-0">
                              <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                                {getPlanLabel(item.plan)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{toBanglaNumber(item.minutesBalance)} মিনিট</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatBanglaDate(item.createdAt)}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* CUSTOMERS LIST TAB */}
              {activeTab === 'customers' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#0E6B5C] dark:text-[#E9A426]">
                        মোট {toBanglaNumber(tenants.length)} টি ব্যবসা
                      </p>
                      <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        কাস্টমার তালিকা
                      </h1>
                    </div>

                    <div className="relative w-full sm:w-72">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                        strokeWidth={1.8}
                      />
                      <input
                        type="search"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="ব্যবসা বা ইমেইল খুঁজুন..."
                        className="xona-input pl-10 py-2.5 text-sm"
                      />
                    </div>
                  </div>

                  {loadingTenants ? (
                    <div className="xona-glass p-6 space-y-3">
                      <div className="h-10 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
                      <div className="h-10 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
                      <div className="h-10 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
                    </div>
                  ) : filteredTenants.length === 0 ? (
                    <div className="xona-glass p-10 text-center">
                      <Building2
                        className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#B9CFC9]/45"
                        strokeWidth={1.6}
                      />
                      <p className="mt-4 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {searchTerm ? 'কোনো মিল পাওয়া যায়নি' : 'এখনও কোনো কাস্টমার নেই'}
                      </p>
                      <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                        {searchTerm
                          ? 'অন্য নাম বা ইমেইল দিয়ে খুঁজে দেখুন।'
                          : 'নতুন কোনো ব্যবসা সাইনআপ করলেই সাথে সাথে এখানে দেখা যাবে।'}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Desktop High-Density Table */}
                      <div className="hidden md:block xona-glass overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-xs font-semibold text-[#42665E] dark:text-[#B9CFC9]">
                                <th className="py-3.5 px-5">ব্যবসার নাম</th>
                                <th className="py-3.5 px-5">মালিকের ইমেইল</th>
                                <th className="py-3.5 px-4">প্ল্যান</th>
                                <th className="py-3.5 px-4 text-right">মিনিট</th>
                                <th className="py-3.5 px-4">স্ট্যাটাস</th>
                                <th className="py-3.5 px-5 text-right">যোগদানের তারিখ</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 text-sm">
                              {filteredTenants.map((item) => (
                                <tr
                                  key={item.tenantId}
                                  className="hover:bg-[#0E6B5C]/[0.04] dark:hover:bg-[#FAF6F0]/[0.03] transition-colors"
                                >
                                  <td className="py-3.5 px-5 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                                    {item.businessName}
                                  </td>
                                  <td className="py-3.5 px-5 text-[#355952] dark:text-[#B9CFC9]">
                                    {item.ownerEmail}
                                  </td>
                                  <td className="py-3.5 px-4 font-medium text-[#0E6B5C] dark:text-[#E9A426]">
                                    {getPlanLabel(item.plan)}
                                  </td>
                                  <td className="py-3.5 px-4 text-right font-semibold tabular-nums">
                                    {toBanglaNumber(item.minutesBalance)}
                                  </td>
                                  <td className="py-3.5 px-4">
                                    <span
                                      className={`font-medium ${
                                        item.status === 'active'
                                          ? 'text-[#2FBF71]'
                                          : item.status === 'paused'
                                            ? 'text-[#E9A426]'
                                            : 'text-[#E4572E]'
                                      }`}
                                    >
                                      {getStatusLabel(item.status)}
                                    </span>
                                  </td>
                                  <td className="py-3.5 px-5 text-right text-[#42665E] dark:text-[#B9CFC9] tabular-nums">
                                    {formatBanglaDate(item.createdAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Mobile Card List */}
                      <div className="md:hidden space-y-3">
                        {filteredTenants.map((item) => (
                          <article key={item.tenantId} className="xona-glass p-4 space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h3 className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                  {item.businessName}
                                </h3>
                                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] break-all mt-0.5">
                                  {item.ownerEmail}
                                </p>
                              </div>
                              <span
                                className={`text-xs font-semibold shrink-0 ${
                                  item.status === 'active'
                                    ? 'text-[#2FBF71]'
                                    : item.status === 'paused'
                                      ? 'text-[#E9A426]'
                                      : 'text-[#E4572E]'
                                }`}
                              >
                                {getStatusLabel(item.status)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                              <span>প্ল্যান: {getPlanLabel(item.plan)}</span>
                              <span>মিনিট: {toBanglaNumber(item.minutesBalance)}</span>
                              <span>{formatBanglaDate(item.createdAt)}</span>
                            </div>
                          </article>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === 'calls' && <AdminCallsView tenants={tenants} />}
              {activeTab === 'billing' && <AdminBillingOrdersView tenants={tenants} />}
              {activeTab === 'plans' && <AdminPlansView />}
              {activeTab === 'settings' && <AdminSettingsScene />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar with Marigold Active Icon + Dot */}
      <nav
        aria-label="অ্যাডমিন মোবাইল নেভিগেশন"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/96 dark:bg-[#0A2E27]/96 backdrop-blur-xl px-1 pt-1.5 pb-2"
      >
        <div className="grid grid-cols-6 gap-0.5">
          {ADMIN_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                    : 'text-[#4C7169] dark:text-[#B9CFC9]'
                }`}
              >
                <Icon
                  className={`h-5 w-5 shrink-0 ${
                    isActive ? 'text-[#E9A426] fill-[#E9A426]/22' : ''
                  }`}
                  strokeWidth={isActive ? 2.1 : 1.75}
                />
                <span className="truncate max-w-full leading-tight">{item.mobileLabel}</span>
                <span
                  aria-hidden="true"
                  className={`h-1 w-1 rounded-full transition-opacity ${
                    isActive ? 'bg-[#E9A426] opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
