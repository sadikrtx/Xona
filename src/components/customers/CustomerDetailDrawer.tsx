import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Plus,
  RotateCcw,
  Send,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  formatBanglaDateTimeWithSeparator,
  formatDurationDigits,
  formatShortBanglaDate,
  formatSourceLabel,
  getCallDate,
  getCallOutcomeBadgeMeta,
  parseDateValue,
  parseTranscriptLines,
} from '../../lib/callHistoryUtils';
import {
  addCustomerNote,
  buildPhoneQueryVariants,
  buildWhatsAppHref,
  deleteCustomerCardOnly,
  formatBdtCompact,
  updateCustomerCrmFields,
} from '../../lib/customerCrmUtils';
import {
  toBanglaNumber,
  type CampaignRecord,
  type CustomerNoteRecord,
  type CustomerRecord,
  type TenantCallRecord,
} from '../../types/xona';

interface CustomerDetailDrawerProps {
  customer: CustomerRecord | null;
  tenantId: string;
  actorUid: string;
  actorName: string;
  isOwner: boolean;
  anonymiseCallsOnDelete: boolean;
  onClose: () => void;
  onDialAction: (phone: string, name: string, mode: 'ai' | 'staff') => void;
  onDeleted: (customerId: string, feedbackText: string) => void;
}

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

const DRAWER_INPUT_CLASS =
  'w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-[#06231E] dark:text-[#FAF6F0] placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]';

export const CustomerDetailDrawer: React.FC<CustomerDetailDrawerProps> = ({
  customer,
  tenantId,
  actorUid,
  actorName,
  isOwner,
  anonymiseCallsOnDelete,
  onClose,
  onDialAction,
  onDeleted,
}) => {
  const [nameInput, setNameInput] = useState('');
  const [preferredTimeInput, setPreferredTimeInput] = useState('');
  const [addressInput, setAddressInput] = useState('');
  const [tagsList, setTagsList] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');

  // Unified autosave state for profile fields, tags, and DNC toggle
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [togglingDnc, setTogglingDnc] = useState(false);

  const [notes, setNotes] = useState<CustomerNoteRecord[]>([]);
  const [noteInput, setNoteInput] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteFeedback, setNoteFeedback] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  const [callTimeline, setCallTimeline] = useState<TenantCallRecord[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);

  const [campaignPickerOpen, setCampaignPickerOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [campaignFeedback, setCampaignFeedback] = useState<string | null>(null);
  const [addingToCampaignId, setAddingToCampaignId] = useState<string | null>(null);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingCard, setDeletingCard] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const activeCustomerIdRef = useRef<string | null>(null);
  const lastSavedProfileRef = useRef<{
    name: string;
    preferredTime: string;
    address: string;
  }>({ name: '', preferredTime: '', address: '' });
  const autosaveTimerRef = useRef<number | null>(null);

  // Sync local inputs only when switching to a different customer (never clobber mid-typing edits)
  useEffect(() => {
    if (!customer) {
      activeCustomerIdRef.current = null;
      return;
    }

    if (activeCustomerIdRef.current !== customer.id) {
      activeCustomerIdRef.current = customer.id;
      const initialName = customer.name || '';
      const initialPref = customer.preferredTime || '';
      const initialAddr = customer.address || '';
      setNameInput(initialName);
      setPreferredTimeInput(initialPref);
      setAddressInput(initialAddr);
      lastSavedProfileRef.current = {
        name: initialName,
        preferredTime: initialPref,
        address: initialAddr,
      };
      setTagsList(Array.isArray(customer.tags) ? customer.tags : []);
      setNewTagInput('');
      setSaveStatus('idle');
      setSaveErrorMsg(null);
      setNoteInput('');
      setNoteFeedback(null);
      setNoteError(null);
      setConfirmDeleteOpen(false);
      setDeleteError(null);
      setCampaignPickerOpen(false);
      setCampaignFeedback(null);
      setExpandedCallId(null);
    } else if (Array.isArray(customer.tags)) {
      // Keep tags synced if updated from another tab/user
      setTagsList(customer.tags);
    }
  }, [customer]);

  const customerId = customer?.id ?? null;

  const persistProfileFields = useCallback(
    async (
      nextValues: { name: string; preferredTime: string; address: string },
      force = false,
    ) => {
      if (!customerId || !tenantId) return;
      const prev = lastSavedProfileRef.current;
      const unchanged =
        nextValues.name.trim() === prev.name.trim() &&
        nextValues.preferredTime.trim() === prev.preferredTime.trim() &&
        nextValues.address.trim() === prev.address.trim();
      if (!force && unchanged) return;

      setSaveStatus('saving');
      setSaveErrorMsg(null);
      try {
        await updateCustomerCrmFields(db, tenantId, customerId, {
          name: nextValues.name,
          preferredTime: nextValues.preferredTime,
          address: nextValues.address,
        });
        lastSavedProfileRef.current = {
          name: nextValues.name,
          preferredTime: nextValues.preferredTime,
          address: nextValues.address,
        };
        setSaveStatus('saved');
      } catch (err) {
        console.error('Update customer fields error:', err);
        setSaveStatus('error');
        setSaveErrorMsg('তথ্য সেভ করা যায়নি। পুনরায় চেষ্টা করুন।');
      }
    },
    [customerId, tenantId],
  );

  // Debounced autosave (750ms) when text fields change
  useEffect(() => {
    if (!customerId || activeCustomerIdRef.current !== customerId) return;
    const prev = lastSavedProfileRef.current;
    const dirty =
      nameInput.trim() !== prev.name.trim() ||
      preferredTimeInput.trim() !== prev.preferredTime.trim() ||
      addressInput.trim() !== prev.address.trim();

    if (!dirty) return;

    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      void persistProfileFields({
        name: nameInput,
        preferredTime: preferredTimeInput,
        address: addressInput,
      });
    }, 750);

    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [addressInput, customerId, nameInput, persistProfileFields, preferredTimeInput]);

  // Listen to notes subcollection for active customer
  useEffect(() => {
    if (!customerId || !tenantId) {
      setNotes([]);
      return;
    }

    const q = query(
      collection(db, 'tenants', tenantId, 'customers', customerId, 'notes'),
      orderBy('createdAt', 'desc'),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setNotes(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CustomerNoteRecord, 'id'>),
          })),
        );
      },
      (err) => {
        console.warn('Customer notes listener error:', err);
      },
    );
    return () => unsub();
  }, [customerId, tenantId]);

  // Load chronological call timeline matching this customer's normalized phone variants
  const customerPhone = customer?.normalizedPhone ?? null;
  useEffect(() => {
    if (!customerPhone || !tenantId) {
      setCallTimeline([]);
      return;
    }

    let cancelled = false;
    setLoadingCalls(true);

    const loadCalls = async () => {
      try {
        const variants = buildPhoneQueryVariants(customerPhone);
        const snap = await getDocs(
          query(
            collection(db, 'tenants', tenantId, 'calls'),
            where('customerPhone', 'in', variants),
            limit(40),
          ),
        );
        if (cancelled) return;
        const rows = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantCallRecord, 'id'>),
          }))
          .sort((a, b) => {
            const msA = getCallDate(a)?.getTime() ?? 0;
            const msB = getCallDate(b)?.getTime() ?? 0;
            return msB - msA;
          });
        setCallTimeline(rows);
      } catch (err) {
        console.warn('Could not fetch customer call timeline:', err);
        if (!cancelled) setCallTimeline([]);
      } finally {
        if (!cancelled) setLoadingCalls(false);
      }
    };

    void loadCalls();
    return () => {
      cancelled = true;
    };
  }, [customerPhone, tenantId]);

  // Load campaigns lazily when owner opens campaign picker
  useEffect(() => {
    if (!campaignPickerOpen || !isOwner || !tenantId) return;
    let cancelled = false;
    getDocs(
      query(
        collection(db, 'tenants', tenantId, 'campaigns'),
        orderBy('createdAt', 'desc'),
        limit(20),
      ),
    )
      .then((snap) => {
        if (cancelled) return;
        setCampaigns(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CampaignRecord, 'id'>),
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setCampaigns([]);
      });
    return () => {
      cancelled = true;
    };
  }, [campaignPickerOpen, isOwner, tenantId]);

  if (!customer) return null;

  const waHref = buildWhatsAppHref(customer.normalizedPhone);
  const firstCallDate = parseDateValue(customer.firstCallAt);
  const lastCallDate = parseDateValue(customer.lastCallAt);

  const flushProfileAutosave = () => {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    void persistProfileFields({
      name: nameInput,
      preferredTime: preferredTimeInput,
      address: addressInput,
    });
  };

  const handleRetrySave = () => {
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    setSaveStatus('saving');
    setSaveErrorMsg(null);
    void updateCustomerCrmFields(db, tenantId, customer.id, {
      name: nameInput,
      preferredTime: preferredTimeInput,
      address: addressInput,
      tags: tagsList,
    })
      .then(() => {
        lastSavedProfileRef.current = {
          name: nameInput,
          preferredTime: preferredTimeInput,
          address: addressInput,
        };
        setSaveStatus('saved');
      })
      .catch((err) => {
        console.error('Retry customer save error:', err);
        setSaveStatus('error');
        setSaveErrorMsg('তথ্য সেভ করা যায়নি। পুনরায় চেষ্টা করুন।');
      });
  };

  const handleAddTag = async () => {
    const clean = newTagInput.trim().slice(0, 40);
    if (!clean || tagsList.includes(clean)) {
      setNewTagInput('');
      return;
    }
    const previous = tagsList;
    const updated = [...tagsList, clean].slice(0, 20);
    setTagsList(updated);
    setNewTagInput('');
    setSaveStatus('saving');
    setSaveErrorMsg(null);
    try {
      await updateCustomerCrmFields(db, tenantId, customer.id, { tags: updated });
      setSaveStatus('saved');
    } catch (err) {
      console.error('Add tag error:', err);
      setTagsList(previous);
      setSaveStatus('error');
      setSaveErrorMsg('ট্যাগ সংরক্ষণ করা যায়নি। পুনরায় চেষ্টা করুন।');
    }
  };

  const handleRemoveTag = async (tagToRemove: string) => {
    const previous = tagsList;
    const updated = tagsList.filter((t) => t !== tagToRemove);
    setTagsList(updated);
    setSaveStatus('saving');
    setSaveErrorMsg(null);
    try {
      await updateCustomerCrmFields(db, tenantId, customer.id, { tags: updated });
      setSaveStatus('saved');
    } catch (err) {
      console.error('Remove tag error:', err);
      setTagsList(previous);
      setSaveStatus('error');
      setSaveErrorMsg('ট্যাগ সরানো যায়নি। পুনরায় চেষ্টা করুন।');
    }
  };

  const handleToggleDnc = async () => {
    if (togglingDnc) return;
    setTogglingDnc(true);
    setSaveStatus('saving');
    setSaveErrorMsg(null);
    try {
      await updateCustomerCrmFields(db, tenantId, customer.id, {
        doNotCall: !customer.doNotCall,
      });
      setSaveStatus('saved');
    } catch (err) {
      console.error('Failed toggling DNC:', err);
      setSaveStatus('error');
      setSaveErrorMsg('কল নিষেধ স্ট্যাটাস আপডেট করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setTogglingDnc(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim() || savingNote) return;
    setSavingNote(true);
    setNoteFeedback(null);
    setNoteError(null);
    try {
      await addCustomerNote(db, {
        tenantId,
        customerId: customer.id,
        text: noteInput,
        authorUid: actorUid,
        authorName: actorName,
      });
      setNoteInput('');
      setNoteFeedback('নোট সংরক্ষিত হয়েছে');
    } catch (err) {
      console.error('Add note failed:', err);
      setNoteError('নোট সেভ করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setSavingNote(false);
    }
  };

  const handleAddCustomerToCampaign = async (campaign: CampaignRecord) => {
    if (customer.doNotCall) {
      setCampaignFeedback('এই নাম্বারটি "কল করবেন না" তালিকায় থাকায় ক্যাম্পেইনে যোগ করা যাবে না।');
      return;
    }
    setAddingToCampaignId(campaign.id);
    setCampaignFeedback(null);
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, 'tenants', tenantId, 'campaigns', campaign.id, 'queue'),
          where('phone', '==', customer.normalizedPhone),
          limit(1),
        ),
      );
      if (!existingSnap.empty) {
        setCampaignFeedback(`"${campaign.name}" ক্যাম্পেইনে এই নাম্বারটি ইতিমধ্যেই আছে।`);
        setAddingToCampaignId(null);
        return;
      }

      await addDoc(collection(db, 'tenants', tenantId, 'campaigns', campaign.id, 'queue'), {
        campaignId: campaign.id,
        tenantId,
        name: (nameInput.trim() || customer.name.trim() || customer.normalizedPhone).slice(0, 120),
        phone: customer.normalizedPhone,
        orderId: '',
        amount: 0,
        status: 'pending',
        attempts: 0,
        lastAttemptAt: null,
        nextRetryAt: null,
        outcomeNote: null,
        callId: null,
        webhookStatus: null,
        webhookCode: null,
        webhookError: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCampaignFeedback(`"${campaign.name}" ক্যাম্পেইনে সফলভাবে যোগ হয়েছে।`);
    } catch (err) {
      console.error('Add to campaign failed:', err);
      setCampaignFeedback('ক্যাম্পেইনে যোগ করা যায়নি।');
    } finally {
      setAddingToCampaignId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (deletingCard) return;
    setDeletingCard(true);
    setDeleteError(null);
    try {
      const res = await deleteCustomerCardOnly(db, tenantId, customer, anonymiseCallsOnDelete);
      const msg = anonymiseCallsOnDelete
        ? `কার্ড মুছে ফেলা হয়েছে (${toBanglaNumber(res.anonymisedCalls)}টি কলের নাম গোপন করা হয়েছে)`
        : 'কাস্টমার কার্ড মুছে ফেলা হয়েছে (কল হিস্ট্রি অক্ষত আছে)';
      onDeleted(customer.id, msg);
    } catch (err) {
      console.error('Delete customer card error:', err);
      setDeleteError('কাস্টমার কার্ড মুছে ফেলা যায়নি। পুনরায় চেষ্টা করুন।');
      setDeletingCard(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="কাস্টমার প্রোফাইল"
    >
      <div className="flex-1" onClick={onClose} />
      <aside className="w-full max-w-xl h-full bg-[#FAF6F0] dark:bg-[#09201C] text-[#06231E] dark:text-[#FAF6F0] border-l border-[#D8CBBB] dark:border-[#17463E] shadow-2xl flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-[#D8CBBB] dark:border-[#17463E] flex items-start justify-between gap-3 bg-[#F3ECE1]/60 dark:bg-[#0B2823]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-extrabold tracking-tight truncate">
                {nameInput.trim() || customer.name || 'নাম অজানা কাস্টমার'}
              </h2>
              {customer.doNotCall && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#E4572E]/15 text-[#B53714] dark:text-[#FF9E82]">
                  কল নিষেধ
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#355952] dark:text-[#A3C2BB] xona-digits">
              <span className="font-mono font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {customer.normalizedPhone}
              </span>
              <span>·</span>
              <span>{customer.operator}</span>
              <span>·</span>
              <span>প্রথম কল: {formatShortBanglaDate(firstCallDate)}</span>
              <span>·</span>
              <span>শেষ কল: {formatShortBanglaDate(lastCallDate)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[#0E6B5C]/10 dark:hover:bg-[#17463E] transition-colors shrink-0"
            aria-label="ড্রয়ার বন্ধ করুন"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Compact Ledger Summary */}
          <div className="grid grid-cols-4 gap-2 rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-3 text-center">
            <div>
              <div className="text-[11px] text-[#355952] dark:text-[#96B9B2]">মোট কল</div>
              <div className="text-base font-extrabold xona-digits">
                {toBanglaNumber(customer.totalCalls || 0)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#355952] dark:text-[#96B9B2]">কনফার্ম</div>
              <div className="text-base font-extrabold xona-digits text-[#1D884F] dark:text-[#6EE7A8]">
                {toBanglaNumber(customer.confirmedOrders || 0)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#355952] dark:text-[#96B9B2]">বাতিল</div>
              <div className="text-base font-extrabold xona-digits text-[#B53714] dark:text-[#FF9E82]">
                {toBanglaNumber(customer.cancelledOrders || 0)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#355952] dark:text-[#96B9B2]">মোট অর্ডার</div>
              <div className="text-base font-extrabold xona-digits text-[#9A650B] dark:text-[#E9A426]">
                {formatBdtCompact(customer.totalValueBdt || 0)}
              </div>
            </div>
          </div>

          {/* One-Tap Action Bar */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={customer.doNotCall}
                onClick={() =>
                  onDialAction(customer.normalizedPhone, nameInput.trim() || customer.name, 'ai')
                }
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0E6B5C] hover:bg-[#0B564A] disabled:opacity-45 text-[#FAF6F0] text-xs font-bold transition-colors"
              >
                <Bot className="w-4 h-4 shrink-0" />
                <span>AI কল</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onDialAction(customer.normalizedPhone, nameInput.trim() || customer.name, 'staff')
                }
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#0E6B5C] text-[#0E6B5C] dark:text-[#7CEAD0] hover:bg-[#0E6B5C]/10 text-xs font-bold transition-colors"
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span>স্টাফ কল</span>
              </button>

              {waHref ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-[#2FBF71]/50 text-[#187A45] dark:text-[#6EE7A8] hover:bg-[#2FBF71]/10 text-xs font-bold transition-colors"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>WhatsApp</span>
                </a>
              ) : (
                <span />
              )}

              <button
                type="button"
                disabled={togglingDnc}
                onClick={() => void handleToggleDnc()}
                className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border text-xs font-bold transition-colors disabled:opacity-50 ${
                  customer.doNotCall
                    ? 'border-[#2FBF71] bg-[#2FBF71]/14 text-[#187A45] dark:text-[#6EE7A8]'
                    : 'border-[#E4572E]/50 text-[#B53714] dark:text-[#FF9E82] hover:bg-[#E4572E]/10'
                }`}
              >
                {togglingDnc ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  <Ban className="w-4 h-4 shrink-0" />
                )}
                <span>{customer.doNotCall ? 'কল চালু করুন' : 'কল করবেন না'}</span>
              </button>
            </div>

            {isOwner && (
              <div>
                <button
                  type="button"
                  disabled={customer.doNotCall}
                  onClick={() => setCampaignPickerOpen((prev) => !prev)}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] hover:border-[#0E6B5C] disabled:opacity-45 text-xs font-bold transition-colors"
                >
                  <Megaphone className="w-4 h-4 text-[#E9A426]" />
                  <span>ক্যাম্পেইনে যোগ করুন</span>
                </button>

                {campaignPickerOpen && (
                  <div className="mt-2 rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-3 space-y-2">
                    <div className="text-xs font-bold text-[#355952] dark:text-[#B9CFC9]">
                      কোন ক্যাম্পেইনে যোগ করবেন?
                    </div>
                    {campaignFeedback && (
                      <div className="text-xs font-semibold text-[#0E6B5C] dark:text-[#7CEAD0]">
                        {campaignFeedback}
                      </div>
                    )}
                    {campaigns.length === 0 ? (
                      <p className="text-xs text-[#355952] dark:text-[#96B9B2]">
                        কোনো ক্যাম্পেইন তৈরি করা নেই। ক্যাম্পেইন ট্যাব থেকে নতুন ক্যাম্পেইন তৈরি করুন।
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto">
                        {campaigns.map((camp) => (
                          <button
                            key={camp.id}
                            type="button"
                            disabled={addingToCampaignId === camp.id}
                            onClick={() => void handleAddCustomerToCampaign(camp)}
                            className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#0E6B5C]/10 flex items-center justify-between text-xs font-semibold transition-colors"
                          >
                            <span className="truncate">{camp.name}</span>
                            <span className="text-[#0E6B5C] dark:text-[#7CEAD0] font-bold shrink-0">
                              {addingToCampaignId === camp.id ? 'যোগ হচ্ছে...' : '+ যোগ'}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Unified Autosave Metadata & Tags */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              flushProfileAutosave();
            }}
            className="rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#355952] dark:text-[#A3C2BB]">
                কাস্টমারের তথ্য ও ট্যাগ
              </h3>

              {/* Single transparent autosave status indicator */}
              <div role="status" aria-live="polite" className="flex items-center gap-1.5 text-[11px] font-bold">
                {saveStatus === 'saving' && (
                  <span className="inline-flex items-center gap-1 text-[#355952] dark:text-[#A3C2BB]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    সেভ হচ্ছে...
                  </span>
                )}
                {saveStatus === 'saved' && (
                  <span className="inline-flex items-center gap-1 text-[#1D884F] dark:text-[#6EE7A8]">
                    <Check className="w-3.5 h-3.5" />
                    স্বয়ংক্রিয়ভাবে সংরক্ষিত
                  </span>
                )}
                {saveStatus === 'idle' && (
                  <span className="font-medium text-[#6E8B84] dark:text-[#8FB0A8]">
                    পরিবর্তন স্বয়ংক্রিয়ভাবে সেভ হয়
                  </span>
                )}
                {saveStatus === 'error' && (
                  <button
                    type="button"
                    onClick={handleRetrySave}
                    className="inline-flex items-center gap-1 text-[#B53714] dark:text-[#FF9E82] hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    পুনরায় চেষ্টা করুন
                  </button>
                )}
              </div>
            </div>

            {saveStatus === 'error' && saveErrorMsg && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3 py-2 text-xs font-semibold text-[#B53714] dark:text-[#FF9E82]"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{saveErrorMsg}</span>
              </div>
            )}

            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-bold text-[#355952] dark:text-[#96B9B2] mb-1">
                  নাম
                </label>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onBlur={flushProfileAutosave}
                  placeholder="নাম লেখা নেই — এখানে লিখুন..."
                  className={`${DRAWER_INPUT_CLASS} text-sm`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-bold text-[#355952] dark:text-[#96B9B2] mb-1">
                    <Clock className="w-3 h-3" />
                    পছন্দের সময়
                  </label>
                  <input
                    type="text"
                    value={preferredTimeInput}
                    onChange={(e) => setPreferredTimeInput(e.target.value)}
                    onBlur={flushProfileAutosave}
                    placeholder="উদাহরণ: বিকাল ৫টা–৮টা"
                    className={`${DRAWER_INPUT_CLASS} text-xs`}
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-bold text-[#355952] dark:text-[#96B9B2] mb-1">
                    <MapPin className="w-3 h-3" />
                    ঠিকানা
                  </label>
                  <input
                    type="text"
                    value={addressInput}
                    onChange={(e) => setAddressInput(e.target.value)}
                    onBlur={flushProfileAutosave}
                    placeholder="ডেলিভারি ঠিকানা লিখুন..."
                    className={`${DRAWER_INPUT_CLASS} text-xs`}
                  />
                </div>
              </div>

              {/* Tags (same unified autosave model) */}
              <div>
                <label className="flex items-center gap-1 text-[11px] font-bold text-[#355952] dark:text-[#96B9B2] mb-1.5">
                  <Tag className="w-3 h-3" />
                  ট্যাগ
                </label>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {tagsList.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0]"
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveTag(tag)}
                        className="hover:text-[#E4572E]"
                        aria-label={`${tag} মুছুন`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {tagsList.length === 0 && (
                    <span className="text-[11px] italic text-[#6E8B84] dark:text-[#8FB0A8]">
                      কোনো ট্যাগ যোগ করা হয়নি
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddTag();
                      }
                    }}
                    placeholder="নতুন ট্যাগ লিখুন (যেমন: নিয়মিত, ঢাকা)..."
                    className={`${DRAWER_INPUT_CLASS} flex-1 py-1.5 text-xs`}
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddTag()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#F2ECE1] dark:bg-[#17463E] text-xs font-bold hover:bg-[#0E6B5C] hover:text-[#FAF6F0] transition-colors shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    ট্যাগ
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Staff Notes */}
          <div className="rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#355952] dark:text-[#A3C2BB] xona-digits">
                স্টাফ নোট ({toBanglaNumber(notes.length)})
              </h3>
              {noteFeedback && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1D884F] dark:text-[#6EE7A8]">
                  <Check className="w-3.5 h-3.5" />
                  {noteFeedback}
                </span>
              )}
            </div>

            {noteError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3 py-2 text-xs font-semibold text-[#B53714] dark:text-[#FF9E82]"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{noteError}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleAddNote(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={noteInput}
                onChange={(e) => {
                  setNoteInput(e.target.value);
                  if (noteFeedback) setNoteFeedback(null);
                  if (noteError) setNoteError(null);
                }}
                placeholder="কাস্টমার সম্পর্কে নতুন নোট লিখুন..."
                className={`${DRAWER_INPUT_CLASS} flex-1 text-xs`}
              />
              <button
                type="submit"
                disabled={!noteInput.trim() || savingNote}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#E9A426] hover:bg-[#D99117] disabled:opacity-50 text-[#06231E] text-xs font-extrabold transition-colors shrink-0"
              >
                {savingNote ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                যোগ
              </button>
            </form>

            {notes.length === 0 ? (
              <p className="text-xs italic text-[#6E8B84] dark:text-[#8FB0A8]">
                এখনো কোনো নোট লেখা হয়নি।
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {notes.map((n) => {
                  const dt = parseDateValue(n.createdAt);
                  return (
                    <div
                      key={n.id}
                      className="rounded-xl bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 border border-[#D8CBBB]/60 dark:border-[#17463E]"
                    >
                      <p className="text-xs leading-relaxed whitespace-pre-wrap">{n.text}</p>
                      <div className="mt-1 text-[10px] text-[#355952] dark:text-[#96B9B2] xona-digits">
                        {n.authorName} · {formatBanglaDateTimeWithSeparator(dt)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chronological Call Timeline */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#355952] dark:text-[#A3C2BB] xona-digits">
              কলের ইতিহাস ({toBanglaNumber(callTimeline.length)})
            </h3>

            {loadingCalls ? (
              <p className="text-xs text-[#355952] dark:text-[#96B9B2]">কল হিস্ট্রি লোড হচ্ছে...</p>
            ) : callTimeline.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#D8CBBB] dark:border-[#17463E] p-4 text-xs text-[#355952] dark:text-[#96B9B2]">
                এই নাম্বারের বিস্তারিত কল লগ এখনো পাওয়া যায়নি।
                {customer.lastCallSummary ? (
                  <p className="mt-2 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    সর্বশেষ সারাংশ: {customer.lastCallSummary}
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2">
                {callTimeline.map((call) => {
                  const cDate = getCallDate(call);
                  const turns = parseTranscriptLines(call.transcript);
                  const isExpanded = expandedCallId === call.id;
                  const outcomeMeta = getCallOutcomeBadgeMeta(call);
                  return (
                    <div
                      key={call.id}
                      className="rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#0B2823] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold xona-digits">
                            {formatSourceLabel(call.source, call.isTest)}{' '}
                            <span className="font-normal text-[#355952] dark:text-[#96B9B2]">
                              · {formatBanglaDateTimeWithSeparator(cDate)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#355952] dark:text-[#A3C2BB] xona-digits mt-0.5">
                            <span>সময়কাল {formatDurationDigits(call.durationSeconds)}</span>
                            <span>·</span>
                            <span
                              className={`font-bold ${
                                outcomeMeta.category === 'confirmed'
                                  ? 'text-[#1D884F] dark:text-[#6EE7A8]'
                                  : outcomeMeta.category === 'cancelled' ||
                                      outcomeMeta.category === 'missed'
                                    ? 'text-[#B53714] dark:text-[#FF9E82]'
                                    : outcomeMeta.category === 'handoff'
                                      ? 'text-[#9A650B] dark:text-[#E9A426]'
                                      : 'text-[#0E6B5C] dark:text-[#7CEAD0]'
                              }`}
                            >
                              {outcomeMeta.label}
                            </span>
                          </div>
                        </div>

                        {turns.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedCallId(isExpanded ? null : call.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#7CEAD0] shrink-0"
                          >
                            <span>{isExpanded ? 'কথোপকথন লুকান' : 'কথোপকথন'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {call.summary && (
                        <p className="mt-2 text-xs leading-relaxed text-[#06231E] dark:text-[#E7F0ED]">
                          {call.summary}
                        </p>
                      )}

                      {isExpanded && turns.length > 0 && (
                        <div className="mt-3 pt-2.5 border-t border-[#D8CBBB]/60 dark:border-[#17463E] space-y-1.5">
                          {turns.map((t) => (
                            <div key={t.id} className="text-xs">
                              <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                                {t.speaker === 'customer'
                                  ? 'কাস্টমার: '
                                  : t.speaker === 'ai'
                                    ? 'AI: '
                                    : ''}
                              </span>
                              <span>{t.text}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Delete Customer Card Only */}
          <div className="pt-2 border-t border-[#D8CBBB]/70 dark:border-[#17463E]">
            {!confirmDeleteOpen ? (
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B53714] dark:text-[#FF9E82] hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" />
                কাস্টমার কার্ড মুছে ফেলুন
              </button>
            ) : (
              <div className="rounded-2xl border border-[#E4572E]/50 bg-[#E4572E]/10 p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-[#B53714] dark:text-[#FF9E82]">
                  শুধু CRM কার্ড ও নোট মুছে যাবে।{' '}
                  {anonymiseCallsOnDelete
                    ? 'সেটিংস অনুযায়ী কল হিস্ট্রিতে কাস্টমারের নাম গোপন ("অজ্ঞাত কাস্টমার") করা হবে।'
                    : 'কল হিস্ট্রি আগের মতোই অক্ষত থাকবে।'}
                </p>
                {deleteError && (
                  <p role="alert" className="text-xs font-bold text-[#B53714] dark:text-[#FF9E82]">
                    {deleteError}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleConfirmDelete()}
                    disabled={deletingCard}
                    className="px-3.5 py-2 rounded-xl bg-[#E4572E] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {deletingCard ? 'মুছে ফেলা হচ্ছে...' : 'হ্যাঁ, কার্ড মুছুন'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteOpen(false);
                      setDeleteError(null);
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold text-[#355952] dark:text-[#B9CFC9]"
                  >
                    বাতিল
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
