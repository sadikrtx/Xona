import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  Package,
  Pencil,
  Phone,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type TenantOrderCourier,
  type TenantOrderRecord,
  type TenantOrderSource,
  type TenantOrderStatus,
  type TenantRecord,
} from '../../types/xona';

interface OrdersPipelineTabProps {
  tenant: TenantRecord | null;
  currentUid: string;
  onDialInApp?: (phone: string, name?: string | null, orderId?: string | null) => void;
  onSavedToast: (msg: string) => void;
}

const ORDER_STAGES: {
  id: TenantOrderStatus;
  label: string;
  next?: TenantOrderStatus;
  nextLabel?: string;
  accent: string;
}[] = [
  {
    id: 'new',
    label: 'নতুন অর্ডার',
    next: 'confirmed',
    nextLabel: 'কনফার্ম করুন',
    accent: 'text-[#E9A426] bg-[#E9A426]/14 border-[#E9A426]/35',
  },
  {
    id: 'confirmed',
    label: 'কনফার্মড',
    next: 'packed',
    nextLabel: 'প্যাক হয়েছে',
    accent: 'text-[#0E6B5C] dark:text-[#6EE7C8] bg-[#0E6B5C]/12 border-[#0E6B5C]/30',
  },
  {
    id: 'packed',
    label: 'প্যাকড',
    next: 'shipped',
    nextLabel: 'কুরিয়ারে দিন',
    accent: 'text-[#2563EB] dark:text-[#93C5FD] bg-[#2563EB]/12 border-[#2563EB]/30',
  },
  {
    id: 'shipped',
    label: 'কুরিয়ারে',
    next: 'delivered',
    nextLabel: 'ডেলিভার্ড',
    accent: 'text-[#9333EA] dark:text-[#D8B4FE] bg-[#9333EA]/12 border-[#9333EA]/30',
  },
  {
    id: 'delivered',
    label: 'ডেলিভার্ড',
    accent: 'text-[#1A7D48] dark:text-[#6EE7A8] bg-[#2FBF71]/15 border-[#2FBF71]/35',
  },
  {
    id: 'cancelled',
    label: 'বাতিল',
    accent: 'text-[#B53714] dark:text-[#FFB09A] bg-[#E4572E]/12 border-[#E4572E]/30',
  },
];

const COURIER_LABELS: Record<TenantOrderCourier, string> = {
  manual: 'নিজস্ব / ম্যানুয়াল',
  pathao: 'Pathao Courier',
  steadfast: 'Steadfast Courier',
};

const SOURCE_LABELS: Record<TenantOrderSource, string> = {
  ai_call: 'AI কল',
  staff_call: 'স্টাফ কল',
  manual: 'ম্যানুয়াল',
  campaign: 'ক্যাম্পেইন',
};

function makeOrderId(): string {
  return `ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function makeOrderNumber(): string {
  const num = Math.floor(10000 + Math.random() * 89999);
  return `XN-${num}`;
}

export function OrdersPipelineTab({
  tenant,
  currentUid,
  onDialInApp,
  onSavedToast,
}: OrdersPipelineTabProps) {
  const tenantId = tenant?.tenantId ?? null;
  const [orders, setOrders] = useState<TenantOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [courierFilter, setCourierFilter] = useState<TenantOrderCourier | 'all'>('all');
  const [mobileStage, setMobileStage] = useState<TenantOrderStatus | 'all'>('all');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<TenantOrderRecord | null>(null);
  const [orderNumber, setOrderNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [amountBdt, setAmountBdt] = useState('');
  const [status, setStatus] = useState<TenantOrderStatus>('new');
  const [source, setSource] = useState<TenantOrderSource>('manual');
  const [courier, setCourier] = useState<TenantOrderCourier>('manual');
  const [trackingCode, setTrackingCode] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setOrders([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const q = query(
      collection(db, 'tenants', tenantId, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(120),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setOrders(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantOrderRecord, 'id'>),
          })),
        );
        setErrorMsg(null);
        setLoading(false);
      },
      (err) => {
        console.warn('Orders listener error:', err);
        setErrorMsg('অর্ডার তালিকা লোড করা যায়নি — Firestore rules পাবলিশ আছে কিনা যাচাই করুন।');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (courierFilter !== 'all' && o.courier !== courierFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.toLowerCase().includes(q) ||
        o.itemsSummary.toLowerCase().includes(q) ||
        (o.trackingCode || '').toLowerCase().includes(q)
      );
    });
  }, [orders, searchQuery, courierFilter]);

  const totals = useMemo(() => {
    let activeRevenue = 0;
    let deliveredCount = 0;
    let pendingCount = 0;
    for (const o of orders) {
      if (o.status !== 'cancelled') activeRevenue += Number(o.amountBdt) || 0;
      if (o.status === 'delivered') deliveredCount += 1;
      if (o.status === 'new' || o.status === 'confirmed' || o.status === 'packed') pendingCount += 1;
    }
    return { activeRevenue, deliveredCount, pendingCount };
  }, [orders]);

  const openCreateModal = () => {
    setEditingOrder(null);
    setOrderNumber(makeOrderNumber());
    setCustomerName('');
    setCustomerPhone('');
    setAddress('');
    setItemsSummary('');
    setAmountBdt('');
    setStatus('new');
    setSource('manual');
    setCourier('manual');
    setTrackingCode('');
    setNote('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (ord: TenantOrderRecord) => {
    setEditingOrder(ord);
    setOrderNumber(ord.orderNumber);
    setCustomerName(ord.customerName);
    setCustomerPhone(ord.customerPhone);
    setAddress(ord.address || '');
    setItemsSummary(ord.itemsSummary);
    setAmountBdt(String(ord.amountBdt));
    setStatus(ord.status);
    setSource(ord.source);
    setCourier(ord.courier);
    setTrackingCode(ord.trackingCode || '');
    setNote(ord.note || '');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !currentUid) return;
    setFormError(null);

    const cleanOrderNo = (orderNumber.trim() || makeOrderNumber()).slice(0, 40);
    const cleanName = customerName.trim().slice(0, 120);
    const cleanPhone = customerPhone.trim().slice(0, 30);
    const cleanItems = itemsSummary.trim().slice(0, 400);
    const numericAmount = Math.max(0, Number(amountBdt) || 0);

    if (cleanName.length < 1) {
      setFormError('কাস্টমারের নাম লিখুন।');
      return;
    }
    if (cleanPhone.length < 4) {
      setFormError('সঠিক ফোন নাম্বার লিখুন।');
      return;
    }
    if (cleanItems.length < 1) {
      setFormError('অর্ডারের পণ্যের বিবরণ লিখুন।');
      return;
    }

    setSaving(true);
    try {
      if (editingOrder) {
        await updateDoc(doc(db, 'tenants', tenantId, 'orders', editingOrder.id), {
          orderNumber: cleanOrderNo,
          customerName: cleanName,
          customerPhone: cleanPhone,
          address: address.trim().slice(0, 300) || null,
          itemsSummary: cleanItems,
          amountBdt: numericAmount,
          status,
          source,
          courier,
          trackingCode: trackingCode.trim().slice(0, 80) || null,
          note: note.trim().slice(0, 500) || null,
          updatedAt: serverTimestamp(),
        });
        onSavedToast(`অর্ডার ${cleanOrderNo} আপডেট হয়েছে`);
      } else {
        const newId = makeOrderId();
        await setDoc(doc(db, 'tenants', tenantId, 'orders', newId), {
          orderNumber: cleanOrderNo,
          tenantId,
          customerName: cleanName,
          customerPhone: cleanPhone,
          address: address.trim().slice(0, 300) || null,
          itemsSummary: cleanItems,
          amountBdt: numericAmount,
          status,
          source,
          courier,
          trackingCode: trackingCode.trim().slice(0, 80) || null,
          callId: null,
          note: note.trim().slice(0, 500) || null,
          createdByUid: currentUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onSavedToast(`নতুন অর্ডার ${cleanOrderNo} যুক্ত হয়েছে`);
      }
      setModalOpen(false);
    } catch (err) {
      console.error('Order save failed:', err);
      setFormError('অর্ডার সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceStatus = async (ord: TenantOrderRecord, nextStatus: TenantOrderStatus) => {
    if (!tenantId) return;
    setBusyOrderId(ord.id);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'orders', ord.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      const label = ORDER_STAGES.find((s) => s.id === nextStatus)?.label ?? nextStatus;
      onSavedToast(`${ord.orderNumber} → ${label}`);
    } catch {
      setErrorMsg('অর্ডারের ধাপ পরিবর্তন করা যায়নি।');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleDeleteOrder = async (ord: TenantOrderRecord) => {
    if (!tenantId) return;
    setBusyOrderId(ord.id);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'orders', ord.id));
      onSavedToast(`${ord.orderNumber} মুছে ফেলা হয়েছে`);
    } catch {
      setErrorMsg('অর্ডার মুছে ফেলা যায়নি।');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'অর্ডার নং',
      'কাস্টমার',
      'ফোন',
      'ঠিকানা',
      'পণ্য',
      'মোট টাকা',
      'অবস্থা',
      'কুরিয়ার',
      'ট্র্যাকিং',
    ];
    const escape = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredOrders.map((o) =>
      [
        o.orderNumber,
        o.customerName,
        o.customerPhone,
        o.address || '',
        o.itemsSummary,
        String(o.amountBdt),
        ORDER_STAGES.find((s) => s.id === o.status)?.label || o.status,
        COURIER_LABELS[o.courier],
        o.trackingCode || '',
      ]
        .map(escape)
        .join(','),
    );
    const csv = '\uFEFF' + [header.map(escape).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xona-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onSavedToast('অর্ডার তালিকা CSV ডাউনলোড হয়েছে');
  };

  const mobileFiltered =
    mobileStage === 'all'
      ? filteredOrders
      : filteredOrders.filter((o) => o.status === mobileStage);

  return (
    <div className="space-y-6 pb-8">
      {/* Compact Pipeline Command Header (unique inline ribbon, not stat-card grid) */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>কল-টু-কুরিয়ার অর্ডার পাইপলাইন</span>
          </p>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            অর্ডার বোর্ড
          </h1>
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            মোট {toBanglaNumber(orders.length)}টি অর্ডার · চলমান {toBanglaNumber(totals.pendingCount)}টি ·
            ডেলিভার্ড {toBanglaNumber(totals.deliveredCount)}টি · সক্রিয় ভ্যালু ৳
            {toBanglaNumber(Math.round(totals.activeRevenue))}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {filteredOrders.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV এক্সপোর্ট</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreateModal}
            className="xona-btn-primary px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
          >
            <Plus className="h-4 w-4" strokeWidth={2.3} />
            <span>নতুন অর্ডার যোগ করুন</span>
          </button>
        </div>
      </header>

      {/* Search + Courier Filter Strip */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="যেমন: অর্ডার নং, নাম, ফোন বা ট্র্যাকিং খুঁজুন..."
            className="xona-input pl-10 py-2.5 text-sm placeholder:italic"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              { id: 'all' as const, label: 'সব কুরিয়ার' },
              { id: 'pathao' as const, label: 'Pathao' },
              { id: 'steadfast' as const, label: 'Steadfast' },
              { id: 'manual' as const, label: 'ম্যানুয়াল' },
            ] as const
          ).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCourierFilter(c.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold border whitespace-nowrap cursor-pointer transition-colors ${
                courierFilter === c.id
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FFB09A]"
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-5 w-5 animate-spin text-[#E9A426]" />
          <span>অর্ডার পাইপলাইন লোড হচ্ছে...</span>
        </div>
      ) : orders.length === 0 ? (
        <section className="xona-glass p-8 sm:p-12 text-center space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
            <Package className="h-6 w-6" strokeWidth={1.8} />
          </div>
          <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            এখনো কোনো অর্ডার যুক্ত হয়নি
          </h2>
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
            কলে নিশ্চিত হওয়া অর্ডার এখানে যুক্ত করে কনফার্ম → প্যাক → Pathao/Steadfast কুরিয়ার → ডেলিভারি পর্যন্ত এক নজরে ট্র্যাক করুন।
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm inline-flex cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>প্রথম অর্ডার তৈরি করুন</span>
          </button>
        </section>
      ) : (
        <>
          {/* DESKTOP HORIZONTAL KANBAN PIPELINE (lg+) */}
          <div className="hidden lg:grid lg:grid-cols-6 gap-3.5 items-start">
            {ORDER_STAGES.map((stage) => {
              const colOrders = filteredOrders.filter((o) => o.status === stage.id);
              const colSum = colOrders.reduce((s, o) => s + (Number(o.amountBdt) || 0), 0);

              return (
                <div
                  key={stage.id}
                  className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3 space-y-3 min-h-[340px]"
                >
                  <div className="flex items-center justify-between gap-1 pb-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                    <div>
                      <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {stage.label}
                      </p>
                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                        ৳{toBanglaNumber(Math.round(colSum))}
                      </p>
                    </div>
                    <span
                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold xona-digits ${stage.accent}`}
                    >
                      {toBanglaNumber(colOrders.length)}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {colOrders.map((ord) => (
                      <article
                        key={ord.id}
                        className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0] dark:bg-[#0A2E27] p-3 space-y-2 shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                            {ord.orderNumber}
                          </span>
                          <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                            ৳{toBanglaNumber(ord.amountBdt)}
                          </span>
                        </div>
                        <div>
                          <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                            {ord.customerName}
                          </p>
                          <p className="text-[11px] font-mono text-[#4C7169] dark:text-[#B9CFC9]">
                            {ord.customerPhone}
                          </p>
                        </div>
                        <p className="text-[11px] text-[#355952] dark:text-[#C5DBD5] line-clamp-2">
                          {ord.itemsSummary}
                        </p>
                        <div className="flex items-center justify-between text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">
                          <span className="inline-flex items-center gap-1">
                            <Truck className="h-3 w-3" />
                            <span>{COURIER_LABELS[ord.courier]}</span>
                          </span>
                          <span>{SOURCE_LABELS[ord.source]}</span>
                        </div>

                        <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-1">
                          {stage.next ? (
                            <button
                              type="button"
                              disabled={busyOrderId === ord.id}
                              onClick={() => void handleAdvanceStatus(ord, stage.next!)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0E6B5C] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-2 py-1 text-[11px] font-bold hover:brightness-110 cursor-pointer disabled:opacity-50"
                            >
                              <span>{stage.nextLabel}</span>
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{stage.label}</span>
                            </span>
                          )}

                          <div className="flex items-center gap-1">
                            {onDialInApp && (
                              <button
                                type="button"
                                onClick={() =>
                                  onDialInApp(ord.customerPhone, ord.customerName, ord.orderNumber)
                                }
                                title="সরাসরি কল করুন"
                                aria-label="সরাসরি কল করুন"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                              >
                                <Phone className="h-3 w-3" />
                                <span>কল</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(ord)}
                              aria-label="এডিট"
                              className="p-1 rounded-lg text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:text-[#FAF6F0] cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* MOBILE / TABLET STAGE FILTER + LIST (< lg) */}
          <div className="lg:hidden space-y-4">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setMobileStage('all')}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold border whitespace-nowrap cursor-pointer ${
                  mobileStage === 'all'
                    ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                    : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                সব ({toBanglaNumber(filteredOrders.length)})
              </button>
              {ORDER_STAGES.map((st) => {
                const cnt = filteredOrders.filter((o) => o.status === st.id).length;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setMobileStage(st.id)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold border whitespace-nowrap cursor-pointer ${
                      mobileStage === st.id
                        ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                        : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    {st.label} ({toBanglaNumber(cnt)})
                  </button>
                );
              })}
            </div>

            {mobileStage === 'all' ? (
              <div className="space-y-5">
                {ORDER_STAGES.map((stageGroup) => {
                  const groupOrders = filteredOrders.filter((o) => o.status === stageGroup.id);
                  if (groupOrders.length === 0) return null;
                  return (
                    <section key={stageGroup.id} className="space-y-2.5">
                      <div className="flex items-center justify-between px-1 pb-1 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                        <h3 className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          {stageGroup.label}
                        </h3>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold xona-digits ${stageGroup.accent}`}
                        >
                          {toBanglaNumber(groupOrders.length)}টি
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {groupOrders.map((ord) => (
                          <article key={ord.id} className="xona-glass p-4 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                                    {ord.orderNumber}
                                  </span>
                                  <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                                    {SOURCE_LABELS[ord.source]}
                                  </span>
                                </div>
                                <p className="mt-1 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                  {ord.customerName} ·{' '}
                                  <span className="font-mono text-xs font-normal">
                                    {ord.customerPhone}
                                  </span>
                                </p>
                              </div>
                              <p className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                                ৳{toBanglaNumber(ord.amountBdt)}
                              </p>
                            </div>
                            <p className="text-xs text-[#355952] dark:text-[#C5DBD5]">
                              {ord.itemsSummary}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs">
                              <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                {COURIER_LABELS[ord.courier]} · {formatBanglaDateTime(ord.createdAt)}
                              </span>
                              <div className="flex items-center gap-2">
                                {onDialInApp && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onDialInApp(ord.customerPhone, ord.customerName, ord.orderNumber)
                                    }
                                    aria-label="সরাসরি কল করুন"
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                                  >
                                    <Phone className="h-3.5 w-3.5" />
                                    <span>কল</span>
                                  </button>
                                )}
                                {stageGroup.next && (
                                  <button
                                    type="button"
                                    disabled={busyOrderId === ord.id}
                                    onClick={() => void handleAdvanceStatus(ord, stageGroup.next!)}
                                    className="rounded-lg bg-[#0E6B5C] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-2.5 py-1 text-xs font-bold cursor-pointer"
                                  >
                                    {stageGroup.nextLabel}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditModal(ord)}
                                  aria-label="এডিট"
                                  className="p-1.5 rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </article>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3">
                {mobileFiltered.map((ord) => {
                  const st = ORDER_STAGES.find((s) => s.id === ord.status) ?? ORDER_STAGES[0];
                  return (
                    <article key={ord.id} className="xona-glass p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                              {ord.orderNumber}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${st.accent}`}
                            >
                              {st.label}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                            {ord.customerName} ·{' '}
                            <span className="font-mono text-xs font-normal">
                              {ord.customerPhone}
                            </span>
                          </p>
                        </div>
                        <p className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                          ৳{toBanglaNumber(ord.amountBdt)}
                        </p>
                      </div>
                      <p className="text-xs text-[#355952] dark:text-[#C5DBD5]">
                        {ord.itemsSummary}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs">
                        <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          {COURIER_LABELS[ord.courier]} · {formatBanglaDateTime(ord.createdAt)}
                        </span>
                        <div className="flex items-center gap-2">
                          {onDialInApp && (
                            <button
                              type="button"
                              onClick={() =>
                                onDialInApp(ord.customerPhone, ord.customerName, ord.orderNumber)
                              }
                              aria-label="সরাসরি কল করুন"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                            >
                              <Phone className="h-3.5 w-3.5" />
                              <span>কল</span>
                            </button>
                          )}
                          {st.next && (
                            <button
                              type="button"
                              disabled={busyOrderId === ord.id}
                              onClick={() => void handleAdvanceStatus(ord, st.next!)}
                              className="rounded-lg bg-[#0E6B5C] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-2.5 py-1 text-xs font-bold cursor-pointer"
                            >
                              {st.nextLabel}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(ord)}
                            aria-label="এডিট"
                            className="p-1.5 rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 cursor-pointer"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Create / Edit Order Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="অর্ডার ফর্ম"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#06231E]/70 backdrop-blur-sm"
        >
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-t-[26px] sm:rounded-[26px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {editingOrder ? `অর্ডার এডিট — ${editingOrder.orderNumber}` : 'নতুন অর্ডার যোগ করুন'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveOrder(e)}
              className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean p-5 space-y-4"
            >
              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs text-[#8F2407] dark:text-[#FFB09A]"
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    অর্ডার নম্বর
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={orderNumber}
                    className="xona-input font-mono text-sm bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/70 text-[#4C7169] dark:text-[#B9CFC9] cursor-default"
                  />
                  <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#96B9B2]">
                    স্বয়ংক্রিয়ভাবে তৈরি
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    মোট টাকা *
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                      ৳
                    </span>
                    <input
                      type="number"
                      min={0}
                      required
                      value={amountBdt}
                      onChange={(e) => setAmountBdt(e.target.value)}
                      placeholder="যেমন: ১২৫০"
                      className="xona-input pl-8 text-sm tabular-nums xona-digits placeholder:italic"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    কাস্টমারের নাম *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="যেমন: রাকিবুল ইসলাম"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    ফোন নম্বর *
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={30}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="যেমন: 017XXXXXXXX"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  পণ্যের বিবরণ *
                </label>
                <input
                  type="text"
                  required
                  maxLength={400}
                  value={itemsSummary}
                  onChange={(e) => setItemsSummary(e.target.value)}
                  placeholder="যেমন: ২টি কটন পাঞ্জাবি (সাইজ L) + ডেলিভারি চার্জ"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  ডেলিভারি ঠিকানা (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="যেমন: বাসা ১২, রোড ৪, ধানমন্ডি, ঢাকা"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    অর্ডারের ধাপ
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TenantOrderStatus)}
                    className="xona-input text-xs"
                  >
                    {ORDER_STAGES.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    কুরিয়ার
                  </label>
                  <select
                    value={courier}
                    onChange={(e) => setCourier(e.target.value as TenantOrderCourier)}
                    className="xona-input text-xs"
                  >
                    <option value="manual">ম্যানুয়াল</option>
                    <option value="pathao">Pathao</option>
                    <option value="steadfast">Steadfast</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    উৎস
                  </label>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value as TenantOrderSource)}
                    className="xona-input text-xs"
                  >
                    <option value="ai_call">AI কল</option>
                    <option value="staff_call">স্টাফ কল</option>
                    <option value="campaign">ক্যাম্পেইন</option>
                    <option value="manual">ম্যানুয়াল</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    ট্র্যাকিং কোড (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={trackingCode}
                    onChange={(e) => setTrackingCode(e.target.value)}
                    placeholder="যেমন: PT-998812"
                    className="xona-input font-mono text-xs placeholder:italic"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    নোট (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="যেমন: কাস্টমারের বিশেষ নির্দেশনা"
                    className="xona-input text-xs placeholder:italic"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3">
                {editingOrder ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      void handleDeleteOrder(editingOrder);
                      setModalOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E4572E] hover:underline cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>অর্ডার মুছুন</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'সেভ হচ্ছে...' : 'অর্ডার সেভ করুন'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
