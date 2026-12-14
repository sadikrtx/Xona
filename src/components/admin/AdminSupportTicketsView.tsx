import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileText,
  Headphones,
  LifeBuoy,
  Loader2,
  MessageCircle,
  PhoneMissed,
  Plus,
  Search,
  Send,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { adminDb as db } from '../../lib/firebase';
import { getDhakaDateKey } from '../../lib/launchDefaults';
import {
  formatBanglaDateTime,
  formatCallDuration,
  type SupportCallSessionRecord,
  type SupportTicketPriority,
  type SupportTicketRecord,
  type SupportTicketStatus,
  type SupportUsageSnapshot,
  type TenantRecord,
} from '../../types/xona';

interface AdminSupportTicketsViewProps {
  tenants: TenantRecord[];
}

const STATUS_LABELS: Record<SupportTicketStatus, string> = {
  open: 'খোলা',
  in_progress: 'চলমান',
  resolved: 'সমাধান',
};

const PRIORITY_LABELS: Record<SupportTicketPriority, string> = {
  low: 'কম',
  normal: 'সাধারণ',
  high: 'উচ্চ',
  urgent: 'জরুরি',
};

const CATEGORY_LABELS: Record<SupportTicketRecord['category'], string> = {
  billing: 'বিলিং ও পেমেন্ট',
  technical: 'কারিগরি / উইজেট',
  telephony: '096 / SIM কল',
  account: 'অ্যাকাউন্ট',
  other: 'অন্যান্য',
};

export function AdminSupportTicketsView({ tenants }: AdminSupportTicketsViewProps) {
  const { adminUser } = useAuth();
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [supportUsage, setSupportUsage] = useState<SupportUsageSnapshot | null>(null);
  const [supportSessions, setSupportSessions] = useState<SupportCallSessionRecord[]>([]);
  const [showSessions, setShowSessions] = useState(false);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [tenantId, setTenantId] = useState('');
  const [requesterName, setRequesterName] = useState('');
  const [requesterEmail, setRequesterEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<SupportTicketRecord['category']>('technical');
  const [priority, setPriority] = useState<SupportTicketPriority>('normal');
  const [creating, setCreating] = useState(false);

  // Edit detail notes
  const [noteDraft, setNoteDraft] = useState('');
  const [savingUpdate, setSavingUpdate] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SupportTicketRecord, 'id'>),
        }));
        setTickets(list);
        setLoading(false);
      },
      () => {
        setTickets([]);
        setLoading(false);
      },
    );
    return () => unsub();
  }, []);

  // Subscribe to separate merchant support voice call usage & recent sessions (never deducts merchant balance)
  useEffect(() => {
    const unsubUsage = onSnapshot(
      doc(db, 'settings', 'supportUsage'),
      (snap) => {
        if (snap.exists()) {
          setSupportUsage(snap.data() as SupportUsageSnapshot);
        } else {
          setSupportUsage(null);
        }
      },
      () => undefined,
    );

    const sessionsQ = query(
      collection(db, 'supportCallSessions'),
      orderBy('createdAt', 'desc'),
      limit(15),
    );
    const unsubSessions = onSnapshot(
      sessionsQ,
      (snap) => {
        setSupportSessions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SupportCallSessionRecord, 'id'>),
          })),
        );
      },
      () => setSupportSessions([]),
    );

    return () => {
      unsubUsage();
      unsubSessions();
    };
  }, []);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ticketCode.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.requesterName.toLowerCase().includes(q) ||
        t.requesterEmail.toLowerCase().includes(q) ||
        (t.tenantName || '').toLowerCase().includes(q)
      );
    });
  }, [tickets, statusFilter, searchTerm]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) ?? filtered[0] ?? null,
    [tickets, selectedId, filtered],
  );

  useEffect(() => {
    if (selectedTicket) {
      setNoteDraft(selectedTicket.adminNotes || '');
    }
  }, [selectedTicket?.id]);

  const handleSelectTenant = (tid: string) => {
    setTenantId(tid);
    const match = tenants.find((t) => t.tenantId === tid);
    if (match) {
      setRequesterName(match.ownerName || match.businessName);
      setRequesterEmail(match.ownerEmail || '');
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser?.email || subject.trim().length < 2 || message.trim().length < 2) return;
    setCreating(true);
    setFeedback(null);
    try {
      const ref = doc(collection(db, 'supportTickets'));
      const ticketCode = `TK-${Math.floor(100000 + Math.random() * 900000)}`;
      const matchedTenant = tenants.find((t) => t.tenantId === tenantId);

      await setDoc(ref, {
        ticketCode,
        tenantId: matchedTenant?.tenantId || null,
        tenantName: matchedTenant?.businessName || null,
        requesterName: requesterName.trim() || matchedTenant?.ownerName || 'কাস্টমার',
        requesterEmail: requesterEmail.trim() || matchedTenant?.ownerEmail || adminUser.email,
        subject: subject.trim().slice(0, 200),
        message: message.trim().slice(0, 2500),
        category,
        priority,
        status: 'open',
        adminNotes: null,
        assignedToEmail: adminUser.email,
        createdByUid: adminUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        resolvedAt: null,
      });

      void logAdminAudit(db, {
        action: 'ticket_create',
        category: 'ticket',
        targetType: 'ticket',
        targetId: ticketCode,
        targetLabel: subject.trim(),
        details: `টিকেট ${ticketCode} তৈরি (${CATEGORY_LABELS[category]} · ${PRIORITY_LABELS[priority]})`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });

      setSelectedId(ref.id);
      setShowCreate(false);
      setSubject('');
      setMessage('');
      setTenantId('');
      setRequesterName('');
      setRequesterEmail('');
      setFeedback(`সাপোর্ট টিকেট ${ticketCode} তৈরি হয়েছে।`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'টিকেট তৈরি করা যায়নি।');
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateTicket = async (nextStatus: SupportTicketStatus) => {
    if (!selectedTicket || !adminUser?.email) return;
    setSavingUpdate(true);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'supportTickets', selectedTicket.id), {
        status: nextStatus,
        priority: selectedTicket.priority,
        adminNotes: noteDraft.trim().slice(0, 2000) || null,
        assignedToEmail: adminUser.email,
        updatedAt: serverTimestamp(),
        resolvedAt: nextStatus === 'resolved' ? serverTimestamp() : null,
      });
      void logAdminAudit(db, {
        action: `ticket_${nextStatus}`,
        category: 'ticket',
        targetType: 'ticket',
        targetId: selectedTicket.ticketCode,
        targetLabel: selectedTicket.subject,
        details: `স্ট্যাটাস: ${STATUS_LABELS[nextStatus]}${noteDraft.trim() ? ` · নোট: ${noteDraft.trim().slice(0, 140)}` : ''}`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setFeedback(`টিকেট ${selectedTicket.ticketCode} আপডেট হয়েছে (${STATUS_LABELS[nextStatus]})।`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'টিকেট আপডেট করা যায়নি।');
    } finally {
      setSavingUpdate(false);
    }
  };

  const openCount = tickets.filter((t) => t.status === 'open').length;
  const inProgressCount = tickets.filter((t) => t.status === 'in_progress').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
            খোলা: {formatBnNumber(openCount)}টি · চলমান: {formatBnNumber(inProgressCount)}টি · মোট: {formatBnNumber(tickets.length)}টি
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সাপোর্ট টিকেট ইনবক্স
          </h1>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="xona-btn-primary px-4 py-2.5 text-xs cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{showCreate ? 'ফর্ম বন্ধ করুন' : 'নতুন টিকেট লগ করুন'}</span>
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-4 py-2.5 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB]">
          {feedback}
        </div>
      )}

      {/* Separate Merchant Free Support Voice Usage & Cost Tracker */}
      <div className="xona-glass p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0E6B5C]/14 dark:bg-[#E9A426]/18 text-[#0E6B5C] dark:text-[#E9A426]">
              <Headphones className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                মার্চেন্ট সাপোর্ট ভয়েস কল ব্যবহার (আলাদা ট্র্যাকিং · মার্চেন্টের জন্য ফ্রি)
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                মার্চেন্টের ব্যালান্স থেকে কোনো মিনিট কাটা হয় না — প্রতিটি কলের সীমা সর্বোচ্চ ৫ মিনিট।
              </p>
            </div>
          </div>

          {supportSessions.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSessions((v) => !v)}
              className="xona-btn-secondary px-3 py-1.5 text-[11px] cursor-pointer"
            >
              {showSessions ? 'কল লগ লুকান' : `সাম্প্রতিক সাপোর্ট কল (${formatBnNumber(supportSessions.length)})`}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs xona-digits">
          <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/70 dark:bg-[#06231E]/60 p-3">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">আজকের সাপোর্ট কল</p>
            <p className="mt-1 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {formatBnNumber(
                supportUsage?.todayDateKey === getDhakaDateKey()
                  ? supportUsage.todayCalls || 0
                  : 0,
              )}টি
            </p>
          </div>
          <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/70 dark:bg-[#06231E]/60 p-3">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">আজকের ব্যবহৃত মিনিট</p>
            <p className="mt-1 text-lg font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              {formatBnNumber(
                supportUsage?.todayDateKey === getDhakaDateKey()
                  ? supportUsage.todayMinutesUsed || 0
                  : 0,
              )} মি.
            </p>
          </div>
          <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/70 dark:bg-[#06231E]/60 p-3">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মোট সাপোর্ট কল</p>
            <p className="mt-1 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {formatBnNumber(supportUsage?.totalCalls || 0)}টি
            </p>
          </div>
          <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/70 dark:bg-[#06231E]/60 p-3">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মোট সাপোর্ট মিনিট</p>
            <p className="mt-1 text-lg font-bold text-[#0E6B5C] dark:text-[#7CE8AB]">
              {formatBnNumber(supportUsage?.totalMinutesUsed || 0)} মি.
            </p>
          </div>
        </div>

        {showSessions && supportSessions.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0E6B5C]/8 dark:bg-[#06231E]/80 text-[11px] text-[#355952] dark:text-[#B9CFC9]">
                <tr>
                  <th className="px-3 py-2 font-semibold">মার্চেন্ট</th>
                  <th className="px-3 py-2 font-semibold">স্থায়িত্ব</th>
                  <th className="px-3 py-2 font-semibold">মিনিট</th>
                  <th className="px-3 py-2 font-semibold">স্টাফ ট্রান্সফার</th>
                  <th className="px-3 py-2 font-semibold">সময়</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
                {supportSessions.map((s) => (
                  <tr key={s.id} className="text-[#06231E] dark:text-[#FAF6F0]">
                    <td className="px-3 py-2 font-semibold">{s.merchantBusinessName}</td>
                    <td className="px-3 py-2 xona-digits">{formatCallDuration(s.durationSeconds)}</td>
                    <td className="px-3 py-2 xona-digits font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                      {formatBnNumber(s.minutesUsed)} মি.
                    </td>
                    <td className="px-3 py-2">
                      {s.escalatedToStaff ? (
                        <span className="text-[#E9A426] font-semibold">হ্যাঁ</span>
                      ) : (
                        <span className="text-[#4C7169] dark:text-[#9CB7B0]">AI সমাধান</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {formatBanglaDateTime(s.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showCreate && (
        <form onSubmit={handleCreateTicket} className="xona-glass p-5 space-y-4">
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            নতুন সাপোর্ট টিকেট তৈরি করুন
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                সংশ্লিষ্ট টেন্যান্ট (ঐচ্ছিক)
              </label>
              <select
                value={tenantId}
                onChange={(e) => handleSelectTenant(e.target.value)}
                className="xona-input text-xs"
              >
                <option value="">সাধারণ / টেন্যান্টবিহীন</option>
                {tenants.map((t) => (
                  <option key={t.tenantId} value={t.tenantId}>
                    {t.businessName} ({t.ownerEmail})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                অনুরোধকারীর নাম
              </label>
              <input
                type="text"
                required
                value={requesterName}
                onChange={(e) => setRequesterName(e.target.value)}
                placeholder="মার্চেন্ট বা কাস্টমারের নাম"
                className="xona-input text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                ইমেইল
              </label>
              <input
                type="email"
                required
                value={requesterEmail}
                onChange={(e) => setRequesterEmail(e.target.value)}
                placeholder="merchant@example.com"
                className="xona-input text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                বিভাগ
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as SupportTicketRecord['category'])}
                className="xona-input text-xs"
              >
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                অগ্রাধিকার
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
                className="xona-input text-xs"
              >
                <option value="low">কম</option>
                <option value="normal">সাধারণ</option>
                <option value="high">উচ্চ</option>
                <option value="urgent">জরুরি</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                বিষয়
              </label>
              <input
                type="text"
                required
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="সমস্যার সংক্ষিপ্ত শিরোনাম"
                className="xona-input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
              বিস্তারিত বার্তা
            </label>
            <textarea
              rows={3}
              required
              maxLength={2500}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="কাস্টমারের অনুরোধ বা সমস্যার পূর্ণ বিবরণ লিখুন..."
              className="xona-input text-xs"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={creating}
              className="xona-btn-primary px-5 py-2 text-xs cursor-pointer disabled:opacity-50"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>টিকেট সংরক্ষণ করুন</span>
            </button>
          </div>
        </form>
      )}

      {/* Split Master-Detail Ticket Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left List */}
        <div className="lg:col-span-5 xona-glass p-4 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="TK-xxxxxx, বিষয় বা ইমেইল খুঁজুন..."
              className="xona-input pl-9 py-2 text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['all', 'open', 'in_progress', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                    : 'border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                {st === 'all' ? 'সব' : STATUS_LABELS[st]}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#4C7169]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>টিকেট লোড হচ্ছে...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <LifeBuoy className="h-7 w-7 mx-auto text-[#0E6B5C]/50 dark:text-[#E9A426]/60" />
              <p className="text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                কোনো সাপোর্ট টিকেট নেই
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[520px] overflow-y-auto xona-scroll-clean pr-1">
              {filtered.map((t) => {
                const active = selectedTicket?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full text-left rounded-2xl border p-3.5 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#0E6B5C] dark:border-[#E9A426] bg-[#0E6B5C]/8 dark:bg-[#E9A426]/10'
                        : 'border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 hover:border-[#0E6B5C]/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                          {t.ticketCode}
                        </span>
                        {t.source === 'xadik-chat' && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#0E6B5C]/14 dark:bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                            <MessageCircle className="h-2.5 w-2.5" />
                            XADIK চ্যাট
                          </span>
                        )}
                        {t.source === 'landing-chat' && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#2FBF71]/16 px-1.5 py-0.5 text-[10px] font-bold text-[#146C3B] dark:text-[#7CE8AB]">
                            <MessageCircle className="h-2.5 w-2.5" />
                            ল্যান্ডিং চ্যাট
                          </span>
                        )}
                        {t.source === 'support-call-missed' && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#E4572E]/14 px-1.5 py-0.5 text-[10px] font-bold text-[#E4572E] dark:text-[#FF9D82]">
                            <PhoneMissed className="h-2.5 w-2.5" />
                            মিসড কল
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-semibold shrink-0 ${
                          t.status === 'resolved'
                            ? 'text-[#2FBF71]'
                            : t.priority === 'urgent'
                              ? 'text-[#E4572E]'
                              : 'text-[#E9A426]'
                        }`}
                      >
                        {STATUS_LABELS[t.status]} · {PRIORITY_LABELS[t.priority]}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] line-clamp-1">
                      {t.subject}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                      {t.tenantName || t.requesterName} · {t.requesterEmail}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Detail */}
        <div className="lg:col-span-7 xona-glass p-5 sm:p-6">
          {!selectedTicket ? (
            <div className="py-16 text-center text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              বাম তালিকা থেকে একটি টিকেট নির্বাচন করুন বা নতুন টিকেট তৈরি করুন।
            </div>
          ) : (
            <div className="space-y-5">
              <div className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    {selectedTicket.ticketCode} · {CATEGORY_LABELS[selectedTicket.category]}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    <Clock className="h-3.5 w-3.5" />
                    {formatBanglaDateTime(selectedTicket.createdAt)}
                  </span>
                </div>
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {selectedTicket.subject}
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  অনুরোধকারী: <strong className="text-[#06231E] dark:text-[#FAF6F0]">{selectedTicket.requesterName}</strong> ({selectedTicket.requesterEmail})
                  {selectedTicket.tenantName ? ` · ব্যবসা: ${selectedTicket.tenantName}` : ''}
                </p>
              </div>

              <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/60 dark:bg-[#06231E]/60 p-4 text-sm text-[#06231E] dark:text-[#FAF6F0] whitespace-pre-wrap leading-relaxed">
                {selectedTicket.message}
              </div>

              {selectedTicket.transcript && (
                <div className="rounded-2xl border border-[#E9A426]/30 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/75 p-4 space-y-2">
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <FileText className="h-3.5 w-3.5" />
                    <span>সম্পূর্ণ কথোপকথনের ট্রান্সক্রিপ্ট</span>
                  </p>
                  <pre className="max-h-56 overflow-y-auto xona-scroll-clean whitespace-pre-wrap font-sans text-xs text-[#23433C] dark:text-[#D3E3DE] leading-relaxed">
                    {selectedTicket.transcript}
                  </pre>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  অ্যাডমিন নোট ও সমাধানের বিবরণ
                </label>
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="কাস্টমারের সাথে কী আলোচনা হয়েছে বা কী সমাধান নেওয়া হয়েছে লিখুন..."
                  className="xona-input text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={savingUpdate}
                  onClick={() => void handleUpdateTicket('in_progress')}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>চলমান হিসেবে সংরক্ষণ</span>
                </button>
                <button
                  type="button"
                  disabled={savingUpdate}
                  onClick={() => void handleUpdateTicket('resolved')}
                  className="xona-btn-primary px-5 py-2 text-xs cursor-pointer"
                >
                  {savingUpdate ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>সমাধান সম্পন্ন করুন</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
