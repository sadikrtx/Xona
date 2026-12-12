import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  History,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Phone,
  Radio,
  Settings,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import {
  BillingScene,
  ReportsScene,
  StaffScene,
} from '../components/PanelEmptyScenes';
import { TenantLiveCallTab } from '../components/call/TenantLiveCallTab';
import { CallHistoryTabView } from '../components/history/CallHistoryTabView';
import { KnowledgeTabView } from '../components/knowledge/KnowledgeTabView';
import { TenantDashboardBento } from '../components/TenantDashboardBento';
import { TenantSettingsView } from '../components/TenantSettingsView';
import { WidgetSetupStudio } from '../components/widget/WidgetSetupStudio';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import { getPlanLabel, toBanglaNumber, type TenantTabId } from '../types/xona';

const TENANT_TABS: {
  id: TenantTabId;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
}[] = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', mobileLabel: 'ড্যাশবোর্ড', icon: LayoutDashboard },
  { id: 'live-calls', label: 'লাইভ কল', mobileLabel: 'লাইভ কল', icon: Radio },
  { id: 'call-history', label: 'কল হিস্ট্রি', mobileLabel: 'হিস্ট্রি', icon: History },
  { id: 'knowledge', label: 'জ্ঞান', mobileLabel: 'জ্ঞান', icon: BookOpen },
  { id: 'staff', label: 'স্টাফ', mobileLabel: 'স্টাফ', icon: Users },
  { id: 'numbers', label: 'নাম্বার', mobileLabel: 'নাম্বার', icon: Phone },
  { id: 'billing', label: 'বিলিং', mobileLabel: 'বিলিং', icon: Wallet },
  { id: 'reports', label: 'রিপোর্ট', mobileLabel: 'রিপোর্ট', icon: BarChart3 },
  { id: 'settings', label: 'সেটিংস', mobileLabel: 'সেটিংস', icon: Settings },
];

const PRIMARY_MOBILE_IDS: TenantTabId[] = ['dashboard', 'live-calls', 'call-history', 'knowledge'];

export function TenantPanel() {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { tenant, isSuperAdmin, logOut } = useAuth();
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);

  const activeTab: TenantTabId = TENANT_TABS.some((t) => t.id === tab)
    ? (tab as TenantTabId)
    : 'dashboard';

  const selectTab = (next: TenantTabId) => {
    setMoreDrawerOpen(false);
    navigate(next === 'dashboard' ? '/app' : `/app/${next}`);
  };

  const handleSignOut = async () => {
    setMoreDrawerOpen(false);
    await logOut();
    navigate('/login', { replace: true });
  };

  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const businessInitial = Array.from(businessName.trim())[0] || 'X';
  const minutesBalance = tenant?.minutesBalance ?? 0;
  const activeTabObj = TENANT_TABS.find((t) => t.id === activeTab) ?? TENANT_TABS[0];

  const primaryMobileTabs = TENANT_TABS.filter((t) => PRIMARY_MOBILE_IDS.includes(t.id));
  const secondaryMobileTabs = TENANT_TABS.filter((t) => !PRIMARY_MOBILE_IDS.includes(t.id));
  const isSecondaryActive = secondaryMobileTabs.some((t) => t.id === activeTab);

  // Mini circular gauge math for sidebar bottom (r = 16 -> circ ≈ 100.53)
  const miniRadius = 16;
  const miniCirc = 2 * Math.PI * miniRadius;
  const miniCap = tenant?.plan === 'business' ? 5000 : tenant?.plan === 'growth' ? 1500 : 500;
  const miniRatio = Math.min(Math.max(minutesBalance / miniCap, 0), 1);
  const miniOffset = miniCirc * (1 - miniRatio);

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex">
      {/* DESIGNED DESKTOP SIDEBAR */}
      <aside className="hidden lg:flex lg:w-[264px] lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#F5EFE6]/92 dark:bg-[#0A2E27]/82 backdrop-blur-xl z-30">
        {/* Top Wordmark */}
        <div className="h-[72px] px-6 flex items-center border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 shrink-0">
          <Link
            to="/app"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md"
          >
            <BrandWordmark className="text-2xl" />
          </Link>
        </div>

        {/* Business Identity with Avatar Initial in Marigold Ring */}
        <div className="px-4 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-3 rounded-2xl bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/65 border border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 px-3.5 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] shadow-[0_0_16px_-4px_rgba(233,164,38,0.55)]">
              {businessInitial}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {businessName}
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {tenant ? `${getPlanLabel(tenant.plan)} প্ল্যান` : 'টেন্যান্ট প্যানেল'}
              </p>
            </div>
          </div>
        </div>

        {/* Nav Items: Marigold left indicator bar + soft glow on active */}
        <nav
          className="flex-1 overflow-y-auto px-3 py-3 space-y-1"
          aria-label="টেন্যান্ট নেভিগেশন"
        >
          {TENANT_TABS.map((item) => {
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

        {/* Pinned Bottom Area: Minute Balance Mini-Gauge + Super Admin switch + Sign Out */}
        <div className="p-3.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-2.5 shrink-0">
          {isSuperAdmin && (
            <Link
              to="/admin"
              className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/5 transition-colors"
            >
              <span>Super Admin প্যানেল</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          )}

          {/* Minute Balance Mini-Gauge */}
          <button
            type="button"
            onClick={() => selectTab('billing')}
            className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/75 px-3.5 py-2.5 text-left transition-colors hover:border-[#E9A426]/55 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative h-10 w-10 flex items-center justify-center shrink-0">
                <svg viewBox="0 0 40 40" className="h-10 w-10 -rotate-90" aria-hidden="true">
                  <circle
                    cx="20"
                    cy="20"
                    r={miniRadius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    className="text-[#0E6B5C]/15 dark:text-[#FAF6F0]/14"
                  />
                  {minutesBalance > 0 && (
                    <circle
                      cx="20"
                      cy="20"
                      r={miniRadius}
                      fill="none"
                      stroke="#E9A426"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeDasharray={miniCirc}
                      strokeDashoffset={miniOffset}
                    />
                  )}
                </svg>
                <Wallet
                  className="absolute h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]"
                  strokeWidth={1.9}
                />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums leading-tight">
                  {toBanglaNumber(minutesBalance)} মিনিট
                </p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                  ব্যালান্স বাকি
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-3.5 w-3.5 text-[#4C7169] dark:text-[#B9CFC9] shrink-0" strokeWidth={2} />
          </button>

          {/* Sign-out at the very bottom */}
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

      {/* MAIN COLUMN */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[264px]">
        {/* Top Bar (Mobile: Wordmark + Business Name + ThemeToggle; Desktop: Tab Title + ThemeToggle) */}
        <header className="sticky top-0 z-20 h-16 sm:h-[72px] border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/88 dark:bg-[#06231E]/86 backdrop-blur-xl px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden shrink-0">
              <BrandWordmark className="text-xl" />
            </div>
            <span
              aria-hidden="true"
              className="lg:hidden h-4 w-[1px] bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="lg:hidden text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {businessName}
              </p>
              <p className="hidden lg:block font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {activeTabObj.label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
          </div>
        </header>

        {/* Main Viewport with Gentle Fade/Slide Page Transition */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 lg:pb-12 max-w-7xl w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'dashboard' && (
                <TenantDashboardBento tenant={tenant} onNavigateTab={selectTab} />
              )}
              {activeTab === 'live-calls' && (
                <TenantLiveCallTab tenant={tenant} onNavigateTab={selectTab} />
              )}
              {activeTab === 'call-history' && (
                <CallHistoryTabView tenant={tenant} onNavigateTab={selectTab} />
              )}
              {activeTab === 'knowledge' && <KnowledgeTabView tenant={tenant} />}
              {activeTab === 'staff' && <StaffScene />}
              {activeTab === 'numbers' && <WidgetSetupStudio tenant={tenant} />}
              {activeTab === 'billing' && <BillingScene minutesBalance={minutesBalance} />}
              {activeTab === 'reports' && <ReportsScene />}
              {activeTab === 'settings' && <TenantSettingsView tenant={tenant} />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* MOBILE BOTTOM BAR: ৫টা প্রধান ট্যাব (ড্যাশবোর্ড, লাইভ কল, হিস্ট্রি, জ্ঞান, আরও) */}
      <nav
        aria-label="মোবাইল নেভিগেশন"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/96 dark:bg-[#0A2E27]/96 backdrop-blur-xl px-1 pt-1.5 pb-2"
      >
        <div className="grid grid-cols-5 gap-0.5">
          {primaryMobileTabs.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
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

          <button
            type="button"
            onClick={() => setMoreDrawerOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
              isSecondaryActive || moreDrawerOpen
                ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                : 'text-[#4C7169] dark:text-[#B9CFC9]'
            }`}
          >
            <MoreHorizontal
              className={`h-5 w-5 shrink-0 ${
                isSecondaryActive || moreDrawerOpen ? 'text-[#E9A426]' : ''
              }`}
              strokeWidth={1.9}
            />
            <span className="leading-tight">আরও</span>
            <span
              aria-hidden="true"
              className={`h-1 w-1 rounded-full transition-opacity ${
                isSecondaryActive ? 'bg-[#E9A426] opacity-100' : 'opacity-0'
              }`}
            />
          </button>
        </div>
      </nav>

      {/* ANIMATED MOBILE "আরও" SHEET */}
      <AnimatePresence>
        {moreDrawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setMoreDrawerOpen(false)}
            className="lg:hidden fixed inset-0 z-40 flex items-end bg-[#06231E]/75 backdrop-blur-sm"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-[24px] border-t border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 pb-8 space-y-5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 font-serif-bn text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {businessInitial}
                  </div>
                  <div className="min-w-0">
                    <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {businessName}
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                      {toBanglaNumber(minutesBalance)} মিনিট বাকি
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMoreDrawerOpen(false)}
                  aria-label="বন্ধ করুন"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {secondaryMobileTabs.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === activeTab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`flex items-center gap-2.5 rounded-2xl px-4 py-3 text-sm font-medium border transition-colors cursor-pointer ${
                        isActive
                          ? 'border-[#E9A426] bg-[#E9A426]/15 text-[#06231E] dark:text-[#FAF6F0] font-semibold'
                          : 'border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#2C4E47] dark:text-[#B9CFC9]'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? 'text-[#E9A426]' : ''
                        }`}
                        strokeWidth={1.8}
                      />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3">
                {isSuperAdmin ? (
                  <Link
                    to="/admin"
                    onClick={() => setMoreDrawerOpen(false)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]"
                  >
                    <span>Super Admin প্যানেল</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                ) : (
                  <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    {tenant ? `${getPlanLabel(tenant.plan)} প্ল্যান` : ''}
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E4572E]/40 px-4 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>লগআউট</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
