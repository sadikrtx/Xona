import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Download,
  FileText,
  History,
  Layers,
  Loader2,
  Mail,
  Minus,
  Phone,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { computeAdminRevenueSummary } from '../../lib/adminAuditUtils';
import {
  downloadCsvFile,
  logAdminAudit,
  resolvePayVerifyStatusMeta,
} from '../../lib/adminOpsUtils';
import {
  formatBnBdt,
  formatBnDateTime,
  formatBnNumber,
  getAuditActionMeta,
  getOrderStatusMeta,
  manualAdjustTenantMinutesTx,
  manualApproveOrderTx,
  manualRefundOrderTx,
  manualRejectOrderTx,
} from '../../lib/billingUtils';
import { parseDateValue } from '../../lib/callHistoryUtils';
import {
  cancelDemoOrderAdminTx,
  confirmDemoOrderAdminTx,
  getDemoOrderStatusMeta,
} from '../../lib/demoSalesUtils';
import { adminDb as db } from '../../lib/firebase';
import type {
  AdminTabId,
  BillingAuditRecord,
  BillingOrderRecord,
  BillingOrderStatus,
  DemoOrderStatus,
  DemoPackageOrderRecord,
  TenantRecord,
} from '../../types/xona';

interface AdminBillingOrdersViewProps {
  tenants: TenantRecord[];
  onNavigateTab?: (tab: AdminTabId) => void;
}

type StatusFilter = 'all' | BillingOrderStatus;

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'pending', label: 'অপেক্ষমাণ' },
  { id: 'paid', label: 'পরিশোধিত' },
  { id: 'manual-approved', label: 'ম্যানুয়াল অনুমোদিত' },
  { id: 'refunded', label: 'রিফান্ডকৃত' },
  { id: 'expired', label: 'মেয়াদ শেষ' },
  { id: 'rejected', label: 'প্রত্যাখ্যাত' },
  { id: 'failed', label: 'ব্যর্থ' },
];

function getOrderTimestampMs(ord: BillingOrderRecord): number {
  return parseDateValue(ord.createdAt)?.getTime() ?? 0;
}

function getAuditTimestampMs(item: BillingAuditRecord): number {
  return parseDateValue(item.createdAt)?.getTime() ?? 0;
}

function parseOrderDoc(
  id: string,
  data: Record<string, unknown>,
  parentTenantId?: string,
): BillingOrderRecord | null {
  const tid =
    (typeof data.tenantId === 'string' && data.tenantId) || parentTenantId || '';
  if (!tid) return null;

  const snapRaw = (data.planSnapshot || {}) as Record<string, unknown>;
  const minutes = Number(snapRaw.minutes) || 0;
  const bonusMinutes = Number(snapRaw.bonusMinutes) || 0;
  const priceBdt = Number(snapRaw.priceBdt) || Number(data.amountBdt) || 0;
  const validityDays = Number(snapRaw.validityDays) || 0;
  const totalMinutes = Number(snapRaw.totalMinutes) || minutes + bonusMinutes;

  return {
    id,
    orderId: typeof data.orderId === 'string' ? data.orderId : id,
    tenantId: tid,
    tenantName: typeof data.tenantName === 'string' ? data.tenantName : undefined,
    createdByUid: typeof data.createdByUid === 'string' ? data.createdByUid : '',
    createdByEmail: typeof data.createdByEmail === 'string' ? data.createdByEmail : undefined,
    planId: typeof data.planId === 'string' ? data.planId : '',
    planSnapshot: {
      name: typeof snapRaw.name === 'string' ? snapRaw.name : 'মিনিট প্যাক',
      minutes,
      bonusMinutes,
      priceBdt,
      validityDays,
      totalMinutes,
    },
    amountBdt: Number(data.amountBdt) || priceBdt,
    status: (typeof data.status === 'string' ? data.status : 'pending') as BillingOrderStatus,
    createdAt: (data.createdAt as BillingOrderRecord['createdAt']) ?? null,
    paidAt: (data.paidAt as BillingOrderRecord['paidAt']) ?? null,
    expiresAt: (data.expiresAt as BillingOrderRecord['expiresAt']) ?? null,
    creditedMinutes: Number(data.creditedMinutes) || 0,
    paymentRef: typeof data.paymentRef === 'string' ? data.paymentRef : null,
    tenantTrxNote: typeof data.tenantTrxNote === 'string' ? data.tenantTrxNote : null,
    paymentMethod: typeof data.paymentMethod === 'string' ? data.paymentMethod : null,
    paymentWallet: typeof data.paymentWallet === 'string' ? data.paymentWallet : null,
    paymentSessionId: typeof data.paymentSessionId === 'string' ? data.paymentSessionId : null,
    paymentSessionExpiresAt:
      typeof data.paymentSessionExpiresAt === 'string' ? data.paymentSessionExpiresAt : null,
    manualNote: typeof data.manualNote === 'string' ? data.manualNote : null,
    reviewedByUid: typeof data.reviewedByUid === 'string' ? data.reviewedByUid : null,
    reviewedByEmail: typeof data.reviewedByEmail === 'string' ? data.reviewedByEmail : null,
    reviewedAt: (data.reviewedAt as BillingOrderRecord['reviewedAt']) ?? null,
    refundedAt: (data.refundedAt as BillingOrderRecord['refundedAt']) ?? null,
    refundedMinutes: Number(data.refundedMinutes) || 0,
    isManual: data.isManual === true,
  };
}

export function AdminBillingOrdersView({
  tenants,
  onNavigateTab,
}: AdminBillingOrdersViewProps) {
  const { adminUser: user } = useAuth();
  const { activePlans, plansLoaded } = useSiteSettings();

  const [orders, setOrders] = useState<BillingOrderRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [audits, setAudits] = useState<BillingAuditRecord[]>([]);
  const [loadingAudits, setLoadingAudits] = useState(true);

  // Pending Order Manual Review Modal
  const [reviewAction, setReviewAction] = useState<{
    order: BillingOrderRecord;
    mode: 'approve' | 'reject';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [approveConfirmed, setApproveConfirmed] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Paid / Approved Order Refund Modal
  const [refundOrder, setRefundOrder] = useState<BillingOrderRecord | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundDeductMinutes, setRefundDeductMinutes] = useState(true);
  const [submittingRefund, setSubmittingRefund] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);

  // Manual Tenant Balance Adjustment Drawer (NEVER auto-select business or mode)
  const [adjustDrawerOpen, setAdjustDrawerOpen] = useState(false);
  const [adjustTenantId, setAdjustTenantId] = useState<string>('');
  const [adjustMode, setAdjustMode] = useState<'' | 'grant' | 'deduct'>('');
  const [adjustMinutes, setAdjustMinutes] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustingBalance, setAdjustingBalance] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustSuccess, setAdjustSuccess] = useState<string | null>(null);
  const [pendingAdjustConfirm, setPendingAdjustConfirm] = useState<{
    tenant: TenantRecord;
    mode: 'grant' | 'deduct';
    minutes: number;
    reason: string;
    balanceBefore: number;
    balanceAfter: number;
  } | null>(null);

  const [privatePayverify, setPrivatePayverify] = useState<Record<string, unknown> | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Landing Demo Call Package Orders stream (demoOrders/{orderId})
  const [orderStreamTab, setOrderStreamTab] = useState<'merchant' | 'demo'>('merchant');
  const [demoOrders, setDemoOrders] = useState<DemoPackageOrderRecord[]>([]);
  const [loadingDemoOrders, setLoadingDemoOrders] = useState(true);
  const [demoOrdersError, setDemoOrdersError] = useState<string | null>(null);
  const [expandedDemoTranscriptId, setExpandedDemoTranscriptId] = useState<string | null>(null);
  const [demoActionModal, setDemoActionModal] = useState<{
    order: DemoPackageOrderRecord;
    mode: 'confirm' | 'cancel';
  } | null>(null);
  const [demoActionNote, setDemoActionNote] = useState('');
  const [demoLinkTenantId, setDemoLinkTenantId] = useState('');
  const [submittingDemoAction, setSubmittingDemoAction] = useState(false);
  const [demoActionError, setDemoActionError] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'demoOrders'), orderBy('createdAt', 'desc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: DemoPackageOrderRecord[] = snap.docs.map((d) => {
          const raw = d.data() as Record<string, unknown>;
          const snapRaw = (raw.planSnapshot || {}) as Record<string, unknown>;
          const minutes = Number(snapRaw.minutes) || 0;
          const bonusMinutes = Number(snapRaw.bonusMinutes) || 0;
          const priceBdt = Number(snapRaw.priceBdt) || Number(raw.amountBdt) || 0;
          const validityDays = Number(snapRaw.validityDays) || 0;
          const totalMinutes = Number(snapRaw.totalMinutes) || minutes + bonusMinutes;
          return {
            id: d.id,
            orderId: typeof raw.orderId === 'string' ? raw.orderId : d.id,
            callSessionId: typeof raw.callSessionId === 'string' ? raw.callSessionId : '',
            source: raw.source === 'landing-chat' ? 'landing-chat' : 'landing-demo-call',
            planId: typeof raw.planId === 'string' ? raw.planId : '',
            planSnapshot: {
              name: typeof snapRaw.name === 'string' ? snapRaw.name : 'প্যাকেজ',
              minutes,
              bonusMinutes,
              priceBdt,
              validityDays,
              totalMinutes,
            },
            amountBdt: Number(raw.amountBdt) || priceBdt,
            customerName: typeof raw.customerName === 'string' ? raw.customerName : 'অজানা ভিজিটর',
            customerPhone: typeof raw.customerPhone === 'string' ? raw.customerPhone : '',
            customerEmail: typeof raw.customerEmail === 'string' ? raw.customerEmail : null,
            transcript: typeof raw.transcript === 'string' ? raw.transcript : '',
            summary: typeof raw.summary === 'string' ? raw.summary : '',
            status: (typeof raw.status === 'string' ? raw.status : 'pending') as DemoOrderStatus,
            paymentVerified: raw.paymentVerified === true,
            paymentRef: typeof raw.paymentRef === 'string' ? raw.paymentRef : null,
            customerTrxNote: typeof raw.customerTrxNote === 'string' ? raw.customerTrxNote : null,
            paymentMethod: typeof raw.paymentMethod === 'string' ? raw.paymentMethod : null,
            paymentWallet: typeof raw.paymentWallet === 'string' ? raw.paymentWallet : null,
            paymentSessionId: typeof raw.paymentSessionId === 'string' ? raw.paymentSessionId : null,
            paymentSessionExpiresAt:
              typeof raw.paymentSessionExpiresAt === 'string'
                ? raw.paymentSessionExpiresAt
                : null,
            creditedMinutes: Number(raw.creditedMinutes) || 0,
            linkedTenantId: typeof raw.linkedTenantId === 'string' ? raw.linkedTenantId : null,
            adminNote: typeof raw.adminNote === 'string' ? raw.adminNote : null,
            reviewedByUid: typeof raw.reviewedByUid === 'string' ? raw.reviewedByUid : null,
            reviewedByEmail: typeof raw.reviewedByEmail === 'string' ? raw.reviewedByEmail : null,
            reviewedAt: (raw.reviewedAt as DemoPackageOrderRecord['reviewedAt']) ?? null,
            paidAt: (raw.paidAt as DemoPackageOrderRecord['paidAt']) ?? null,
            createdAt: (raw.createdAt as DemoPackageOrderRecord['createdAt']) ?? null,
            updatedAt: (raw.updatedAt as DemoPackageOrderRecord['updatedAt']) ?? null,
          };
        });
        setDemoOrders(items);
        setLoadingDemoOrders(false);
        setDemoOrdersError(null);
      },
      () => {
        setLoadingDemoOrders(false);
        setDemoOrdersError('ডেমো কল অর্ডার তালিকা লোড করা যায়নি।');
      },
    );
    return () => unsub();
  }, []);

  const pendingDemoOrderCount = useMemo(
    () => demoOrders.filter((d) => d.status === 'pending').length,
    [demoOrders],
  );

  const filteredDemoOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return demoOrders;
    return demoOrders.filter((ord) => {
      const hay = [
        ord.orderId,
        ord.customerName,
        ord.customerPhone,
        ord.customerEmail || '',
        ord.planSnapshot.name,
        ord.customerTrxNote || '',
        ord.paymentRef || '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [demoOrders, searchTerm]);

  const openDemoActionModal = (order: DemoPackageOrderRecord, mode: 'confirm' | 'cancel') => {
    setDemoActionModal({ order, mode });
    setDemoActionNote('');
    setDemoLinkTenantId(order.linkedTenantId || '');
    setDemoActionError(null);
  };

  const handleSubmitDemoAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!demoActionModal || !user?.uid || !user?.email) return;
    setSubmittingDemoAction(true);
    setDemoActionError(null);
    try {
      if (demoActionModal.mode === 'confirm') {
        const res = await confirmDemoOrderAdminTx(db, {
          orderId: demoActionModal.order.orderId,
          adminNote: demoActionNote || 'সুপার অ্যাডমিন কর্তৃক নিশ্চিত',
          actorUid: user.uid,
          actorEmail: user.email,
          creditToTenantId: demoLinkTenantId || null,
        });
        void logAdminAudit(db, {
          action: 'demo_order_confirm',
          category: 'billing',
          targetType: 'demo_order',
          targetId: demoActionModal.order.orderId,
          targetLabel: `${demoActionModal.order.customerName} (${demoActionModal.order.customerPhone})`,
          details: `ডেমো কল অর্ডার নিশ্চিত (${demoActionModal.order.planSnapshot.name} · ${formatBnBdt(demoActionModal.order.amountBdt)}${res.creditedMinutes > 0 ? ` · ${formatBnNumber(res.creditedMinutes)} মিনিট ক্রেডিট → ${res.linkedTenantName || demoLinkTenantId}` : ''})`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      } else {
        await cancelDemoOrderAdminTx(db, {
          orderId: demoActionModal.order.orderId,
          adminNote: demoActionNote,
          actorUid: user.uid,
          actorEmail: user.email,
        });
        void logAdminAudit(db, {
          action: 'demo_order_cancel',
          category: 'billing',
          targetType: 'demo_order',
          targetId: demoActionModal.order.orderId,
          targetLabel: `${demoActionModal.order.customerName} (${demoActionModal.order.customerPhone})`,
          details: `ডেমো কল অর্ডার বাতিল (${demoActionNote.trim()})`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      setDemoActionModal(null);
      setDemoActionNote('');
      setDemoLinkTenantId('');
    } catch (err) {
      setDemoActionError(
        err instanceof Error ? err.message : 'অর্ডার আপডেট করা যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setSubmittingDemoAction(false);
    }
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

  // Subscribe to PayVerify private configuration for One Status Model wording
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'privatePayverify'),
      (snap) => {
        setPrivatePayverify(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
      },
      () => setPrivatePayverify(null),
    );
    return () => unsub();
  }, []);

  const payVerifyStatusMeta = useMemo(
    () =>
      resolvePayVerifyStatusMeta({
        enabled: privatePayverify?.enabled === true,
        storeId:
          typeof privatePayverify?.storeId === 'string' ? privatePayverify.storeId : '',
        storeKey:
          typeof privatePayverify?.storeKey === 'string' ? privatePayverify.storeKey : '',
        webhookSecret:
          typeof privatePayverify?.webhookSecret === 'string'
            ? privatePayverify.webhookSecret
            : '',
      }),
    [privatePayverify],
  );

  // Subscribe to all billingOrders via collectionGroup (with per-tenant fallback)
  useEffect(() => {
    let active = true;
    setLoadingOrders(true);
    setOrdersError(null);

    const cgQuery = query(collectionGroup(db, 'billingOrders'), limit(500));
    const unsub = onSnapshot(
      cgQuery,
      (snap) => {
        if (!active) return;
        const parsedList: BillingOrderRecord[] = [];
        for (const d of snap.docs) {
          const parentCol = d.ref.parent.parent?.parent?.id;
          const parentTid = parentCol === 'tenants' ? d.ref.parent.parent?.id : undefined;
          if (!parentTid) continue;
          const parsed = parseOrderDoc(d.id, d.data() as Record<string, unknown>, parentTid);
          if (parsed) parsedList.push(parsed);
        }
        parsedList.sort((a, b) => getOrderTimestampMs(b) - getOrderTimestampMs(a));
        setOrders(parsedList);
        setLoadingOrders(false);
      },
      async () => {
        try {
          const ids = tenantIdsKey ? tenantIdsKey.split(',').filter(Boolean) : [];
          const batches = await Promise.all(
            ids.slice(0, 40).map(async (tid) => {
              const snap = await getDocs(
                query(collection(db, 'tenants', tid, 'billingOrders'), limit(40)),
              );
              return snap.docs
                .map((d) => parseOrderDoc(d.id, d.data() as Record<string, unknown>, tid))
                .filter((item): item is BillingOrderRecord => item !== null);
            }),
          );
          if (!active) return;
          const merged = batches
            .flat()
            .sort((a, b) => getOrderTimestampMs(b) - getOrderTimestampMs(a))
            .slice(0, 200);
          setOrders(merged);
          setLoadingOrders(false);
        } catch {
          if (!active) return;
          setOrdersError('রিচার্জ অর্ডার তালিকা লোড করা যায়নি। Firestore rules যাচাই করুন।');
          setOrders([]);
          setLoadingOrders(false);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [tenantIdsKey, reloadNonce]);

  // Subscribe to billingAudit ledger
  useEffect(() => {
    setLoadingAudits(true);
    const auditQuery = query(
      collection(db, 'billingAudit'),
      orderBy('createdAt', 'desc'),
      limit(60),
    );
    const unsub = onSnapshot(
      auditQuery,
      (snap) => {
        const list: BillingAuditRecord[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillingAuditRecord, 'id'>),
          }))
          .sort((a, b) => getAuditTimestampMs(b) - getAuditTimestampMs(a));
        setAudits(list);
        setLoadingAudits(false);
      },
      () => {
        setAudits([]);
        setLoadingAudits(false);
      },
    );
    return () => unsub();
  }, []);

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: orders.length,
      pending: 0,
      paid: 0,
      'manual-approved': 0,
      refunded: 0,
      expired: 0,
      rejected: 0,
      failed: 0,
    };
    for (const o of orders) {
      if (o.status in counts) {
        counts[o.status as BillingOrderStatus] += 1;
      }
    }
    return counts;
  }, [orders]);

  const revenueSummary = useMemo(() => computeAdminRevenueSummary(orders), [orders]);

  const duplicatePendingStats = useMemo(() => {
    const groupCounts = new Map<string, number>();
    for (const o of orders) {
      if (o.status !== 'pending') continue;
      const key = `${o.tenantId}|${o.planId}|${o.amountBdt}`;
      groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
    }
    const duplicateKeys = new Set<string>();
    for (const [k, count] of groupCounts.entries()) {
      if (count > 1) duplicateKeys.add(k);
    }
    return { groupCounts, duplicateKeys };
  }, [orders]);

  const reconciliation = useMemo(() => {
    let creditedExpectedMinutes = 0;
    let creditedActualMinutes = 0;
    let mismatchedCount = 0;
    let stalePendingCount = 0;
    const oneHourAgo = Date.now() - 3600_000;

    for (const o of orders) {
      if (o.status === 'paid' || o.status === 'manual-approved') {
        const expected = o.planSnapshot?.totalMinutes || o.planSnapshot?.minutes || 0;
        const actual = o.creditedMinutes || 0;
        creditedExpectedMinutes += expected;
        creditedActualMinutes += actual;
        if (expected > 0 && actual !== expected) {
          mismatchedCount += 1;
        }
      } else if (o.status === 'pending') {
        const ts = getOrderTimestampMs(o);
        if (ts > 0 && ts < oneHourAgo) {
          stalePendingCount += 1;
        }
      }
    }
    return {
      creditedExpectedMinutes,
      creditedActualMinutes,
      minuteDelta: creditedActualMinutes - creditedExpectedMinutes,
      mismatchedCount,
      stalePendingCount,
    };
  }, [orders]);

  const handleExportBillingCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '').replace(/\r?\n/g, ' ');
      return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = [
      'Order ID',
      'Tenant ID',
      'Business Name',
      'Plan',
      'Amount BDT',
      'Expected Minutes',
      'Credited Minutes',
      'Status',
      'Payment Ref',
      'Trx Note',
      'Created At',
    ];
    const rows = filteredOrders.map((o) => {
      const tenant = tenantMap.get(o.tenantId);
      return [
        o.orderId,
        o.tenantId,
        o.tenantName || tenant?.businessName || '',
        o.planSnapshot.name,
        o.amountBdt,
        o.planSnapshot.totalMinutes,
        o.creditedMinutes,
        o.status,
        o.paymentRef || '',
        o.tenantTrxNote || '',
        parseDateValue(o.createdAt)?.toISOString() || '',
      ]
        .map(esc)
        .join(',');
    });
    downloadCsvFile(
      `xona-billing-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      `\uFEFF${headers.join(',')}\n${rows.join('\n')}`,
    );
  };

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((ord) => {
      if (statusFilter !== 'all' && ord.status !== statusFilter) return false;
      if (!q) return true;
      const tenant = tenantMap.get(ord.tenantId);
      const businessName = (ord.tenantName || tenant?.businessName || '').toLowerCase();
      const email = (ord.createdByEmail || tenant?.ownerEmail || '').toLowerCase();
      const trx = (ord.tenantTrxNote || '').toLowerCase();
      const ref = (ord.paymentRef || '').toLowerCase();
      return (
        ord.orderId.toLowerCase().includes(q) ||
        businessName.includes(q) ||
        email.includes(q) ||
        trx.includes(q) ||
        ref.includes(q)
      );
    });
  }, [orders, searchTerm, statusFilter, tenantMap]);

  const selectedAdjustTenant = useMemo(
    () => tenants.find((t) => t.tenantId === adjustTenantId) ?? null,
    [tenants, adjustTenantId],
  );

  const parsedAdjustMinutes = Math.max(0, Math.round(Number(adjustMinutes) || 0));
  const currentTenantBalance = Math.max(0, Number(selectedAdjustTenant?.minutesBalance) || 0);
  const previewAfterBalance =
    adjustMode === 'grant'
      ? currentTenantBalance + parsedAdjustMinutes
      : currentTenantBalance - parsedAdjustMinutes;

  const openReviewModal = (order: BillingOrderRecord, mode: 'approve' | 'reject') => {
    if (loadingOrders) return;
    setReviewAction({ order, mode });
    setReviewNote(
      mode === 'approve' && order.tenantTrxNote
        ? `ম্যানুয়াল ভেরিফাই (${order.tenantTrxNote})`
        : '',
    );
    setApproveConfirmed(false);
    setReviewError(null);
  };

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewAction || !user?.uid || !user?.email || loadingOrders) return;

    setReviewError(null);
    if (reviewAction.mode === 'approve' && !approveConfirmed) {
      setReviewError('পেমেন্ট ও TrxID যাচাই করে চেকবক্সে টিক দিন।');
      return;
    }
    const cleanNote = reviewNote.trim();
    if (cleanNote.length < 3) {
      setReviewError('কমপক্ষে ৩ অক্ষরের নোট বা কারণ লিখুন।');
      return;
    }

    setSubmittingReview(true);
    try {
      if (reviewAction.mode === 'approve') {
        await manualApproveOrderTx(db, {
          tenantId: reviewAction.order.tenantId,
          orderId: reviewAction.order.orderId,
          manualNote: cleanNote,
          actorUid: user.uid,
          actorEmail: user.email,
        });
        void logAdminAudit(db, {
          action: 'billing_order_approve',
          category: 'billing',
          targetType: 'order',
          targetId: reviewAction.order.orderId,
          targetLabel: reviewAction.order.tenantName || reviewAction.order.tenantId,
          details: `অর্ডার ${reviewAction.order.orderId} ম্যানুয়াল অনুমোদন (${formatBnBdt(reviewAction.order.amountBdt)} · নোট: ${cleanNote})`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      } else {
        await manualRejectOrderTx(db, {
          tenantId: reviewAction.order.tenantId,
          orderId: reviewAction.order.orderId,
          manualNote: cleanNote,
          actorUid: user.uid,
          actorEmail: user.email,
        });
        void logAdminAudit(db, {
          action: 'billing_order_reject',
          category: 'billing',
          targetType: 'order',
          targetId: reviewAction.order.orderId,
          targetLabel: reviewAction.order.tenantName || reviewAction.order.tenantId,
          details: `অর্ডার ${reviewAction.order.orderId} প্রত্যাখ্যান (কারণ: ${cleanNote})`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      setReviewAction(null);
      setReviewNote('');
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : 'অর্ডার আপডেট করা যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setSubmittingReview(false);
    }
  };

  const openRefundModal = (order: BillingOrderRecord) => {
    if (loadingOrders) return;
    setRefundOrder(order);
    setRefundReason('');
    setRefundDeductMinutes(true);
    setRefundError(null);
  };

  const handleConfirmRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundOrder || !user?.uid || !user?.email || loadingOrders) return;

    setRefundError(null);
    const cleanReason = refundReason.trim();
    if (cleanReason.length < 3) {
      setRefundError('রিফান্ডের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
      return;
    }

    setSubmittingRefund(true);
    try {
      await manualRefundOrderTx(db, {
        tenantId: refundOrder.tenantId,
        orderId: refundOrder.orderId,
        reason: cleanReason,
        deductMinutes: refundDeductMinutes,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      void logAdminAudit(db, {
        action: 'billing_order_refund',
        category: 'billing',
        targetType: 'order',
        targetId: refundOrder.orderId,
        targetLabel: refundOrder.tenantName || refundOrder.tenantId,
        details: `অর্ডার ${refundOrder.orderId} রিফান্ড (${formatBnBdt(refundOrder.amountBdt)} · মিনিট কর্তন: ${refundDeductMinutes ? 'হ্যাঁ' : 'না'} · কারণ: ${cleanReason})`,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      setRefundOrder(null);
      setRefundReason('');
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setRefundError(
        err instanceof Error ? err.message : 'রিফান্ড সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setSubmittingRefund(false);
    }
  };

  const handleManualBalanceAdjust = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid || !user?.email) return;

    setAdjustError(null);
    setAdjustSuccess(null);

    if (!selectedAdjustTenant) {
      setAdjustError('প্রথমে তালিকা থেকে নির্দিষ্ট ব্যবসা নির্বাচন করুন।');
      return;
    }
    if (!adjustMode) {
      setAdjustError('মিনিট যোগ অথবা কর্তন — ধরন নির্বাচন করুন।');
      return;
    }
    if (parsedAdjustMinutes <= 0) {
      setAdjustError('সঠিক মিনিটের সংখ্যা (১ বা তার বেশি) লিখুন।');
      return;
    }
    if (adjustMode === 'deduct' && parsedAdjustMinutes > currentTenantBalance) {
      setAdjustError(
        `বর্তমান ব্যালান্সের (${formatBnNumber(currentTenantBalance)} মিনিট) চেয়ে বেশি কর্তন করা যাবে না।`,
      );
      return;
    }
    if (adjustReason.trim().length < 3) {
      setAdjustError('ব্যালান্স পরিবর্তনের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
      return;
    }

    setPendingAdjustConfirm({
      tenant: selectedAdjustTenant,
      mode: adjustMode,
      minutes: parsedAdjustMinutes,
      reason: adjustReason.trim(),
      balanceBefore: currentTenantBalance,
      balanceAfter: previewAfterBalance,
    });
  };

  const executeConfirmedBalanceAdjust = async () => {
    if (!pendingAdjustConfirm || !user?.uid || !user?.email) return;
    setAdjustingBalance(true);
    setAdjustError(null);
    try {
      const res = await manualAdjustTenantMinutesTx(db, {
        tenantId: pendingAdjustConfirm.tenant.tenantId,
        mode: pendingAdjustConfirm.mode,
        minutes: pendingAdjustConfirm.minutes,
        reason: pendingAdjustConfirm.reason,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      void logAdminAudit(db, {
        action: 'manual_minute_adjust',
        category: 'billing',
        targetType: 'tenant',
        targetId: pendingAdjustConfirm.tenant.tenantId,
        targetLabel: pendingAdjustConfirm.tenant.businessName,
        details: `${pendingAdjustConfirm.mode === 'grant' ? 'মিনিট যোগ' : 'মিনিট কর্তন'}: ${formatBnNumber(pendingAdjustConfirm.minutes)} মিনিট (${formatBnNumber(res.balanceBefore)} → ${formatBnNumber(res.balanceAfter)} মিনিট) · কারণ: ${pendingAdjustConfirm.reason}`,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      setAdjustMinutes('');
      setAdjustReason('');
      setAdjustTenantId('');
      setAdjustMode('');
      setPendingAdjustConfirm(null);
      setAdjustDrawerOpen(false);
      setAdjustSuccess(
        `ম্যানুয়াল সমন্বয় সম্পন্ন: ${pendingAdjustConfirm.tenant.businessName} (${formatBnNumber(res.balanceBefore)} → ${formatBnNumber(res.balanceAfter)} মিনিট)`,
      );
    } catch (err) {
      setAdjustError(
        err instanceof Error ? err.message : 'ব্যালান্স পরিবর্তন করা যায়নি।',
      );
      setPendingAdjustConfirm(null);
    } finally {
      setAdjustingBalance(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
            মোট অর্ডার: {formatBnNumber(orders.length)}টি · অপেক্ষমাণ: {formatBnNumber(statusCounts.pending)}টি · রিফান্ড: {formatBnNumber(statusCounts.refunded)}টি
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            রিচার্জ অর্ডার ও মিনিট নিয়ন্ত্রণ
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
              strokeWidth={1.8}
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="XN-xxxxxx, ব্যবসা বা TrxID খুঁজুন..."
              className="xona-input pl-10 py-2.5 text-sm"
            />
          </div>
          <button
            type="button"
            disabled={loadingOrders || filteredOrders.length === 0}
            onClick={handleExportBillingCsv}
            className="xona-btn-secondary px-4 py-2.5 text-xs font-semibold shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV এক্সপোর্ট</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAdjustTenantId('');
              setAdjustMode('');
              setAdjustMinutes('');
              setAdjustReason('');
              setAdjustError(null);
              setAdjustDrawerOpen(true);
            }}
            className="xona-btn-primary px-4 py-2.5 text-xs font-semibold shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>মিনিট সমন্বয়</span>
          </button>
        </div>
      </div>

      {adjustSuccess && (
        <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB]">
          <span className="inline-flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0" />
            <span>{adjustSuccess}</span>
          </span>
          <button
            type="button"
            aria-label="বার্তা বন্ধ করুন"
            onClick={() => setAdjustSuccess(null)}
            className="cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Payment Reconciliation Strip (honest pending & mismatch reporting) */}
      <div className="xona-glass p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {loadingOrders ? (
            <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
          ) : reconciliation.mismatchedCount === 0 &&
            revenueSummary.pendingOrdersCount === 0 &&
            reconciliation.stalePendingCount === 0 ? (
            <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0" />
          ) : (
            <ShieldAlert
              className={`h-4 w-4 shrink-0 ${
                reconciliation.mismatchedCount > 0 ? 'text-[#E4572E]' : 'text-[#E9A426]'
              }`}
            />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                পেমেন্ট রিকনসিলিয়েশন স্ট্যাটাস
              </p>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                  payVerifyStatusMeta.state === 'active'
                    ? 'border-[#2FBF71]/35 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
                    : payVerifyStatusMeta.state === 'configured'
                      ? 'border-[#E9A426]/40 bg-[#E9A426]/12 text-[#9B6306] dark:text-[#F6CB73]'
                      : 'border-[#0E6B5C]/20 bg-[#0E6B5C]/5 text-[#4C7169] dark:text-[#B9CFC9]'
                }`}
              >
                PayVerify: {payVerifyStatusMeta.labelBn}
              </span>
            </div>
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits mt-0.5">
              {loadingOrders
                ? 'অর্ডার ও ক্রেডিট হিসাব লোড হচ্ছে...'
                : `প্রত্যাশিত ক্রেডিট: ${formatBnNumber(reconciliation.creditedExpectedMinutes)} মিনিট · প্রকৃত ক্রেডিট: ${formatBnNumber(reconciliation.creditedActualMinutes)} মিনিট · অমিল: ${formatBnNumber(reconciliation.mismatchedCount)}টি · অপেক্ষমাণ: ${formatBnNumber(revenueSummary.pendingOrdersCount)}টি (১ ঘণ্টার বেশি: ${formatBnNumber(reconciliation.stalePendingCount)}টি)`}
            </p>
          </div>
        </div>
        <span
          className={`text-xs font-semibold xona-digits ${
            loadingOrders
              ? 'text-[#4C7169] dark:text-[#B9CFC9]'
              : reconciliation.mismatchedCount > 0
                ? 'text-[#E4572E]'
                : revenueSummary.pendingOrdersCount > 0
                  ? 'text-[#B87B0E] dark:text-[#E9A426]'
                  : 'text-[#2FBF71]'
          }`}
        >
          {loadingOrders
            ? 'যাচাই হচ্ছে...'
            : reconciliation.mismatchedCount > 0
              ? `${formatBnNumber(reconciliation.mismatchedCount)}টি অর্ডার অমিল — যাচাই প্রয়োজন`
              : revenueSummary.pendingOrdersCount > 0
                ? `${formatBnNumber(revenueSummary.pendingOrdersCount)}টি অপেক্ষমাণ অর্ডার যাচাই বাকি`
                : 'সব অর্ডার মিল ও নিষ্পন্ন'}
        </span>
      </div>

      {/* Revenue Summary Strip (A4) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Banknote className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>নিট আয়</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
            {formatBnBdt(revenueSummary.netRevenueBdt)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#2FBF71] font-semibold xona-digits">
            অনুমোদিত: {formatBnNumber(revenueSummary.creditedOrdersCount)}টি অর্ডার
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Wallet className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>বিক্রিত মিনিট</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
            {formatBnNumber(revenueSummary.minutesSoldTotal)} মিনিট
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            অটো: {formatBnNumber(revenueSummary.paidOrdersCount)} · ম্যানুয়াল: {formatBnNumber(revenueSummary.manualApprovedCount)}
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#E9A426]" />
            <span>অপেক্ষমাণ অর্ডার</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#E9A426] xona-digits tabular-nums">
            {formatBnBdt(revenueSummary.pendingAmountBdt)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {formatBnNumber(revenueSummary.pendingOrdersCount)}টি যাচাই বাকি
          </p>
        </div>

        <div className="xona-glass p-4">
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
            <RotateCcw className="h-3.5 w-3.5 text-[#E4572E]" />
            <span>রিফান্ড হিসাব</span>
          </p>
          <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
            {formatBnBdt(revenueSummary.refundedRevenueBdt)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {formatBnNumber(revenueSummary.refundedOrdersCount)}টি · কর্তিত {formatBnNumber(revenueSummary.minutesRefundedTotal)} মিনিট
          </p>
        </div>
      </div>

      {/* Canonical Active Packages Persistence Verification Bar */}
      <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#0A2E27]/65 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
          <p className="text-[#2C4E47] dark:text-[#B9CFC9] xona-digits">
            ক্যানোনিকাল <span className="font-mono">plans</span> কালেকশনে সক্রিয় প্যাকেজ:{' '}
            <strong className="text-[#06231E] dark:text-[#FAF6F0]">
              {plansLoaded ? `${formatBnNumber(activePlans.length)}টি` : 'যাচাই হচ্ছে...'}
            </strong>
            {plansLoaded && activePlans.length > 0
              ? ` (${activePlans.map((p) => `${p.name} ${formatBnBdt(p.priceBdt)}`).join(' · ')})`
              : ''}
          </p>
        </div>
        {onNavigateTab && (
          <button
            type="button"
            onClick={() => onNavigateTab('plans')}
            className="inline-flex items-center gap-1 font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer shrink-0"
          >
            <span>প্যাকেজ এডিটর</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Full-width Orders Approval Queue First */}
      <div className="space-y-6">
        {/* ORDERS ROOM */}
        <section className="space-y-4">
          {/* Stream Switcher: Merchant Recharge Orders vs Landing Demo Call Orders */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 pb-3">
            <button
              type="button"
              onClick={() => setOrderStreamTab('merchant')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold border transition-colors cursor-pointer ${
                orderStreamTab === 'merchant'
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#274640] dark:text-[#D4ECE6] hover:border-[#0E6B5C]/45'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" />
              <span>মার্চেন্ট রিচার্জ অর্ডার</span>
              <span className="text-[11px] opacity-85 xona-digits tabular-nums">
                ({formatBnNumber(orders.length)})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setOrderStreamTab('demo')}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold border transition-colors cursor-pointer ${
                orderStreamTab === 'demo'
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#274640] dark:text-[#D4ECE6] hover:border-[#0E6B5C]/45'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>ডেমো কল অর্ডার</span>
              <span className="text-[11px] opacity-85 xona-digits tabular-nums">
                ({formatBnNumber(demoOrders.length)})
              </span>
              {pendingDemoOrderCount > 0 && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-[#E4572E] text-white xona-digits">
                  {formatBnNumber(pendingDemoOrderCount)} অপেক্ষমাণ
                </span>
              )}
            </button>
          </div>

          {orderStreamTab === 'demo' ? (
            <div className="space-y-3">
              {demoOrdersError && (
                <div className="rounded-2xl border border-[#E4572E]/35 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#E4572E]">
                  {demoOrdersError}
                </div>
              )}

              {loadingDemoOrders ? (
                <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                  <span>ডেমো কল অর্ডার লোড হচ্ছে...</span>
                </div>
              ) : filteredDemoOrders.length === 0 ? (
                <div className="xona-glass p-10 text-center space-y-2.5">
                  <Sparkles
                    className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/60"
                    strokeWidth={1.6}
                  />
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {searchTerm
                      ? 'এই অনুসন্ধানে কোনো ডেমো কল অর্ডার পাওয়া যায়নি'
                      : 'এখনো কোনো ডেমো কল অর্ডার আসেনি'}
                  </h2>
                  <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                    ল্যান্ডিং পেজের লাইভ ডেমো কলের ভেতরে কোনো ভিজিটর প্যাকেজ অর্ডার করলে এখানে ট্রান্সক্রিপ্টসহ সরাসরি দেখা যাবে।
                  </p>
                </div>
              ) : (
                filteredDemoOrders.map((ord) => {
                  const statusMeta = getDemoOrderStatusMeta(ord.status);
                  const isExpanded = expandedDemoTranscriptId === ord.id;
                  const linkedTenant = ord.linkedTenantId
                    ? tenantMap.get(ord.linkedTenantId)
                    : undefined;
                  return (
                    <article
                      key={ord.id}
                      className="xona-glass p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                              {ord.orderId}
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-bold border ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-semibold border ${
                                ord.source === 'landing-chat'
                                  ? 'bg-[#2FBF71]/14 text-[#146C3B] dark:text-[#7CE8AB] border-[#2FBF71]/35'
                                  : 'bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/30 text-[#0E6B5C] dark:text-[#8CE7D1] border-[#0E6B5C]/25'
                              }`}
                            >
                              {ord.source === 'landing-chat' ? 'ল্যান্ডিং চ্যাট (landing-chat)' : 'ডেমো কল (landing-demo-call)'}
                            </span>
                          </div>
                          <div className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                            {ord.planSnapshot.name}{' '}
                            <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                              · {formatBnNumber(ord.planSnapshot.totalMinutes)} মিনিট
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#355952] dark:text-[#C5DFD8]">
                            <span className="font-semibold">{ord.customerName}</span>
                            <span className="inline-flex items-center gap-1 font-mono">
                              <Phone className="h-3 w-3 text-[#0E6B5C] dark:text-[#E9A426]" />
                              {ord.customerPhone}
                            </span>
                            {ord.customerEmail && (
                              <span className="inline-flex items-center gap-1">
                                <Mail className="h-3 w-3 text-[#0E6B5C] dark:text-[#E9A426]" />
                                {ord.customerEmail}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-lg font-extrabold text-[#06231E] dark:text-[#E9A426] xona-digits">
                            {formatBnBdt(ord.amountBdt)}
                          </div>
                          <div className="text-[11px] text-[#4C7169] dark:text-[#9EC7BE]">
                            {formatBnDateTime(ord.createdAt)}
                          </div>
                        </div>
                      </div>

                      {/* Payment & Admin Metadata */}
                      {(ord.customerTrxNote ||
                        ord.paymentRef ||
                        ord.creditedMinutes > 0 ||
                        ord.adminNote) && (
                        <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3.5 py-2.5 text-xs space-y-1">
                          {ord.customerTrxNote && (
                            <p className="text-[#274640] dark:text-[#D4ECE6]">
                              ভিজিটর TrxID নোট:{' '}
                              <span className="font-mono font-bold">{ord.customerTrxNote}</span>
                              {!ord.paymentVerified && (
                                <span className="ml-1.5 text-[11px] text-[#B86A08] dark:text-[#F6CB73]">
                                  (অযাচাইকৃত)
                                </span>
                              )}
                            </p>
                          )}
                          {ord.paymentRef && (
                            <p className="text-[#146C3B] dark:text-[#7CE8AB]">
                              যাচাইকৃত পেমেন্ট রেফ:{' '}
                              <span className="font-mono font-bold">{ord.paymentRef}</span>
                            </p>
                          )}
                          {ord.creditedMinutes > 0 && (
                            <p className="text-[#0E6B5C] dark:text-[#7CE8AB] font-semibold">
                              ক্রেডিট সম্পন্ন: {formatBnNumber(ord.creditedMinutes)} মিনিট
                              {linkedTenant ? ` → ${linkedTenant.businessName}` : ''}
                            </p>
                          )}
                          {ord.adminNote && (
                            <p className="text-[#4C7169] dark:text-[#B9CFC9]">
                              অ্যাডমিন নোট: {ord.adminNote}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Attached Call Summary & Expandable Transcript */}
                      {(ord.summary || ord.transcript) && (
                        <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/50 dark:bg-[#06231E]/40 px-3.5 py-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                              <FileText className="h-3.5 w-3.5" />
                              কলের সারসংক্ষেপ ও ট্রান্সক্রিপ্ট
                            </span>
                            {ord.transcript && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDemoTranscriptId(isExpanded ? null : ord.id)
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#8CE7D1] hover:underline cursor-pointer"
                              >
                                {isExpanded ? (
                                  <>
                                    <span>ট্রান্সক্রিপ্ট লুকান</span>
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  </>
                                ) : (
                                  <>
                                    <span>পুরো ট্রান্সক্রিপ্ট দেখুন</span>
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                          {ord.summary && (
                            <p className="text-xs text-[#274640] dark:text-[#D4ECE6] leading-relaxed">
                              {ord.summary}
                            </p>
                          )}
                          {isExpanded && ord.transcript && (
                            <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#06231E]/90 text-[#E6F4F0] p-3 text-[11.5px] leading-relaxed font-sans border border-white/10">
                              {ord.transcript}
                            </pre>
                          )}
                        </div>
                      )}

                      {/* Super Admin Confirm / Cancel Actions */}
                      {(ord.status === 'pending' || ord.status === 'paid') && (
                        <div className="pt-1 flex flex-wrap items-center justify-end gap-2">
                          {ord.status === 'pending' && (
                            <button
                              type="button"
                              onClick={() => openDemoActionModal(ord, 'cancel')}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4572E]/35 px-3.5 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 transition-colors cursor-pointer"
                            >
                              <XCircle className="h-3.5 w-3.5" strokeWidth={2} />
                              <span>বাতিল করুন</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openDemoActionModal(ord, 'confirm')}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] hover:bg-[#138572] text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>নিশ্চিত করুন</span>
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          ) : (
            <>
              {/* Status Filter Ribbon */}
              <div className="flex flex-wrap gap-2">
                {STATUS_FILTERS.map((flt) => {
                  const active = statusFilter === flt.id;
                  return (
                    <button
                      key={flt.id}
                      type="button"
                      onClick={() => setStatusFilter(flt.id)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                        active
                      ? 'border-[#E9A426] bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                      : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                  }`}
                >
                  <span>{flt.label}</span>
                  <span className="text-[11px] opacity-80 xona-digits tabular-nums">
                    ({formatBnNumber(statusCounts[flt.id])})
                  </span>
                </button>
              );
            })}
          </div>

          {ordersError && (
            <div className="rounded-2xl border border-[#E4572E]/35 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#E4572E]">
              {ordersError}
            </div>
          )}

          {duplicatePendingStats.duplicateKeys.size > 0 && (
            <div
              role="alert"
              className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3 flex items-start gap-2.5 text-xs text-[#7D4F07] dark:text-[#F6D383]"
            >
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" />
              <div>
                <p className="font-bold">
                  সতর্কতা: একই ব্যবসা, প্যাকেজ ও অঙ্কের একাধিক অপেক্ষমাণ (pending) অর্ডার শনাক্ত হয়েছে
                </p>
                <p className="mt-0.5 opacity-90">
                  ভুলবশত ডাবল মিনিট ক্রেডিট এড়াতে ম্যানুয়াল অনুমোদনের আগে TrxID, প্রেরকের নম্বর ও মাধ্যম মিলিয়ে অতিরিক্ত ডুপ্লিকেট অর্ডার প্রত্যাখ্যান করুন।
                </p>
              </div>
            </div>
          )}

          {loadingOrders ? (
            <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>অর্ডার তালিকা লোড হচ্ছে...</span>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="xona-glass p-10 text-center space-y-2.5">
              <CreditCard
                className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/60"
                strokeWidth={1.6}
              />
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {searchTerm || statusFilter !== 'all'
                  ? 'এই ফিল্টারে কোনো অর্ডার পাওয়া যায়নি'
                  : 'এখনো কোনো রিচার্জ অর্ডার তৈরি হয়নি'}
              </h2>
              <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                কোনো ব্যবসা বিলিং ট্যাব থেকে মিনিট প্যাকেজ অর্ডার করলে এখানে সরাসরি দেখা যাবে।
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((ord) => {
                const tenant = tenantMap.get(ord.tenantId);
                const businessName = ord.tenantName || tenant?.businessName || 'ব্যবসা';
                const ownerEmail = ord.createdByEmail || tenant?.ownerEmail || '';
                const meta = getOrderStatusMeta(ord.status);
                const dupKey = `${ord.tenantId}|${ord.planId}|${ord.amountBdt}`;
                const duplicateCount =
                  ord.status === 'pending' ? duplicatePendingStats.groupCounts.get(dupKey) || 0 : 0;
                const isDuplicatePending = duplicateCount > 1;
                const statusDotClass =
                  meta.tone === 'emerald'
                    ? 'bg-[#2FBF71]'
                    : meta.tone === 'amber'
                      ? 'bg-[#E9A426]'
                      : meta.tone === 'crimson'
                        ? 'bg-[#E4572E]'
                        : 'bg-[#6D8B84]';
                const statusTextClass =
                  meta.tone === 'emerald'
                    ? 'text-[#2FBF71]'
                    : meta.tone === 'amber'
                      ? 'text-[#D99117] dark:text-[#E9A426]'
                      : meta.tone === 'crimson'
                        ? 'text-[#E4572E]'
                        : 'text-[#5A7B74] dark:text-[#B9CFC9]';

                return (
                  <article
                    key={`${ord.tenantId}_${ord.orderId}`}
                    className={`xona-glass p-5 space-y-3.5 ${
                      isDuplicatePending ? 'ring-1 ring-[#E9A426]/65' : ''
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-[#0E6B5C] dark:text-[#E9A426] tracking-wide">
                            {ord.orderId}
                          </span>
                          <span aria-hidden="true" className="text-[#4C7169]">·</span>
                          <span className={`inline-flex items-center gap-1.5 font-semibold ${statusTextClass}`}>
                            <span className={`h-2 w-2 rounded-full ${statusDotClass}`} />
                            <span>{meta.label}</span>
                          </span>
                          {(ord.isManual ||
                            ord.status === 'manual-approved' ||
                            ord.status === 'rejected' ||
                            ord.status === 'refunded') && (
                            <span className="text-[11px] font-semibold text-[#D99117] dark:text-[#E9A426] border border-[#E9A426]/40 rounded-md px-1.5 py-0.5">
                              ম্যানুয়াল
                            </span>
                          )}
                          {isDuplicatePending && (
                            <span className="text-[11px] font-bold text-[#B87B0E] dark:text-[#F6D383] bg-[#E9A426]/16 border border-[#E9A426]/45 rounded-md px-1.5 py-0.5 xona-digits">
                              ডুপ্লিকেট অপেক্ষমাণ ({formatBnNumber(duplicateCount)}টি)
                            </span>
                          )}
                        </div>

                        <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {businessName}
                        </h3>
                        {ownerEmail && (
                          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                            {ownerEmail}
                          </p>
                        )}
                      </div>

                      <div className="sm:text-right shrink-0 space-y-0.5 xona-digits tabular-nums">
                        <p className="text-xl font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                          {formatBnBdt(ord.amountBdt)}
                        </p>
                        <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          {ord.planSnapshot.name} · {formatBnNumber(ord.planSnapshot.totalMinutes)} মিনিট
                        </p>
                      </div>
                    </div>

                    {/* Metadata line + explicit payment proof before manual approval */}
                    <div className="pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[#355952] dark:text-[#B9CFC9]">
                      <div className="space-y-1 xona-digits">
                        <p>অর্ডার সময়: {formatBnDateTime(ord.createdAt)}</p>
                        {ord.paidAt && <p>পরিশোধের সময়: {formatBnDateTime(ord.paidAt)}</p>}
                        {ord.refundedAt && (
                          <p className="text-[#E4572E] font-semibold">
                            রিফান্ডের সময়: {formatBnDateTime(ord.refundedAt)}
                            {(ord.refundedMinutes ?? 0) > 0
                              ? ` (কর্তিত ${formatBnNumber(ord.refundedMinutes ?? 0)} মিনিট)`
                              : ''}
                          </p>
                        )}
                        {ord.expiresAt && ord.status === 'pending' && (
                          <p>মেয়াদ শেষ: {formatBnDateTime(ord.expiresAt)}</p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <p>
                          পেমেন্ট মাধ্যম:{' '}
                          <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                            {ord.paymentMethod || 'উল্লেখ নেই'}
                          </strong>
                          {' · '}প্রেরক ওয়ালেট:{' '}
                          <strong className="font-mono text-[#06231E] dark:text-[#FAF6F0]">
                            {ord.paymentWallet || 'উল্লেখ নেই'}
                          </strong>
                        </p>
                        <p className="text-[#06231E] dark:text-[#FAF6F0]">
                          TrxID / রেফারেন্স:{' '}
                          <strong className="font-mono">
                            {ord.tenantTrxNote || ord.paymentRef || 'দেওয়া হয়নি'}
                          </strong>
                        </p>
                        {ord.paymentRef && ord.tenantTrxNote && ord.paymentRef !== ord.tenantTrxNote && (
                          <p>
                            PayVerify Ref: <span className="font-mono">{ord.paymentRef}</span>
                          </p>
                        )}
                        {ord.manualNote && (
                          <p>
                            অ্যাডমিন নোট:{' '}
                            <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                              {ord.manualNote}
                            </strong>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Pending Manual Actions */}
                    {ord.status === 'pending' && (
                      <div className="pt-2 flex flex-wrap items-center justify-end gap-2.5">
                        <button
                          type="button"
                          disabled={loadingOrders}
                          onClick={() => openReviewModal(ord, 'reject')}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4572E]/40 px-3.5 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>প্রত্যাখ্যান</span>
                        </button>
                        <button
                          type="button"
                          disabled={loadingOrders}
                          onClick={() => openReviewModal(ord, 'approve')}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-2 text-xs font-semibold hover:brightness-110 transition-all cursor-pointer xona-digits disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                          <span>
                            ম্যানুয়াল অনুমোদন ({formatBnNumber(ord.planSnapshot.totalMinutes)} মিনিট)
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Paid / Approved Refund Action */}
                    {(ord.status === 'paid' || ord.status === 'manual-approved') && (
                      <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={loadingOrders}
                          onClick={() => openRefundModal(ord)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4572E]/35 px-3.5 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>রিফান্ড প্রক্রিয়া</span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
            </>
          )}
        </section>

      </div>

      {/* Compact Audit Log Link Bar (avoids duplicating full audit log here) */}
      <section className="xona-glass px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <History className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.8} />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
              মিনিট সমন্বয় ও বিলিং অডিট
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              {loadingAudits
                ? 'অডিট সংখ্যা লোড হচ্ছে...'
                : `সর্বশেষ ${formatBnNumber(audits.length)}টি ম্যানুয়াল রেকর্ড অডিট লগে সংরক্ষিত আছে`}
            </p>
          </div>
        </div>
        {onNavigateTab && (
          <button
            type="button"
            onClick={() => onNavigateTab('audit')}
            className="xona-btn-secondary px-4 py-2 text-xs font-semibold shrink-0 cursor-pointer self-start sm:self-center"
          >
            <span>সম্পূর্ণ অডিট লগ দেখুন</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}
      </section>

      {/* Slide-over Manual Minute Adjustment Drawer (NO pre-selected business or mode) */}
      {adjustDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/65 backdrop-blur-sm"
          onClick={() => !adjustingBalance && setAdjustDrawerOpen(false)}
        >
          <form
            onSubmit={handleManualBalanceAdjust}
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-md bg-[#FAF6F0] dark:bg-[#0A2E27] border-l border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 shadow-2xl flex flex-col"
          >
            <div className="px-6 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                <div>
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    মিনিট সমন্বয়
                  </h2>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    প্রতিটি পরিবর্তনের অডিট লগ সংরক্ষিত হয়
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="ড্রয়ার বন্ধ করুন"
                onClick={() => !adjustingBalance && setAdjustDrawerOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto xona-scroll-clean p-6 space-y-4">
              {tenants.length === 0 ? (
                <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  এখনো কোনো নিবন্ধিত ব্যবসা নেই।
                </p>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="adjust-tenant-select"
                      className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      <span>ব্যবসা নির্বাচন করুন *</span>
                      {!adjustTenantId && (
                        <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                          খালি
                        </span>
                      )}
                    </label>
                    <select
                      id="adjust-tenant-select"
                      value={adjustTenantId}
                      onChange={(e) => {
                        setAdjustTenantId(e.target.value);
                        setAdjustError(null);
                      }}
                      className="xona-input text-sm"
                    >
                      <option value="">— ব্যবসা নির্বাচন করুন —</option>
                      {tenants.map((t) => (
                        <option key={t.tenantId} value={t.tenantId}>
                          {t.businessName} ({formatBnNumber(t.minutesBalance)} মিনিট)
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedAdjustTenant && (
                    <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 px-4 py-3 flex items-center justify-between text-xs">
                      <span className="text-[#4C7169] dark:text-[#B9CFC9]">বর্তমান ব্যালান্স</span>
                      <span className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(currentTenantBalance)} মিনিট
                      </span>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
                      <span>সমন্বয়ের ধরন *</span>
                      {!adjustMode && (
                        <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                          খালি
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('grant');
                          setAdjustError(null);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold border transition-colors cursor-pointer ${
                          adjustMode === 'grant'
                            ? 'border-[#2FBF71] bg-[#2FBF71]/14 text-[#146C3B] dark:text-[#5BE096]'
                            : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#4C7169] dark:text-[#B9CFC9]'
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                        <span>মিনিট যোগ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustMode('deduct');
                          setAdjustError(null);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold border transition-colors cursor-pointer ${
                          adjustMode === 'deduct'
                            ? 'border-[#E4572E] bg-[#E4572E]/14 text-[#B83914] dark:text-[#F48768]'
                            : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#4C7169] dark:text-[#B9CFC9]'
                        }`}
                      >
                        <Minus className="h-3.5 w-3.5" strokeWidth={2.2} />
                        <span>মিনিট কর্তন</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="adjust-minutes-input"
                      className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      <span>মিনিটের পরিমাণ *</span>
                      {!adjustMinutes.trim() && (
                        <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                          খালি
                        </span>
                      )}
                    </label>
                    <input
                      id="adjust-minutes-input"
                      type="number"
                      min={1}
                      max={1000000}
                      value={adjustMinutes}
                      onChange={(e) => setAdjustMinutes(e.target.value)}
                      placeholder="যেমন: ১০০"
                      className="xona-input xona-digits tabular-nums text-sm placeholder:italic"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="adjust-reason-input"
                      className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      <span>কারণ (বাধ্যতামূলক) *</span>
                      {!adjustReason.trim() && (
                        <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                          খালি
                        </span>
                      )}
                    </label>
                    <textarea
                      id="adjust-reason-input"
                      rows={3}
                      maxLength={500}
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      placeholder="যেমন: ব্যাংক ট্রান্সফারে পেমেন্ট গৃহীত / ভুল ক্রেডিট সমন্বয়"
                      className="xona-input text-sm resize-none placeholder:italic"
                    />
                  </div>

                  {parsedAdjustMinutes > 0 && selectedAdjustTenant && adjustMode && (
                    <div className="rounded-xl border border-[#E9A426]/30 bg-[#E9A426]/[0.08] px-3.5 py-2.5 text-xs flex items-center justify-between">
                      <span className="text-[#4C7169] dark:text-[#B9CFC9]">সমন্বয় পর ব্যালান্স:</span>
                      <span
                        className={`font-bold xona-digits tabular-nums ${
                          previewAfterBalance < 0
                            ? 'text-[#E4572E]'
                            : 'text-[#06231E] dark:text-[#FAF6F0]'
                        }`}
                      >
                        {formatBnNumber(currentTenantBalance)} → {formatBnNumber(previewAfterBalance)} মিনিট
                      </span>
                    </div>
                  )}

                  {adjustError && (
                    <p className="text-xs text-[#E4572E]" role="alert">
                      {adjustError}
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="px-6 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={adjustingBalance}
                onClick={() => setAdjustDrawerOpen(false)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={
                  adjustingBalance ||
                  !selectedAdjustTenant ||
                  !adjustMode ||
                  parsedAdjustMinutes <= 0 ||
                  adjustReason.trim().length < 3
                }
                className="xona-btn-primary px-5 py-2 text-xs cursor-pointer disabled:opacity-50"
              >
                <Wallet className="h-3.5 w-3.5" strokeWidth={2} />
                <span>সারাংশ ও নিশ্চিত করুন</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pending Order Manual Approve / Reject Modal */}
      {reviewAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          onClick={() => !submittingReview && setReviewAction(null)}
        >
          <form
            onSubmit={handleConfirmReview}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[22px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                  {reviewAction.order.orderId} · ম্যানুয়াল সিদ্ধান্ত
                </span>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {reviewAction.mode === 'approve'
                    ? 'অর্ডার ম্যানুয়াল অনুমোদন করুন'
                    : 'অর্ডার প্রত্যাখ্যান করুন'}
                </h3>
              </div>
              <button
                type="button"
                disabled={submittingReview}
                onClick={() => setReviewAction(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-1.5 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-3.5 text-xs space-y-1.5">
              <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                {reviewAction.order.tenantName || tenantMap.get(reviewAction.order.tenantId)?.businessName || 'ব্যবসা'}
              </p>
              <p className="text-[#355952] dark:text-[#B9CFC9] xona-digits">
                {reviewAction.order.planSnapshot.name} · {formatBnBdt(reviewAction.order.amountBdt)} ·{' '}
                {formatBnNumber(reviewAction.order.planSnapshot.totalMinutes)} মিনিট
              </p>
              <div className="pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-0.5 text-[11.5px]">
                <p>
                  মাধ্যম: <strong>{reviewAction.order.paymentMethod || 'উল্লেখ নেই'}</strong> · প্রেরক ওয়ালেট:{' '}
                  <strong className="font-mono">{reviewAction.order.paymentWallet || 'উল্লেখ নেই'}</strong>
                </p>
                <p className="font-mono text-[#0E6B5C] dark:text-[#E9A426]">
                  TrxID / Ref: {reviewAction.order.tenantTrxNote || reviewAction.order.paymentRef || 'দেওয়া হয়নি'}
                </p>
              </div>
            </div>

            {reviewAction.mode === 'approve' &&
              (duplicatePendingStats.groupCounts.get(
                `${reviewAction.order.tenantId}|${reviewAction.order.planId}|${reviewAction.order.amountBdt}`,
              ) || 0) > 1 && (
                <div className="flex items-start gap-2 rounded-xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs text-[#8F2407] dark:text-[#FCA58B]">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#E4572E]" />
                  <span>
                    সতর্কতা: এই ব্যবসার একই প্যাকেজ ও মূল্যে একাধিক অপেক্ষমাণ অর্ডার রয়েছে! ভুলবশত ডাবল ক্রেডিট এড়াতে TrxID নিশ্চিত হয়ে অনুমোদন করুন।
                  </span>
                </div>
              )}

            {reviewAction.mode === 'approve' && (
              <>
                <div className="flex items-start gap-2 rounded-xl border border-[#E9A426]/35 bg-[#E9A426]/10 px-3.5 py-2.5 text-xs text-[#6B4A08] dark:text-[#F6D383]">
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.9} />
                  <span>
                    অনুমোদন করলে সাথে সাথে ব্যবসার ব্যালান্সে{' '}
                    <strong className="xona-digits">
                      {formatBnNumber(reviewAction.order.planSnapshot.totalMinutes)} মিনিট
                    </strong>{' '}
                    একবারই ক্রেডিট হবে (ডুপ্লিকেট-নিরাপদ) এবং অডিট লগ তৈরি হবে।
                  </span>
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 bg-[#0E6B5C]/[0.04] p-3 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={approveConfirmed}
                    onChange={(e) => setApproveConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#0E6B5C] cursor-pointer shrink-0"
                  />
                  <span className="text-[#06231E] dark:text-[#FAF6F0] font-medium">
                    আমি TrxID, প্রেরক নম্বর ও টাকার পরিমাণ যাচাই করেছি এবং {formatBnNumber(reviewAction.order.planSnapshot.totalMinutes)} মিনিট ক্রেডিট করার অনুমতি দিচ্ছি।
                  </span>
                </label>
              </>
            )}

            <div>
              <label
                htmlFor="manual-review-note"
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                কারণ / ভেরিফিকেশন নোট (বাধ্যতামূলক) *
              </label>
              <textarea
                id="manual-review-note"
                rows={3}
                maxLength={500}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder={
                  reviewAction.mode === 'approve'
                    ? 'যেমন: bKash TrxID যাচাই করে ম্যানুয়ালি অনুমোদন করা হলো'
                    : 'যেমন: প্রদত্ত TrxID মেলেনি / পেমেন্ট পাওয়া যায়নি'
                }
                className="xona-input text-sm resize-none"
              />
            </div>

            {reviewError && (
              <p className="text-xs text-[#E4572E]" role="alert">
                {reviewError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submittingReview}
                onClick={() => setReviewAction(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={submittingReview || (reviewAction.mode === 'approve' && !approveConfirmed)}
                className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  reviewAction.mode === 'approve'
                    ? 'bg-[#0E6B5C] text-[#FAF6F0] hover:brightness-110'
                    : 'bg-[#E4572E] text-white hover:brightness-110'
                }`}
              >
                {submittingReview ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : reviewAction.mode === 'approve' ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                    <span>নিশ্চিত অনুমোদন</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>নিশ্চিত প্রত্যাখ্যান</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Paid / Approved Order Refund Modal (Idempotent Transaction) */}
      {refundOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          onClick={() => !submittingRefund && setRefundOrder(null)}
        >
          <form
            onSubmit={handleConfirmRefund}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[22px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="font-mono text-xs font-bold text-[#E4572E]">
                  {refundOrder.orderId} · রিফান্ড নিশ্চিতকরণ
                </span>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অর্ডার রিফান্ড করুন
                </h3>
              </div>
              <button
                type="button"
                disabled={submittingRefund}
                onClick={() => setRefundOrder(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-1.5 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                {refundOrder.tenantName ||
                  tenantMap.get(refundOrder.tenantId)?.businessName ||
                  'ব্যবসা'}
              </p>
              <p className="text-[#355952] dark:text-[#B9CFC9] xona-digits">
                {refundOrder.planSnapshot.name} · {formatBnBdt(refundOrder.amountBdt)} · ক্রেডিট:{' '}
                {formatBnNumber(
                  refundOrder.creditedMinutes || refundOrder.planSnapshot.totalMinutes,
                )}{' '}
                মিনিট
              </p>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={refundDeductMinutes}
                onChange={(e) => setRefundDeductMinutes(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#E4572E] cursor-pointer shrink-0"
              />
              <span className="text-[#274640] dark:text-[#FAF6F0]">
                অব্যবহৃত মিনিট কাস্টমারের ব্যালান্স থেকে সমন্বয়/কর্তন করুন (ব্যালান্স কখনো ০-এর নিচে যাবে না)
              </span>
            </label>

            <div>
              <label
                htmlFor="manual-refund-reason"
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                রিফান্ডের কারণ (অডিট লগে সংরক্ষিত হবে) *
              </label>
              <textarea
                id="manual-refund-reason"
                rows={3}
                maxLength={500}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="যেমন: কাস্টমারের অনুরোধে বিকাশে সম্পূর্ণ টাকা ফেরত দেওয়া হয়েছে"
                className="xona-input text-sm resize-none"
              />
            </div>

            {refundError && (
              <p className="text-xs text-[#E4572E]" role="alert">
                {refundError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submittingRefund}
                onClick={() => setRefundOrder(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={submittingRefund}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] text-white px-5 py-2 text-xs font-bold hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                {submittingRefund ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    <span>রিফান্ড হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>রিফান্ড নিশ্চিত করুন</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* LANDING DEMO ORDER CONFIRM / CANCEL MODAL */}
      {demoActionModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
        >
          <form
            onSubmit={handleSubmitDemoAction}
            className="w-full max-w-md rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {demoActionModal.mode === 'confirm'
                    ? 'ডেমো কল অর্ডার নিশ্চিত করুন'
                    : 'ডেমো কল অর্ডার বাতিল করুন'}
                </h3>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                  {demoActionModal.order.orderId} · {demoActionModal.order.planSnapshot.name} (
                  {formatBnBdt(demoActionModal.order.amountBdt)}) · {demoActionModal.order.customerName} (
                  {demoActionModal.order.customerPhone})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDemoActionModal(null)}
                className="rounded-lg p-1 text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {demoActionModal.mode === 'confirm' && (
              <div>
                <label
                  htmlFor="demo-link-tenant"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  নিবন্ধিত ব্যবসার অ্যাকাউন্টে মিনিট ক্রেডিট করুন (ঐচ্ছিক)
                </label>
                <select
                  id="demo-link-tenant"
                  value={demoLinkTenantId}
                  onChange={(e) => setDemoLinkTenantId(e.target.value)}
                  className="xona-input text-sm"
                >
                  <option value="">এখনই মিনিট ক্রেডিট না করে শুধু অর্ডার নিশ্চিত করুন</option>
                  {tenants.map((t) => (
                    <option key={t.tenantId} value={t.tenantId}>
                      {t.businessName} ({t.ownerEmail || t.tenantId}) — বর্তমান{' '}
                      {formatBnNumber(t.minutesBalance)} মিনিট
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#9EC7BE]">
                  ব্যবসা নির্বাচন করলে {formatBnNumber(demoActionModal.order.planSnapshot.totalMinutes)}{' '}
                  মিনিট স্বয়ংক্রিয়ভাবে ব্যালান্সে যোগ ও অডিট লগে নথিভুক্ত হবে।
                </p>
              </div>
            )}

            <div>
              <label
                htmlFor="demo-action-note"
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                {demoActionModal.mode === 'confirm'
                  ? 'অ্যাডমিন নোট (ঐচ্ছিক)'
                  : 'বাতিলের কারণ (কমপক্ষে ৩ অক্ষর) *'}
              </label>
              <textarea
                id="demo-action-note"
                rows={3}
                maxLength={500}
                value={demoActionNote}
                onChange={(e) => setDemoActionNote(e.target.value)}
                placeholder={
                  demoActionModal.mode === 'confirm'
                    ? 'যেমন: ফোনে যোগাযোগ করে পেমেন্ট ও অ্যাকাউন্ট নিশ্চিত করা হয়েছে'
                    : 'যেমন: ভিজিটর অর্ডারটি বাতিল করতে অনুরোধ করেছেন'
                }
                className="xona-input text-sm resize-none"
              />
            </div>

            {demoActionError && (
              <p className="text-xs text-[#E4572E]" role="alert">
                {demoActionError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submittingDemoAction}
                onClick={() => setDemoActionModal(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বন্ধ করুন
              </button>
              <button
                type="submit"
                disabled={submittingDemoAction}
                className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white hover:brightness-110 cursor-pointer disabled:opacity-60 ${
                  demoActionModal.mode === 'confirm' ? 'bg-[#0E6B5C]' : 'bg-[#E4572E]'
                }`}
              >
                {submittingDemoAction ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : demoActionModal.mode === 'confirm' ? (
                  <>
                    <Check className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>নিশ্চিত করুন</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>বাতিল নিশ্চিত করুন</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Minute Adjustment Confirmation Modal */}
      {pendingAdjustConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          onClick={() => !adjustingBalance && setPendingAdjustConfirm(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[22px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                  ম্যানুয়াল ব্যালান্স পরিবর্তন নিশ্চিতকরণ
                </span>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {pendingAdjustConfirm.mode === 'grant' ? 'মিনিট যোগ নিশ্চিত করুন' : 'মিনিট কর্তন নিশ্চিত করুন'}
                </h3>
              </div>
              <button
                type="button"
                disabled={adjustingBalance}
                onClick={() => setPendingAdjustConfirm(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-1.5 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-3.5 text-xs space-y-1.5 xona-digits">
              <p className="font-bold text-sm text-[#06231E] dark:text-[#FAF6F0]">
                {pendingAdjustConfirm.tenant.businessName}
              </p>
              <p className="text-[#355952] dark:text-[#B9CFC9]">
                অপারেশন:{' '}
                <strong className={pendingAdjustConfirm.mode === 'grant' ? 'text-[#2FBF71]' : 'text-[#E4572E]'}>
                  {pendingAdjustConfirm.mode === 'grant' ? '+' : '-'}
                  {formatBnNumber(pendingAdjustConfirm.minutes)} মিনিট
                </strong>
              </p>
              <p className="text-[#355952] dark:text-[#B9CFC9]">
                ব্যালান্স: {formatBnNumber(pendingAdjustConfirm.balanceBefore)} →{' '}
                <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                  {formatBnNumber(pendingAdjustConfirm.balanceAfter)} মিনিট
                </strong>
              </p>
              <p className="text-[#355952] dark:text-[#B9CFC9]">
                কারণ: <span className="text-[#06231E] dark:text-[#FAF6F0]">{pendingAdjustConfirm.reason}</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={adjustingBalance}
                onClick={() => setPendingAdjustConfirm(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={adjustingBalance}
                onClick={() => void executeConfirmedBalanceAdjust()}
                className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60 ${
                  pendingAdjustConfirm.mode === 'grant' ? 'bg-[#0E6B5C]' : 'bg-[#E4572E]'
                }`}
              >
                {adjustingBalance ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>সম্পন্ন হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>নিশ্চিত করুন</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
