import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Inbox,
  Loader2,
  Phone,
  PhoneMissed,
  Plus,
  Search,
  Trash2,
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
  type CallbackTicketRecord,
  type InboxTaskChannel,
  type InboxTaskPriority,
  type InboxTaskRecord,
  type StaffMemberRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';

interface UnifiedInboxTabProps {
  tenant: TenantRecord | null;
  currentUid: string;
  staffList: StaffMemberRecord[];
  onDialInApp?: (phone: string) => void;
  onSavedToast: (msg: string) => void;
}

type InboxFilter = 'all' | 'callback' | 'missed' | 'task';

interface UnifiedInboxItem {
  key: string;
  kind: 'callback' | 'missed' | 'task';
  title: string;
  customerName: string;
  customerPhone: string | null;
  note: string;
  status: 'open' | 'done';
  priority: InboxTaskPriority;
  assigneeName: string | null;
  createdAtMs: number;
  createdAtLabel: string;
  sourceDocId: string;
  sourceCollection: 'callbackTickets' | 'callbacks' | 'calls' | 'inboxTasks';
}

const PRIORITY_BADGE: Record<InboxTaskPriority, { label: string; cls: string }> = {
  high: {
    label: 'জরুরি',
    cls: 'bg-[#E4572E]/15 text-[#B53714] dark:text-[#FFB09A]',
  },
  normal: {
    label: 'সাধারণ',
    cls: 'bg-[#E9A426]/15 text-[#9A650B] dark:text-[#F6CB73]',
  },
  low: {
    label: 'কম',
    cls: 'bg-[#0E6B5C]/12 text-[#355952] dark:text-[#B9CFC9]',
  },
};

function makeTaskId(): string {
  return `tsk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function UnifiedInboxTab({
  tenant,
  currentUid,
  staffList,
  onDialInApp,
  onSavedToast,
}: UnifiedInboxTabProps) {
  const tenantId = tenant?.tenantId ?? null;

  const [tasks, setTasks] = useState<InboxTaskRecord[]>([]);
  const [tickets, setTickets] = useState<CallbackTicketRecord[]>([]);
  const [legacyCallbacks, setLegacyCallbacks] = useState<CallbackTicketRecord[]>([]);
  const [missedCalls, setMissedCalls] = useState<TenantCallRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [kindFilter, setKindFilter] = useState<InboxFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'open' | 'done' | 'all'>('open');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Quick Task Composer state
  const [title, setTitle] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [channel, setChannel] = useState<InboxTaskChannel>('call');
  const [priority, setPriority] = useState<InboxTaskPriority>('normal');
  const [assigneeUid, setAssigneeUid] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [note, setNote] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setTasks([]);
      setTickets([]);
      setLegacyCallbacks([]);
      setMissedCalls([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubTasks = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'inboxTasks'),
        orderBy('createdAt', 'desc'),
        limit(80),
      ),
      (snap) => {
        setTasks(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<InboxTaskRecord, 'id'>),
          })),
        );
        setLoading(false);
      },
      () => {
        setTasks([]);
        setLoading(false);
      },
    );

    const unsubTickets = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'callbackTickets'),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
      (snap) => {
        setTickets(
          snap.docs.map((d) => ({
            id: d.id,
            tenantId,
            ...(d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId'>),
            sourceCollection: 'callbackTickets',
          })),
        );
      },
      () => setTickets([]),
    );

    const unsubLegacy = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'callbacks'),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
      (snap) => {
        setLegacyCallbacks(
          snap.docs.map((d) => ({
            id: d.id,
            tenantId,
            ...(d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId'>),
            sourceCollection: 'callbacks',
          })),
        );
      },
      () => setLegacyCallbacks([]),
    );

    const unsubCalls = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'calls'),
        orderBy('createdAt', 'desc'),
        limit(60),
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantCallRecord, 'id'>),
          }))
          .filter(
            (c) =>
              c.status === 'missed' ||
              c.status === 'no_answer' ||
              c.status === 'no-answer' ||
              c.status === 'failed',
          );
        setMissedCalls(list);
      },
      () => setMissedCalls([]),
    );

    return () => {
      unsubTasks();
      unsubTickets();
      unsubLegacy();
      unsubCalls();
    };
  }, [tenantId]);

  const unifiedItems = useMemo<UnifiedInboxItem[]>(() => {
    const out: UnifiedInboxItem[] = [];

    for (const t of tasks) {
      const ms = t.createdAt && typeof t.createdAt.toMillis === 'function' ? t.createdAt.toMillis() : 0;
      out.push({
        key: `task_${t.id}`,
        kind: 'task',
        title: t.title,
        customerName: t.customerName || 'সাধারণ ফলো-আপ',
        customerPhone: t.customerPhone || null,
        note: [t.dueLabel ? `সময়সীমা: ${t.dueLabel}` : '', t.note || ''].filter(Boolean).join(' · '),
        status: t.status,
        priority: t.priority,
        assigneeName: t.assigneeName || null,
        createdAtMs: ms,
        createdAtLabel: formatBanglaDateTime(t.createdAt),
        sourceDocId: t.id,
        sourceCollection: 'inboxTasks',
      });
    }

    for (const cb of [...tickets, ...legacyCallbacks]) {
      const ms = cb.createdAt && typeof cb.createdAt.toMillis === 'function' ? cb.createdAt.toMillis() : 0;
      const isDone = cb.status === 'done' || cb.status === 'completed' || cb.status === 'called' || cb.status === 'cancelled';
      out.push({
        key: `${cb.sourceCollection}_${cb.id}`,
        kind: 'callback',
        title: cb.reason || cb.summary || 'কাস্টমার কলব্যাক অনুরোধ',
        customerName: cb.customerName || 'অজ্ঞাত কলার',
        customerPhone: cb.customerPhone || null,
        note: cb.summary && cb.reason ? cb.summary : '',
        status: isDone ? 'done' : 'open',
        priority: 'high',
        assigneeName: cb.assignedToName || null,
        createdAtMs: ms,
        createdAtLabel: formatBanglaDateTime(cb.createdAt),
        sourceDocId: cb.id,
        sourceCollection: cb.sourceCollection === 'callbacks' ? 'callbacks' : 'callbackTickets',
      });
    }

    for (const c of missedCalls) {
      const rawStart = c.startedAt;
      const ms =
        typeof rawStart === 'string'
          ? Date.parse(rawStart) || 0
          : rawStart && typeof rawStart.toMillis === 'function'
            ? rawStart.toMillis()
            : 0;
      const createdAtLabel =
        rawStart && typeof rawStart !== 'string'
          ? formatBanglaDateTime(rawStart)
          : ms > 0
            ? new Date(ms).toLocaleString('bn-BD', {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })
            : '—';
      out.push({
        key: `missed_${c.id}`,
        kind: 'missed',
        title: 'মিসড কল — দ্রুত কলব্যাক করুন',
        customerName: c.customerName || 'অজ্ঞাত কলার',
        customerPhone: c.customerPhone || null,
        note: c.summary || 'কলটি রিসিভ করা যায়নি।',
        status: 'open',
        priority: 'high',
        assigneeName: null,
        createdAtMs: ms,
        createdAtLabel,
        sourceDocId: c.id,
        sourceCollection: 'calls',
      });
    }

    return out.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [tasks, tickets, legacyCallbacks, missedCalls]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        (item.customerPhone || '').toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [unifiedItems, kindFilter, statusFilter, searchQuery]);

  const openCount = useMemo(
    () => unifiedItems.filter((i) => i.status === 'open').length,
    [unifiedItems],
  );

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !currentUid) return;
    setFormError(null);
    const cleanTitle = title.trim().slice(0, 180);
    if (!cleanTitle) {
      setFormError('ফলো-আপ কাজের শিরোনাম লিখুন।');
      return;
    }

    setCreating(true);
    try {
      const assigned = staffList.find((s) => s.uid === assigneeUid);
      const taskId = makeTaskId();
      const parsedDueMs = dueAt ? Date.parse(dueAt) : NaN;
      const formattedDue =
        Number.isFinite(parsedDueMs) && parsedDueMs > 0
          ? new Date(parsedDueMs).toLocaleString('bn-BD', {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })
          : null;
      await setDoc(doc(db, 'tenants', tenantId, 'inboxTasks', taskId), {
        tenantId,
        title: cleanTitle,
        customerName: customerName.trim().slice(0, 120) || null,
        customerPhone: customerPhone.trim().slice(0, 30) || null,
        channel,
        priority,
        status: 'open',
        assigneeUid: assigned?.uid ?? null,
        assigneeName: assigned?.name ?? null,
        note: note.trim().slice(0, 600) || null,
        dueLabel: formattedDue,
        dueAtIso: dueAt || null,
        createdByUid: currentUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTitle('');
      setCustomerName('');
      setCustomerPhone('');
      setDueAt('');
      setPriority('normal');
      setNote('');
      setComposerOpen(false);
      onSavedToast('নতুন ফলো-আপ কাজ ইনবক্সে যুক্ত হয়েছে');
    } catch (err) {
      console.error('Create inbox task failed:', err);
      setFormError('কাজটি সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleItemStatus = async (item: UnifiedInboxItem) => {
    if (!tenantId) return;
    setBusyKey(item.key);
    try {
      const nextStatus = item.status === 'done' ? 'open' : 'done';
      if (item.sourceCollection === 'inboxTasks') {
        await updateDoc(doc(db, 'tenants', tenantId, 'inboxTasks', item.sourceDocId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } else if (
        item.sourceCollection === 'callbackTickets' ||
        item.sourceCollection === 'callbacks'
      ) {
        await updateDoc(doc(db, 'tenants', tenantId, item.sourceCollection, item.sourceDocId), {
          status: nextStatus === 'done' ? 'done' : 'pending',
          updatedAt: serverTimestamp(),
        });
      }
      onSavedToast(nextStatus === 'done' ? 'ফলো-আপ সম্পন্ন চিহ্নিত হয়েছে' : 'আবার খোলা হয়েছে');
    } catch {
      onSavedToast('স্ট্যাটাস আপডেট করা যায়নি');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteTask = async (item: UnifiedInboxItem) => {
    if (!tenantId || item.sourceCollection !== 'inboxTasks') return;
    setBusyKey(item.key);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'inboxTasks', item.sourceDocId));
      onSavedToast('কাজটি মুছে ফেলা হয়েছে');
    } catch {
      onSavedToast('মুছে ফেলা যায়নি');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Inbox className="h-3.5 w-3.5" />
            <span>একীভূত ফলো-আপ কিউ</span>
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            ইনবক্স
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            কলব্যাক টিকেট, মিসড কল ও টিমের ফলো-আপ কাজ এক জায়গায় — বাকি আছে{' '}
            <strong className="text-[#06231E] dark:text-[#E9A426]">{toBanglaNumber(openCount)}টি</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 p-1 bg-[#0E6B5C]/[0.04] dark:bg-[#0A2E27]">
            {(
              [
                { id: 'open' as const, label: 'বাকি আছে' },
                { id: 'done' as const, label: 'সম্পন্ন' },
                { id: 'all' as const, label: 'সব' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStatusFilter(s.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                  statusFilter === s.id
                    ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                    : 'text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setComposerOpen(true);
            }}
            className="xona-btn-primary px-4 py-2 text-xs sm:text-sm cursor-pointer"
          >
            <Plus className="h-4 w-4" strokeWidth={2.3} />
            <span>নতুন কাজ যোগ করুন</span>
          </button>
        </div>
      </header>

      {/* Full-Width Triage Queue */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="যেমন: নাম, ফোন বা নোট দিয়ে খুঁজুন..."
              className="xona-input pl-10 py-2.5 text-sm placeholder:italic"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all' as const, label: 'সব' },
                { id: 'callback' as const, label: 'কলব্যাক' },
                { id: 'missed' as const, label: 'মিসড কল' },
                { id: 'task' as const, label: 'কাজ' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  kindFilter === f.id
                    ? 'border-[#E9A426] bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                    : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="xona-glass p-10 flex items-center justify-center gap-2 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-5 w-5 animate-spin text-[#E9A426]" />
            <span>ইনবক্স লোড হচ্ছে...</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="xona-glass p-10 text-center space-y-3">
            <CheckCircle2 className="mx-auto h-9 w-9 text-[#2FBF71]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              সব ফলো-আপ পরিষ্কার!
            </h2>
            <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              এই ফিল্টারে কোনো অপেক্ষমাণ ফলো-আপ নেই। উপরের বোতাম থেকে নতুন ফলো-আপ কাজ যোগ করতে পারেন।
            </p>
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setComposerOpen(true);
              }}
              className="xona-btn-secondary px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>নতুন কাজ যোগ করুন</span>
            </button>
          </div>
        ) : (
            <div className="space-y-2.5">
              {filteredItems.map((item) => {
                const prio = PRIORITY_BADGE[item.priority];
                const canToggle = item.sourceCollection !== 'calls';
                return (
                  <article
                    key={item.key}
                    className={`xona-glass p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      item.status === 'done' ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {canToggle ? (
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void handleToggleItemStatus(item)}
                          aria-label={item.status === 'done' ? 'আবার খুলুন' : 'সম্পন্ন করুন'}
                          className="mt-0.5 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                        >
                          {item.status === 'done' ? (
                            <CheckCircle2 className="h-5 w-5 text-[#2FBF71]" />
                          ) : (
                            <Circle className="h-5 w-5" />
                          )}
                        </button>
                      ) : (
                        <PhoneMissed className="h-5 w-5 text-[#E4572E] shrink-0 mt-0.5" />
                      )}

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${prio.cls}`}
                          >
                            {item.kind === 'callback'
                              ? 'কলব্যাক'
                              : item.kind === 'missed'
                                ? 'মিসড কল'
                                : prio.label}
                          </span>
                          <h3
                            className={`text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] ${
                              item.status === 'done' ? 'line-through' : ''
                            }`}
                          >
                            {item.title}
                          </h3>
                        </div>

                        <p className="text-xs text-[#355952] dark:text-[#C5DBD5]">
                          <strong>{item.customerName}</strong>
                          {item.customerPhone ? (
                            <span className="font-mono ml-1.5">{item.customerPhone}</span>
                          ) : null}
                          {item.assigneeName ? ` · দায়িত্ব: ${item.assigneeName}` : ''}
                        </p>

                        {item.note && (
                          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] line-clamp-2">
                            {item.note}
                          </p>
                        )}

                        <p className="inline-flex items-center gap-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          <Clock className="h-3 w-3" />
                          <span>{item.createdAtLabel}</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {item.customerPhone && onDialInApp && (
                        <button
                          type="button"
                          onClick={() => onDialInApp(item.customerPhone!)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-3 py-1.5 text-xs font-bold hover:brightness-110 cursor-pointer"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>কল করুন</span>
                        </button>
                      )}
                      {item.sourceCollection === 'inboxTasks' && (
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void handleDeleteTask(item)}
                          aria-label="মুছে ফেলুন"
                          className="p-2 rounded-xl border border-[#E4572E]/25 text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
      </div>

      {/* Create Follow-Up Task Modal / Mobile Bottom Sheet */}
      {composerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="নতুন ফলো-আপ কাজ"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#06231E]/70 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setComposerOpen(false);
          }}
        >
          <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-t-[26px] sm:rounded-[26px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  নতুন ফলো-আপ কাজ
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  যেকোনো কাস্টমার কলব্যাক বা টিম ফলো-আপ এখানে যোগ করুন।
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateTask(e)}
              className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean p-5 space-y-3.5"
            >
              {formError && (
                <p
                  role="alert"
                  className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3 py-2 text-xs text-[#B53714] dark:text-[#FFB09A]"
                >
                  {formError}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  কাজের বিবরণ *
                </label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="যেমন: ডেলিভারি ঠিকানা নিশ্চিত করতে কল"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    কাস্টমারের নাম (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="যেমন: নাজমুল হাসান"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    ফোন নম্বর (ঐচ্ছিক)
                  </label>
                  <input
                    type="tel"
                    maxLength={30}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="যেমন: 017XXXXXXXX"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    চ্যানেল
                  </label>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as InboxTaskChannel)}
                    className="xona-input text-xs"
                  >
                    <option value="call">ফোন কল</option>
                    <option value="callback">কলব্যাক</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="order">অর্ডার</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    অগ্রাধিকার
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as InboxTaskPriority)}
                    className="xona-input text-xs"
                  >
                    <option value="normal">সাধারণ</option>
                    <option value="high">জরুরি</option>
                    <option value="low">কম</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    দায়িত্বপ্রাপ্ত স্টাফ (ঐচ্ছিক)
                  </label>
                  <select
                    value={assigneeUid}
                    onChange={(e) => setAssigneeUid(e.target.value)}
                    className="xona-input text-xs"
                  >
                    <option value="">যে কেউ</option>
                    {staffList.map((st) => (
                      <option key={st.uid} value={st.uid}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    সময়সীমা (ঐচ্ছিক)
                  </label>
                  <input
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                    className="xona-input text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  নোট (ঐচ্ছিক)
                </label>
                <textarea
                  rows={2}
                  maxLength={600}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="যেমন: সন্ধ্যার পর কল করে ঠিকানা নিশ্চিত করুন..."
                  className="xona-input text-xs placeholder:italic"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                >
                  {creating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>যুক্ত হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" strokeWidth={2.3} />
                      <span>ইনবক্সে যোগ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
