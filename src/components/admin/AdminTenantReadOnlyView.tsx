import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  BookOpen,
  CreditCard,
  Eye,
  Globe,
  Loader2,
  PhoneCall,
  ShieldAlert,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { adminDb as db } from '../../lib/firebase';
import {
  formatBnBdt,
  formatBnDateTime,
  formatBnNumber,
  getOrderStatusMeta,
} from '../../lib/billingUtils';
import {
  formatDurationDigits,
  getCallTimestampMs,
  parseDateValue,
} from '../../lib/callHistoryUtils';
import {
  formatBanglaDate,
  getPlanLabel,
  getStatusLabel,
  toBanglaNumber,
  type BillingOrderRecord,
  type KnowledgeItemRecord,
  type StaffMemberRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';

type PreviewTabId = 'overview' | 'calls' | 'knowledge' | 'staff' | 'billing';

const PREVIEW_TABS: { id: PreviewTabId; label: string; icon: typeof Eye }[] = [
  { id: 'overview', label: 'সারসংক্ষেপ', icon: Eye },
  { id: 'calls', label: 'কল', icon: PhoneCall },
  { id: 'knowledge', label: 'জ্ঞান ভাণ্ডার', icon: BookOpen },
  { id: 'staff', label: 'স্টাফ', icon: Users },
  { id: 'billing', label: 'বিলিং', icon: CreditCard },
];

interface AdminTenantReadOnlyViewProps {
  tenant: TenantRecord;
  onClose: () => void;
}

export function AdminTenantReadOnlyView({ tenant, onClose }: AdminTenantReadOnlyViewProps) {
  const [activeSubTab, setActiveSubTab] = useState<PreviewTabId>('overview');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [calls, setCalls] = useState<TenantCallRecord[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeItemRecord[]>([]);
  const [staff, setStaff] = useState<StaffMemberRecord[]>([]);
  const [orders, setOrders] = useState<BillingOrderRecord[]>([]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    const loadAll = async () => {
      try {
        const [callsSnap, knowledgeSnap, staffSnap, ordersSnap] = await Promise.all([
          getDocs(query(collection(db, 'tenants', tenant.tenantId, 'calls'), limit(30))),
          getDocs(query(collection(db, 'tenants', tenant.tenantId, 'knowledge'), limit(40))),
          getDocs(query(collection(db, 'tenants', tenant.tenantId, 'staff'), limit(30))),
          getDocs(query(collection(db, 'tenants', tenant.tenantId, 'billingOrders'), limit(25))),
        ]);

        if (!active) return;

        const parsedCalls: TenantCallRecord[] = callsSnap.docs
          .map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              tenantId: tenant.tenantId,
              source: (raw.source as TenantCallRecord['source']) || 'widget',
              status: (raw.status as TenantCallRecord['status']) || 'completed',
              customerPhone: typeof raw.customerPhone === 'string' ? raw.customerPhone : null,
              customerName: typeof raw.customerName === 'string' ? raw.customerName : null,
              startedAt: (raw.startedAt as TenantCallRecord['startedAt']) ?? null,
              endedAt: (raw.endedAt as TenantCallRecord['endedAt']) ?? null,
              durationSeconds: Math.max(0, Math.round(Number(raw.durationSeconds) || 0)),
              minutesUsed: Math.max(0, Number(raw.minutesUsed) || 0),
              summary: typeof raw.summary === 'string' ? raw.summary : '',
              unanswered: Array.isArray(raw.unanswered)
                ? raw.unanswered.filter((q): q is string => typeof q === 'string')
                : [],
            };
          })
          .sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a));

        const parsedKnowledge: KnowledgeItemRecord[] = knowledgeSnap.docs.map((d) => {
          const raw = d.data() as Record<string, unknown>;
          const title =
            (typeof raw.title === 'string' && raw.title.trim()) ||
            (typeof raw.question === 'string' && raw.question.trim()) ||
            '';
          const body =
            (typeof raw.body === 'string' && raw.body.trim()) ||
            (typeof raw.answer === 'string' && raw.answer.trim()) ||
            (typeof raw.content === 'string' && raw.content.trim()) ||
            '';
          return {
            id: d.id,
            tenantId: tenant.tenantId,
            type: raw.type === 'block' ? 'block' : 'faq',
            category: (raw.category as KnowledgeItemRecord['category']) || 'other',
            title,
            body,
            active: raw.active !== false,
            sortOrder: Number(raw.sortOrder) || 0,
            updatedAt: (raw.updatedAt as KnowledgeItemRecord['updatedAt']) ?? null,
          };
        });

        const parsedStaff: StaffMemberRecord[] = staffSnap.docs.map((d) => {
          const raw = d.data() as Record<string, unknown>;
          const rawAvail = raw.availability;
          const availability: StaffMemberRecord['availability'] =
            rawAvail === 'available' || rawAvail === 'busy' || rawAvail === 'away'
              ? rawAvail
              : 'away';
          return {
            uid: typeof raw.uid === 'string' && raw.uid ? raw.uid : d.id,
            email: typeof raw.email === 'string' ? raw.email : '',
            name: typeof raw.name === 'string' ? raw.name : 'স্টাফ',
            extension: Number(raw.extension) || 100,
            role: raw.role === 'owner' ? 'owner' : 'staff',
            active: raw.active !== false,
            ringGroup: raw.ringGroup === true,
            availability,
          };
        });

        const parsedOrders: BillingOrderRecord[] = ordersSnap.docs
          .map((d) => {
            const raw = d.data() as Record<string, unknown>;
            const snapRaw = (raw.planSnapshot || {}) as Record<string, unknown>;
            return {
              id: d.id,
              orderId: typeof raw.orderId === 'string' ? raw.orderId : d.id,
              tenantId: tenant.tenantId,
              tenantName: tenant.businessName,
              planId: typeof raw.planId === 'string' ? raw.planId : '',
              planSnapshot: {
                name: typeof snapRaw.name === 'string' ? snapRaw.name : 'প্যাকেজ',
                minutes: Number(snapRaw.minutes) || 0,
                bonusMinutes: Number(snapRaw.bonusMinutes) || 0,
                totalMinutes:
                  Number(snapRaw.totalMinutes) ||
                  (Number(snapRaw.minutes) || 0) + (Number(snapRaw.bonusMinutes) || 0),
                priceBdt: Number(snapRaw.priceBdt) || Number(raw.amountBdt) || 0,
                validityDays: Number(snapRaw.validityDays) || 0,
              },
              amountBdt: Number(raw.amountBdt) || 0,
              status: (raw.status as BillingOrderRecord['status']) || 'pending',
              creditedMinutes: Number(raw.creditedMinutes) || 0,
              createdByUid: typeof raw.createdByUid === 'string' ? raw.createdByUid : '',
              createdAt: (raw.createdAt as BillingOrderRecord['createdAt']) ?? null,
              paidAt: (raw.paidAt as BillingOrderRecord['paidAt']) ?? null,
            };
          })
          .sort(
            (a, b) =>
              (parseDateValue(b.createdAt)?.getTime() ?? 0) -
              (parseDateValue(a.createdAt)?.getTime() ?? 0),
          );

        setCalls(parsedCalls);
        setKnowledge(parsedKnowledge);
        setStaff(parsedStaff);
        setOrders(parsedOrders);
        setLoading(false);
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'ব্যবসার তথ্য লোড করা যায়নি।');
        setLoading(false);
      }
    };

    void loadAll();
    return () => {
      active = false;
    };
  }, [tenant.tenantId, tenant.businessName]);

  const widgetLive = Boolean(tenant.widgetKey && (tenant.allowedOrigins?.length ?? 0) > 0);
  const totalUsedMins = calls.reduce((acc, c) => acc + (Number(c.minutesUsed) || 0), 0);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] flex flex-col bg-[#FAF6F0] dark:bg-[#06231E] overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`${tenant.businessName} শুধু পাঠযোগ্য প্রিভিউ`}
    >
      {/* Prominent Read-Only Impersonation Banner */}
      <div className="bg-[#E9A426] text-[#06231E] px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={2.2} />
          <p className="text-xs sm:text-sm font-bold leading-snug">
            সুপার অ্যাডমিন প্রিভিউ মোড (শুধু পাঠযোগ্য) — {tenant.businessName} · এই ভিউ থেকে কোনো ডেটা পরিবর্তন হবে না
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#06231E] text-[#FAF6F0] px-3.5 py-1.5 text-xs font-semibold hover:bg-[#0E6B5C] transition-colors cursor-pointer shrink-0"
        >
          <X className="h-3.5 w-3.5" strokeWidth={2.2} />
          <span>প্রিভিউ বন্ধ করুন</span>
        </button>
      </div>

      {/* Sub-header & Read-Only Navigation */}
      <div className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#F5EFE6]/90 dark:bg-[#0A2E27]/85 px-4 sm:px-6 py-3 shrink-0">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
              {tenant.businessName}
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
              {tenant.ownerName} · {tenant.ownerEmail}
              {tenant.phone ? ` · ${tenant.phone}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {PREVIEW_TABS.map((t) => {
              const Icon = t.icon;
              const isActive = activeSubTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveSubTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                    isActive
                      ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                      : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#E9A426]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
        <div className="max-w-5xl mx-auto space-y-5">
          {loading ? (
            <div className="xona-glass p-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
              <p className="text-sm font-semibold text-[#2C4E47] dark:text-[#B9CFC9]">
                কাস্টমারের তথ্য নিরাপদ পাঠযোগ্য মোডে লোড হচ্ছে...
              </p>
            </div>
          ) : loadError ? (
            <div className="xona-glass p-6 border border-[#E4572E]/35 text-sm text-[#E4572E]">
              {loadError}
            </div>
          ) : (
            <>
              {activeSubTab === 'overview' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div className="xona-glass p-4">
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
                        <Wallet className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                        <span>মিনিট ব্যালান্স</span>
                      </p>
                      <p className="mt-1.5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(tenant.minutesBalance)} মিনিট
                      </p>
                      <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        প্ল্যান: {getPlanLabel(tenant.plan)}
                      </p>
                    </div>

                    <div className="xona-glass p-4">
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
                        <PhoneCall className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                        <span>সাম্প্রতিক কল</span>
                      </p>
                      <p className="mt-1.5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(calls.length)} টি
                      </p>
                      <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                        ব্যবহৃত: {formatBnNumber(Math.round(totalUsedMins))} মিনিট
                      </p>
                    </div>

                    <div className="xona-glass p-4">
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                        <span>জ্ঞান ভাণ্ডার ও স্টাফ</span>
                      </p>
                      <p className="mt-1.5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(knowledge.length)} / {formatBnNumber(staff.length)}
                      </p>
                      <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        তথ্য আইটেম / স্টাফ সদস্য
                      </p>
                    </div>

                    <div className="xona-glass p-4">
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                        <span>উইজেট ও স্ট্যাটাস</span>
                      </p>
                      <p
                        className={`mt-1.5 text-base font-bold ${
                          widgetLive ? 'text-[#2FBF71]' : 'text-[#E9A426]'
                        }`}
                      >
                        {widgetLive ? 'উইজেট লাইভ' : 'উইজেট অসম্পূর্ণ'}
                      </p>
                      <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        অ্যাকাউন্ট: {getStatusLabel(tenant.status)}
                      </p>
                    </div>
                  </div>

                  <div className="xona-glass p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs sm:text-sm">
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                        ব্যবসা ও AI সেটআপ
                      </p>
                      <p>
                        ধরন: <strong>{tenant.businessType || 'নির্ধারিত নয়'}</strong>
                      </p>
                      <p>
                        বট নাম: <strong>{tenant.aiSettings?.botName || 'সোনা'}</strong>
                      </p>
                      <p>
                        যোগদানের তারিখ: <strong className="xona-digits">{formatBanglaDate(tenant.createdAt)}</strong>
                      </p>
                      {tenant.statusReason && (
                        <p className="text-[#E4572E]">স্থগিত কারণ: {tenant.statusReason}</p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                        উইজেট ডোমেইন ({formatBnNumber(tenant.allowedOrigins?.length ?? 0)}টি)
                      </p>
                      {tenant.allowedOrigins && tenant.allowedOrigins.length > 0 ? (
                        <ul className="space-y-1 font-mono text-xs text-[#355952] dark:text-[#B9CFC9]">
                          {tenant.allowedOrigins.map((origin) => (
                            <li key={origin} className="truncate">
                              {origin}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          এখনো কোনো ডোমেইন যুক্ত করা হয়নি।
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeSubTab === 'calls' && (
                <section className="xona-glass p-5 space-y-3">
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    সাম্প্রতিক কল ({formatBnNumber(calls.length)}টি)
                  </h3>
                  {calls.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                      এই ব্যবসার কোনো কল এখনো রেকর্ড হয়নি।
                    </p>
                  ) : (
                    <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                      {calls.map((c) => (
                        <div
                          key={c.id}
                          className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                              {c.customerName || c.customerPhone || 'ওয়েব ভিজিটর'} ·{' '}
                              <span className="text-xs text-[#0E6B5C] dark:text-[#E9A426]">
                                {c.source === 'widget'
                                  ? 'ওয়েব উইজেট'
                                  : c.source === 'sim_gateway'
                                    ? 'সিম গেটওয়ে'
                                    : 'ফোন / SIP'}
                              </span>
                            </p>
                            {c.summary && (
                              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 line-clamp-2">
                                {c.summary}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-3 text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums shrink-0">
                            <span>{toBanglaNumber(formatDurationDigits(c.durationSeconds))}</span>
                            <span>{formatBnNumber(c.minutesUsed ?? 0)} মি.</span>
                            <span>{formatBnDateTime(c.startedAt ?? c.endedAt)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {activeSubTab === 'knowledge' && (
                <section className="xona-glass p-5 space-y-3">
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    জ্ঞান ভাণ্ডার ({formatBnNumber(knowledge.length)}টি আইটেম)
                  </h3>
                  {knowledge.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                      কোনো প্রশ্ন-উত্তর বা তথ্যের ব্লক এখনো যোগ করা হয়নি।
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {knowledge.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3.5 text-xs sm:text-sm"
                        >
                          <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                            {item.title || (item.type === 'faq' ? 'প্রশ্ন' : 'তথ্য ব্লক')}
                          </p>
                          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] whitespace-pre-wrap line-clamp-3">
                            {item.body}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {activeSubTab === 'staff' && (
                <section className="xona-glass p-5 space-y-3">
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    স্টাফ তালিকা ({formatBnNumber(staff.length)} জন)
                  </h3>
                  {staff.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                      এই ব্যবসায় কোনো স্টাফ এখনো যোগ করা হয়নি।
                    </p>
                  ) : (
                    <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                      {staff.map((m) => (
                        <div
                          key={m.uid}
                          className="py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                              {m.name}
                            </p>
                            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                              {m.role === 'owner' ? 'মালিক' : 'স্টাফ'} · এক্সটেনশন{' '}
                              <span className="xona-digits">{formatBnNumber(m.extension)}</span>
                              {m.email ? ` · ${m.email}` : ''}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold shrink-0 ${
                              m.availability === 'available'
                                ? 'text-[#2FBF71]'
                                : m.availability === 'busy'
                                  ? 'text-[#E9A426]'
                                  : 'text-[#4C7169] dark:text-[#B9CFC9]'
                            }`}
                          >
                            {m.availability === 'available'
                              ? 'অনলাইন'
                              : m.availability === 'busy'
                                ? 'ব্যস্ত'
                                : 'বিরতিতে'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {activeSubTab === 'billing' && (
                <section className="xona-glass p-5 space-y-3">
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    বিলিং অর্ডার ({formatBnNumber(orders.length)}টি)
                  </h3>
                  {orders.length === 0 ? (
                    <p className="py-8 text-center text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                      এই ব্যবসার কোনো বিলিং অর্ডার এখনো তৈরি হয়নি।
                    </p>
                  ) : (
                    <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                      {orders.map((ord) => {
                        const meta = getOrderStatusMeta(ord.status);
                        const toneColor =
                          meta.tone === 'emerald'
                            ? 'text-[#177442] dark:text-[#7CE8AB]'
                            : meta.tone === 'amber'
                              ? 'text-[#B3770C] dark:text-[#E9A426]'
                              : meta.tone === 'crimson'
                                ? 'text-[#C23E1A] dark:text-[#FFB09A]'
                                : 'text-[#4C7169] dark:text-[#B9CFC9]';
                        return (
                          <div
                            key={ord.id}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm"
                          >
                            <div>
                              <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                                {ord.planSnapshot?.name || 'প্যাকেজ'} ·{' '}
                                <span className="xona-digits">{formatBnBdt(ord.amountBdt)}</span>
                              </p>
                              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                {formatBnNumber(ord.planSnapshot?.totalMinutes || ord.creditedMinutes)} মিনিট ·{' '}
                                {formatBnDateTime(ord.createdAt)}
                              </p>
                            </div>
                            <span className={`text-xs font-semibold ${toneColor}`}>
                              {meta.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}
