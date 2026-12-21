import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  CreditCard,
  Eye,
  FileText,
  FolderOpen,
  HelpCircle,
  History,
  LayoutGrid,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import {
  addDoc,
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
  where,
  writeBatch,
} from 'firebase/firestore';
import { aggregateUnansweredQuestions } from '../../lib/callHistoryUtils';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  formatBanglaDateTime,
  KNOWLEDGE_CATEGORIES,
  SUGGESTED_QUESTIONS,
  toBanglaNumber,
  type KnowledgeCategoryId,
  type KnowledgeItemRecord,
  type KnowledgeItemType,
  type KnowledgeVersionRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';
import { CountUpNumber } from '../CountUpNumber';
import { AiRulesBoard } from './AiRulesBoard';
import {
  AnswerPreviewPhoneFrame,
  AnswerPreviewSheet,
} from './AnswerPreviewPhone';
import { KnowledgeImportModal } from './KnowledgeImportModal';
import {
  DeleteKnowledgeDialog,
  KnowledgeItemModal,
  splitKnowledgeBody,
  type KnowledgeItemDraft,
} from './KnowledgeItemModal';
import { KnowledgeQuickTestBox } from './KnowledgeQuickTestBox';
import { TeachAnswerModal } from '../history/TeachAnswerModal';
import { UnansweredTeachBoard } from '../history/UnansweredTeachBoard';
import { LiveDataCard } from './LiveDataCard';

type KnowledgeSubtab = 'library' | 'live-data' | 'preview' | 'rules' | 'unanswered';
type KnowledgeFilterChipId =
  | 'all'
  | 'faq'
  | 'products'
  | 'delivery'
  | 'payment'
  | 'policy'
  | 'business'
  | 'other';
type StatusFilterId = 'all' | 'active' | 'inactive';

interface KnowledgeTabViewProps {
  tenant: TenantRecord | null;
  urlSubtab?: string;
  onSelectSubtab?: (subtab: KnowledgeSubtab) => void;
}

const CATEGORY_ICONS: Record<KnowledgeCategoryId, typeof Building2> = {
  business: Building2,
  products: Package,
  delivery: Truck,
  returns: RotateCcw,
  payment: CreditCard,
  order_process: ClipboardList,
  other: FolderOpen,
};

const FILTER_CHIPS: {
  id: KnowledgeFilterChipId;
  label: string;
  icon: typeof LayoutGrid;
  defaultCategory?: KnowledgeCategoryId;
  defaultType?: KnowledgeItemType;
  match: (item: KnowledgeItemRecord) => boolean;
}[] = [
  {
    id: 'all',
    label: 'সব',
    icon: LayoutGrid,
    match: () => true,
  },
  {
    id: 'faq',
    label: 'FAQ',
    icon: HelpCircle,
    defaultType: 'faq',
    match: (item) => item.type === 'faq',
  },
  {
    id: 'products',
    label: 'পণ্য',
    icon: Package,
    defaultCategory: 'products',
    match: (item) => item.category === 'products',
  },
  {
    id: 'delivery',
    label: 'ডেলিভারি',
    icon: Truck,
    defaultCategory: 'delivery',
    match: (item) => item.category === 'delivery',
  },
  {
    id: 'payment',
    label: 'পেমেন্ট',
    icon: CreditCard,
    defaultCategory: 'payment',
    match: (item) => item.category === 'payment',
  },
  {
    id: 'policy',
    label: 'নীতি',
    icon: ShieldCheck,
    defaultCategory: 'returns',
    match: (item) =>
      item.category === 'returns' || item.category === 'order_process',
  },
  {
    id: 'business',
    label: 'ব্যবসা',
    icon: Building2,
    defaultCategory: 'business',
    match: (item) => item.category === 'business',
  },
  {
    id: 'other',
    label: 'অন্যান্য',
    icon: FolderOpen,
    defaultCategory: 'other',
    match: (item) => item.category === 'other',
  },
];

function generateItemId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `kn_${Date.now().toString(36)}_${rand}`;
}

function KnowledgeEmptyIllustration() {
  return (
    <svg
      viewBox="0 0 180 130"
      className="mx-auto h-28 w-40 sm:h-32 sm:w-44"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="90" cy="65" r="52" className="fill-[#0E6B5C]/10 dark:fill-[#0E6B5C]/30" />
      <circle cx="132" cy="34" r="14" className="fill-[#E9A426]/22" />
      <rect
        x="42"
        y="36"
        width="96"
        height="68"
        rx="14"
        className="fill-[#FAF6F0] stroke-[#0E6B5C]/35 dark:fill-[#0A2E27] dark:stroke-[#6EE7C8]/35"
        strokeWidth="2.5"
      />
      <path
        d="M90 38V102"
        className="stroke-[#0E6B5C]/25 dark:stroke-[#6EE7C8]/25"
        strokeWidth="2"
      />
      <rect x="54" y="52" width="26" height="5" rx="2.5" className="fill-[#0E6B5C]/45 dark:fill-[#6EE7C8]/45" />
      <rect x="54" y="63" width="22" height="4" rx="2" className="fill-[#0E6B5C]/22 dark:fill-[#FAF6F0]/22" />
      <rect x="54" y="73" width="24" height="4" rx="2" className="fill-[#0E6B5C]/22 dark:fill-[#FAF6F0]/22" />
      <rect x="100" y="52" width="26" height="5" rx="2.5" className="fill-[#E9A426]/85" />
      <rect x="100" y="63" width="22" height="4" rx="2" className="fill-[#0E6B5C]/22 dark:fill-[#FAF6F0]/22" />
      <rect x="100" y="73" width="24" height="4" rx="2" className="fill-[#0E6B5C]/22 dark:fill-[#FAF6F0]/22" />
      <circle cx="132" cy="34" r="6" className="fill-[#E9A426]" />
      <path d="M132 30.5V37.5M128.5 34H135.5" stroke="#06231E" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function KnowledgeTabView({
  tenant,
  urlSubtab,
  onSelectSubtab,
}: KnowledgeTabViewProps) {
  const tenantId = tenant?.tenantId;
  const location = useLocation();

  const routeSubtab = useMemo(() => {
    const parts = location.pathname.replace(/^\/app\/?/, '').split('/').filter(Boolean);
    return parts[0] === 'knowledge' ? parts[1] : undefined;
  }, [location.pathname]);

  const effectiveSubtab = routeSubtab ?? urlSubtab;

  const activeSubtab: KnowledgeSubtab =
    effectiveSubtab === 'live-data' ||
    effectiveSubtab === 'preview' ||
    effectiveSubtab === 'rules' ||
    effectiveSubtab === 'unanswered'
      ? effectiveSubtab
      : effectiveSubtab === 'teach'
        ? 'unanswered'
        : 'library';

  const setSubtab = (next: KnowledgeSubtab) => {
    if (onSelectSubtab) {
      onSelectSubtab(next);
    }
  };

  const [items, setItems] = useState<KnowledgeItemRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedChip, setSelectedChip] = useState<KnowledgeFilterChipId>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilterId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [selectedPreviewFaqId, setSelectedPreviewFaqId] = useState<string | null>(null);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  // Add / Edit / Delete modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KnowledgeItemRecord | null>(null);
  const [prefill, setPrefill] = useState<{
    type?: KnowledgeItemType;
    category?: KnowledgeCategoryId;
    title?: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeItemRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Import modal, Version History drawer, and Coverage Gaps from recent calls
  const [importOpen, setImportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versions, setVersions] = useState<KnowledgeVersionRecord[]>([]);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);
  const [recentCalls, setRecentCalls] = useState<TenantCallRecord[]>([]);
  const [teachQuestion, setTeachQuestion] = useState<string | null>(null);
  const [dismissingQuestion, setDismissingQuestion] = useState<string | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3000);
  };

  useEffect(() => {
    if (!tenantId) {
      setItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const itemsPath = `tenants/${tenantId}/knowledgeItems`;
    const itemsQuery = query(
      collection(db, 'tenants', tenantId, 'knowledgeItems'),
      where('tenantId', '==', tenantId),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      itemsQuery,
      (snapshot) => {
        const list: KnowledgeItemRecord[] = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<KnowledgeItemRecord, 'id'>),
          }))
          .sort((a, b) => {
            if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
            const ta =
              a.createdAt && typeof a.createdAt.toMillis === 'function'
                ? a.createdAt.toMillis()
                : 0;
            const tb =
              b.createdAt && typeof b.createdAt.toMillis === 'function'
                ? b.createdAt.toMillis()
                : 0;
            return tb - ta;
          });
        setItems(list);
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.LIST, itemsPath);
      },
    );

    return () => unsubscribe();
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) {
      setVersions([]);
      return;
    }
    const q = query(
      collection(db, 'tenants', tenantId, 'knowledgeVersions'),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setVersions(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<KnowledgeVersionRecord, 'id'>),
          })),
        );
      },
      () => {
        setVersions([]);
      },
    );
    return () => unsub();
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) {
      setRecentCalls([]);
      return;
    }
    const q = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('createdAt', 'desc'),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRecentCalls(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantCallRecord, 'id'>),
          })),
        );
      },
      () => {
        setRecentCalls([]);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const syncKnowledgeAddedFlag = async (nextActiveCount: number) => {
    if (!tenantId) return;
    const shouldBeAdded = nextActiveCount >= 3;
    if (tenant?.setup?.knowledgeAdded === shouldBeAdded) return;
    try {
      await updateDoc(doc(db, 'tenants', tenantId), {
        'setup.knowledgeAdded': shouldBeAdded,
      });
    } catch (error) {
      console.warn('Could not sync setup.knowledgeAdded:', error);
    }
  };

  const activeItems = useMemo(() => items.filter((item) => item.active), [items]);
  const activeCount = activeItems.length;
  const totalCount = items.length;
  const inactiveCount = totalCount - activeCount;

  const activeCountByCategory = useMemo(() => {
    const counts: Record<KnowledgeCategoryId, number> = {
      business: 0,
      products: 0,
      delivery: 0,
      returns: 0,
      payment: 0,
      order_process: 0,
      other: 0,
    };
    for (const item of activeItems) {
      if (item.category in counts) {
        counts[item.category] += 1;
      }
    }
    return counts;
  }, [activeItems]);

  const coveredCoreCategories = useMemo(() => {
    return KNOWLEDGE_CATEGORIES.filter(
      (cat) => cat.isCoreSix && activeCountByCategory[cat.id] > 0,
    ).length;
  }, [activeCountByCategory]);

  const completenessPercent = Math.round((coveredCoreCategories / 6) * 100);

  const chipCounts = useMemo(() => {
    const map = {} as Record<KnowledgeFilterChipId, number>;
    for (const chip of FILTER_CHIPS) {
      map[chip.id] = items.filter(chip.match).length;
    }
    return map;
  }, [items]);

  const visibleSuggestedQuestions = useMemo(() => {
    const activeFaqTitles = new Set(
      activeItems.filter((i) => i.type === 'faq').map((i) => i.title.trim()),
    );
    return SUGGESTED_QUESTIONS.filter(
      (chip) => !activeFaqTitles.has(chip.question.trim()),
    );
  }, [activeItems]);

  const missingCoreCategories = useMemo(
    () =>
      KNOWLEDGE_CATEGORIES.filter(
        (cat) => cat.isCoreSix && activeCountByCategory[cat.id] === 0,
      ),
    [activeCountByCategory],
  );

  const unansweredGaps = useMemo(() => {
    const activeTitlesLower = new Set(
      activeItems.map((i) => i.title.trim().toLowerCase()),
    );
    const freq = new Map<string, { question: string; count: number }>();
    for (const c of recentCalls) {
      const list = Array.isArray(c.unanswered) ? c.unanswered : [];
      for (const rawQ of list) {
        const clean = String(rawQ || '').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (activeTitlesLower.has(key)) continue;
        const prev = freq.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          freq.set(key, { question: clean, count: 1 });
        }
      }
    }
    return Array.from(freq.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [recentCalls, activeItems]);

  const unansweredGroups = useMemo(
    () => aggregateUnansweredQuestions(recentCalls),
    [recentCalls],
  );

  const handleDismissQuestion = async (question: string) => {
    if (!tenantId) return;
    setDismissingQuestion(question);
    const target = question.trim();
    try {
      const matchingCalls = recentCalls.filter(
        (c) =>
          Array.isArray(c.unanswered) &&
          c.unanswered.some((q) => typeof q === 'string' && q.trim() === target),
      );
      for (let i = 0; i < matchingCalls.length; i += 400) {
        const chunk = matchingCalls.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const call of chunk) {
          const nextUnanswered = (call.unanswered ?? []).filter(
            (q) => typeof q !== 'string' || q.trim() !== target,
          );
          batch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
            unanswered: nextUnanswered,
          });
        }
        await batch.commit();
      }
      showToast('প্রশ্নটি তালিকা থেকে বাদ দেওয়া হয়েছে');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/calls`);
    } finally {
      setDismissingQuestion(null);
    }
  };

  const handleBulkDismissQuestions = async (questions: string[]) => {
    if (!tenantId || questions.length === 0) return;
    const targets = new Set(questions.map((q) => q.trim()).filter(Boolean));
    const matchingCalls = recentCalls.filter(
      (c) =>
        Array.isArray(c.unanswered) &&
        c.unanswered.some((q) => typeof q === 'string' && targets.has(q.trim())),
    );
    for (let i = 0; i < matchingCalls.length; i += 400) {
      const chunk = matchingCalls.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const call of chunk) {
        const nextUnanswered = (call.unanswered ?? []).filter(
          (q) => typeof q !== 'string' || !targets.has(q.trim()),
        );
        batch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
          unanswered: nextUnanswered,
        });
      }
      await batch.commit();
    }
    showToast(`${toBanglaNumber(targets.size)}টি প্রশ্ন একসাথে বাদ দেওয়া হয়েছে`);
  };

  const handleBulkApproveDrafts = async (questions: string[], defaultAnswer: string) => {
    if (!tenantId || questions.length === 0) return;
    const cleanAnswer =
      defaultAnswer.trim() ||
      'এই বিষয়ে বিস্তারিত জানতে অনুগ্রহ করে আমাদের সাপোর্ট টিমের সাথে কথা বলুন অথবা কলব্যাক অনুরোধ করুন।';
    const nowSort = Date.now();
    for (let i = 0; i < questions.length; i += 1) {
      const qText = questions[i].trim().slice(0, 220);
      if (!qText) continue;
      await addDoc(collection(db, 'tenants', tenantId, 'knowledgeItems'), {
        tenantId,
        type: 'faq',
        category: 'other',
        title: qText,
        body: cleanAnswer.slice(0, 4000),
        active: true,
        sortOrder: nowSort + i,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await handleBulkDismissQuestions(questions);
    showToast(`${toBanglaNumber(questions.length)}টি প্রশ্ন জ্ঞানভাণ্ডারে যুক্ত হয়েছে`);
  };

  const activeChipMeta =
    FILTER_CHIPS.find((c) => c.id === selectedChip) ?? FILTER_CHIPS[0];

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (!activeChipMeta.match(item)) return false;
      if (statusFilter === 'active' && !item.active) return false;
      if (statusFilter === 'inactive' && item.active) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q)
      );
    });
  }, [items, activeChipMeta, statusFilter, searchQuery]);

  const selectedPreviewFaq = useMemo(() => {
    if (!selectedPreviewFaqId) return null;
    return items.find((i) => i.id === selectedPreviewFaqId && i.active) ?? null;
  }, [items, selectedPreviewFaqId]);

  const openAddModal = (nextPrefill?: {
    type?: KnowledgeItemType;
    category?: KnowledgeCategoryId;
    title?: string;
  }) => {
    setEditingItem(null);
    setPrefill(nextPrefill ?? null);
    setModalOpen(true);
  };

  const openEditModal = (item: KnowledgeItemRecord) => {
    setPrefill(null);
    setEditingItem(item);
    setModalOpen(true);
  };

  const recordKnowledgeVersion = async (
    item: Pick<KnowledgeItemRecord, 'id' | 'type' | 'category' | 'title' | 'body'>,
    action: 'updated' | 'deleted' | 'restored',
  ) => {
    if (!tenantId) return;
    const verId = `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      await setDoc(doc(db, 'tenants', tenantId, 'knowledgeVersions', verId), {
        tenantId,
        itemId: item.id.slice(0, 128),
        action,
        type: item.type,
        category: item.category,
        title: item.title.slice(0, 220),
        body: item.body.slice(0, 4000),
        actorName: (tenant?.ownerName || 'ব্যবসায়ী').slice(0, 100),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Version snapshot write skipped:', err);
    }
  };

  const handleSaveItem = async (draft: KnowledgeItemDraft, editingId?: string) => {
    if (!tenantId) return;

    if (editingId) {
      const existing = items.find((i) => i.id === editingId);
      const itemPath = `tenants/${tenantId}/knowledgeItems/${editingId}`;
      try {
        if (existing) {
          await recordKnowledgeVersion(existing, 'updated');
        }
        await updateDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', editingId), {
          type: draft.type,
          category: draft.category,
          title: draft.title,
          body: draft.body,
          active: draft.active,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, itemPath);
      }

      const delta = (draft.active ? 1 : 0) - (existing?.active ? 1 : 0);
      await syncKnowledgeAddedFlag(activeCount + delta);
      showToast('সেভ হয়েছে');
      return;
    }

    const newId = generateItemId();
    const itemPath = `tenants/${tenantId}/knowledgeItems/${newId}`;
    const nextSortOrder =
      items.length > 0 ? Math.max(...items.map((i) => i.sortOrder || 0)) + 1 : 1;

    try {
      await setDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', newId), {
        tenantId,
        type: draft.type,
        category: draft.category,
        title: draft.title,
        body: draft.body,
        active: draft.active,
        sortOrder: nextSortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, itemPath);
    }

    const nextActive = activeCount + (draft.active ? 1 : 0);
    await syncKnowledgeAddedFlag(nextActive);
    showToast('তথ্য যোগ হয়েছে');
  };

  const handleToggleActive = async (item: KnowledgeItemRecord) => {
    if (!tenantId || togglingId === item.id) return;
    setTogglingId(item.id);
    const nextActiveState = !item.active;
    const itemPath = `tenants/${tenantId}/knowledgeItems/${item.id}`;
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', item.id), {
        active: nextActiveState,
        updatedAt: serverTimestamp(),
      });
      const nextActiveCount = activeCount + (nextActiveState ? 1 : -1);
      await syncKnowledgeAddedFlag(nextActiveCount);
      showToast(nextActiveState ? 'সক্রিয় করা হয়েছে' : 'বন্ধ করা হয়েছে');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, itemPath);
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!tenantId || !deleteTarget) return;
    setDeleting(true);
    const target = deleteTarget;
    const itemPath = `tenants/${tenantId}/knowledgeItems/${target.id}`;
    try {
      await recordKnowledgeVersion(target, 'deleted');
      await deleteDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', target.id));
      const nextActiveCount = activeCount - (target.active ? 1 : 0);
      await syncKnowledgeAddedFlag(nextActiveCount);
      if (selectedPreviewFaqId === target.id) {
        setSelectedPreviewFaqId(null);
      }
      setDeleteTarget(null);
      showToast('মুছে ফেলা হয়েছে (ইতিহাসে সংরক্ষিত)');
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, itemPath);
    } finally {
      setDeleting(false);
    }
  };

  const handleBatchImport = async (drafts: KnowledgeItemDraft[]) => {
    if (!tenantId || drafts.length === 0) return;
    let nextSort =
      items.length > 0 ? Math.max(...items.map((i) => i.sortOrder || 0)) + 1 : 1;
    for (const draft of drafts) {
      const newId = generateItemId();
      await setDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', newId), {
        tenantId,
        type: draft.type,
        category: draft.category,
        title: draft.title,
        body: draft.body,
        active: draft.active,
        sortOrder: nextSort++,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await syncKnowledgeAddedFlag(activeCount + drafts.filter((d) => d.active).length);
    showToast(`${toBanglaNumber(drafts.length)}টি তথ্য ইম্পোর্ট হয়েছে`);
  };

  const handleRestoreVersion = async (ver: KnowledgeVersionRecord) => {
    if (!tenantId) return;
    setRestoringVersionId(ver.id);
    try {
      const targetId = ver.itemId || generateItemId();
      const exists = items.find((i) => i.id === targetId);
      if (exists) {
        await updateDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', targetId), {
          type: ver.type,
          category: ver.category,
          title: ver.title,
          body: ver.body,
          active: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        const nextSort =
          items.length > 0 ? Math.max(...items.map((i) => i.sortOrder || 0)) + 1 : 1;
        await setDoc(doc(db, 'tenants', tenantId, 'knowledgeItems', targetId), {
          tenantId,
          type: ver.type,
          category: ver.category,
          title: ver.title,
          body: ver.body,
          active: true,
          sortOrder: nextSort,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await recordKnowledgeVersion(
        {
          id: targetId,
          type: ver.type,
          category: ver.category,
          title: ver.title,
          body: ver.body,
        },
        'restored',
      );
      showToast('পূর্বের সংস্করণ পুনরুদ্ধার হয়েছে');
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `tenants/${tenantId}/knowledgeItems/${ver.itemId}`,
      );
    } finally {
      setRestoringVersionId(null);
    }
  };

  const toggleCardExpand = (id: string) => {
    setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedChip('all');
    setStatusFilter('all');
  };

  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    selectedChip !== 'all' ||
    statusFilter !== 'all';

  return (
    <div className="space-y-5 sm:space-y-6 pb-24 lg:pb-6">
      {/* HERO CARD */}
      <header className="relative overflow-hidden rounded-[26px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-gradient-to-br from-[#06231E] via-[#0B3B33] to-[#0E6B5C] text-[#FAF6F0] p-5 sm:p-7 shadow-[0_20px_50px_-24px_rgba(6,35,30,0.55)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-12 h-60 w-60 rounded-full blur-3xl opacity-35"
          style={{
            background:
              'radial-gradient(circle, rgba(233,164,38,0.55) 0%, rgba(14,107,92,0) 70%)',
          }}
        />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0] leading-tight">
              জ্ঞানভাণ্ডার
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-[#CBE3DC]">
              ব্যবসার সঠিক তথ্য সাজিয়ে রাখুন — AI ঠিক এখান থেকেই কাস্টমারকে উত্তর দেবে।
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#FAF6F0]/22 bg-[#FAF6F0]/10 hover:bg-[#FAF6F0]/18 px-3.5 py-2 text-xs font-semibold text-[#FAF6F0] transition-colors cursor-pointer"
              title="CSV, TXT বা ওয়েবসাইট থেকে ইম্পোর্ট"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={2} />
              <span>ইম্পোর্ট</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#FAF6F0]/22 bg-[#FAF6F0]/10 hover:bg-[#FAF6F0]/18 px-3.5 py-2 text-xs font-semibold text-[#FAF6F0] transition-colors cursor-pointer"
              title="সংস্করণ ইতিহাস"
            >
              <History className="h-3.5 w-3.5" strokeWidth={2} />
              <span>ইতিহাস</span>
              {versions.length > 0 && (
                <span className="xona-digits opacity-80">
                  ({toBanglaNumber(versions.length)})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openAddModal()}
              className="hidden sm:inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#E9A426] hover:bg-[#f0b33e] px-5 py-2 text-xs sm:text-sm font-bold text-[#06231E] shadow-lg transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              <span>তথ্য যোগ করুন</span>
            </button>
          </div>
        </div>

        {/* 3 Real Hero Stats */}
        <div className="relative z-10 mt-5 grid grid-cols-3 gap-2.5 sm:gap-4">
          <div className="rounded-2xl bg-[#FAF6F0]/10 border border-[#FAF6F0]/14 px-3.5 py-3 backdrop-blur-sm">
            <p className="text-[11px] text-[#CBE3DC]">মোট তথ্য</p>
            <p className="mt-0.5 text-xl sm:text-2xl font-bold text-[#FAF6F0] xona-digits">
              {loading ? '—' : <CountUpNumber value={totalCount} />}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FAF6F0]/10 border border-[#FAF6F0]/14 px-3.5 py-3 backdrop-blur-sm">
            <p className="text-[11px] text-[#CBE3DC]">সক্রিয়</p>
            <p className="mt-0.5 text-xl sm:text-2xl font-bold text-[#6CE7A4] xona-digits">
              {loading ? '—' : <CountUpNumber value={activeCount} />}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FAF6F0]/10 border border-[#FAF6F0]/14 px-3.5 py-3 backdrop-blur-sm">
            <p className="text-[11px] text-[#CBE3DC]">AI শিখেছে</p>
            <p className="mt-0.5 text-xl sm:text-2xl font-bold text-[#F6CB73] xona-digits">
              {loading ? '—' : `${toBanglaNumber(coveredCoreCategories)}/৬`}
            </p>
            <p className="text-[10px] text-[#CBE3DC]/85 xona-digits">
              {loading ? 'লোড হচ্ছে...' : `${toBanglaNumber(completenessPercent)}% বিভাগ পূর্ণ`}
            </p>
          </div>
        </div>

        {/* Clean thin progress bar */}
        <div className="relative z-10 mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#FAF6F0]/15">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#2FBF71] to-[#E9A426] transition-all duration-500"
            style={{ width: `${loading ? 0 : completenessPercent}%` }}
          />
        </div>
      </header>

      {/* URL-backed Sub-tabs */}
      <nav
        aria-label="জ্ঞানভাণ্ডার বিভাগ"
        className="flex items-center gap-2 overflow-x-auto xona-scroll-clean pb-1"
      >
        {(
          [
            { id: 'library', label: 'জ্ঞানভাণ্ডার' },
            {
              id: 'unanswered',
              label: `অজানা প্রশ্ন${unansweredGroups.length > 0 ? ` (${toBanglaNumber(unansweredGroups.length)})` : ''}`,
            },
            { id: 'live-data', label: 'লাইভ ডেটা' },
            { id: 'preview', label: 'টেস্ট চ্যাট প্রিভিউ' },
            { id: 'rules', label: 'AI নিয়ম' },
          ] as { id: KnowledgeSubtab; label: string }[]
        ).map((tab) => {
          const isActive = activeSubtab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubtab(tab.id)}
              className={`min-h-[42px] rounded-full px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                isActive
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-white/60 dark:bg-[#0A2E27]/60 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {activeSubtab === 'unanswered' && (
        <UnansweredTeachBoard
          groups={unansweredGroups}
          totalCallsCount={recentCalls.length}
          dismissingQuestion={dismissingQuestion}
          onTeach={(q) => setTeachQuestion(q)}
          onDismiss={handleDismissQuestion}
          onBulkDismiss={handleBulkDismissQuestions}
          onBulkApprove={handleBulkApproveDrafts}
          onOpenKnowledge={() => setSubtab('library')}
        />
      )}

      {activeSubtab === 'live-data' && (
        <LiveDataCard tenant={tenant} onSavedToast={showToast} />
      )}

      {activeSubtab === 'rules' && (
        <AiRulesBoard tenant={tenant} onSavedToast={showToast} />
      )}

      {activeSubtab === 'preview' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <AnswerPreviewPhoneFrame
              tenant={tenant}
              activeItems={activeItems}
              selectedFaq={selectedPreviewFaq}
              onAddMissingQuestion={(q) =>
                openAddModal({ type: 'faq', title: q })
              }
              fullWidth
            />
          </div>
          <div className="lg:col-span-5 xona-glass p-5 sm:p-6 space-y-4">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              দ্রুত প্রশ্ন যাচাই করুন
            </h2>
            <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              এখানে যেকোনো কাস্টমার প্রশ্ন পাঠালে AI শুধু আপনার সক্রিয়{' '}
              <span className="font-bold xona-digits">{toBanglaNumber(activeCount)}</span>টি তথ্য থেকে উত্তর খুঁজে উৎসসহ দেখাবে। উত্তর না থাকলে সাথে সাথে যোগ করার অপশন পাবেন।
            </p>
            {activeItems.length === 0 ? (
              <button
                type="button"
                onClick={() => openAddModal()}
                className="xona-btn-primary min-h-[44px] px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} />
                <span>তথ্য যোগ করুন</span>
              </button>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto xona-scroll-clean pr-1">
                {activeItems.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedPreviewFaqId(item.id)}
                    className="w-full min-h-[44px] text-left rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 px-3.5 py-2.5 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {activeSubtab === 'library' && (
        <div className="space-y-5">
          {/* INLINE AI TEST BOX */}
          <KnowledgeQuickTestBox
            activeItems={activeItems}
            onAddMissingQuestion={(q) => openAddModal({ type: 'faq', title: q })}
            onOpenFullPreview={() => setMobilePreviewOpen(true)}
          />

          {/* COVERAGE GAPS (compact, honest, actionable) */}
          {!loading &&
            (missingCoreCategories.length > 0 || unansweredGaps.length > 0) && (
              <section
                aria-label="অপূর্ণ বিভাগ ও অজানা প্রশ্ন"
                className="rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] dark:bg-[#E9A426]/[0.08] p-4 space-y-3"
              >
                {missingCoreCategories.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-[#C2820A] dark:text-[#E9A426] shrink-0" />
                      <h2 className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        বাকি থাকা মূল বিভাগ ({toBanglaNumber(missingCoreCategories.length)}টি)
                      </h2>
                    </div>
                    <div className="flex items-center gap-2 overflow-x-auto xona-scroll-clean pb-0.5">
                      {missingCoreCategories.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => openAddModal({ type: 'faq', category: cat.id })}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#E9A426]/40 bg-[#FAF6F0] dark:bg-[#0A2E27] px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Plus className="h-3 w-3 text-[#C2820A] dark:text-[#E9A426]" />
                          <span>{cat.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {unansweredGaps.length > 0 && (
                  <div className="space-y-2 pt-1 border-t border-[#E9A426]/20">
                    <div className="flex items-center gap-2">
                      <HelpCircle className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
                      <h2 className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        কলে উত্তর না পাওয়া প্রশ্ন
                      </h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {unansweredGaps.map((gap) => (
                        <div
                          key={gap.question}
                          className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 px-3 py-2 text-xs"
                        >
                          <span className="text-[#06231E] dark:text-[#FAF6F0] truncate">
                            {gap.question}{' '}
                            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                              ({toBanglaNumber(gap.count)})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              openAddModal({ type: 'faq', title: gap.question })
                            }
                            className="shrink-0 font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                          >
                            + উত্তর দিন
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

          {/* SEARCH + STATUS FILTER */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                strokeWidth={1.9}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="যেমন: ডেলিভারি, রিটার্ন বা প্রোডাক্ট খুঁজুন..."
                className="xona-input min-h-[46px] pl-11 pr-10 text-sm placeholder:italic"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="সার্চ মুছুন"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:text-[#FAF6F0] cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Compact Status Filter */}
            <div
              role="group"
              aria-label="অবস্থা অনুযায়ী ফিল্টার"
              className="grid grid-cols-3 sm:inline-flex rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-white/70 dark:bg-[#0A2E27]/70 p-1 shrink-0"
            >
              {(
                [
                  { id: 'all', label: 'সব' },
                  { id: 'active', label: `সক্রিয় (${toBanglaNumber(activeCount)})` },
                  { id: 'inactive', label: `বন্ধ (${toBanglaNumber(inactiveCount)})` },
                ] as { id: StatusFilterId; label: string }[]
              ).map((opt) => {
                const selected = statusFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer xona-digits ${
                      selected
                        ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                        : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* HORIZONTALLY SCROLLABLE CATEGORY CHIPS (Mobile + Desktop) */}
          <div
            role="tablist"
            aria-label="তথ্যের বিভাগ ফিল্টার"
            className="flex items-center gap-2 overflow-x-auto xona-scroll-clean pb-1 -mx-1 px-1"
          >
            {FILTER_CHIPS.map((chip) => {
              const Icon = chip.icon;
              const isSelected = selectedChip === chip.id;
              const count = chipCounts[chip.id] ?? 0;
              return (
                <button
                  key={chip.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedChip(chip.id)}
                  className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-3.5 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E] shadow-sm'
                      : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-white/70 dark:bg-[#0A2E27]/65 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>{chip.label}</span>
                  <span
                    className={`xona-digits text-[11px] ${
                      isSelected ? 'opacity-90' : 'opacity-70'
                    }`}
                  >
                    {toBanglaNumber(count)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* SUGGESTED QUESTIONS STRIP */}
          {visibleSuggestedQuestions.length > 0 && items.length < 6 && (
            <section aria-label="সাধারণ প্রশ্ন সাজেশন" className="space-y-2">
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                দ্রুত শুরু করুন — ট্যাপ করে যোগ করুন
              </p>
              <div className="flex items-center gap-2 overflow-x-auto xona-scroll-clean pb-1">
                {visibleSuggestedQuestions.map((chip) => (
                  <button
                    key={chip.question}
                    type="button"
                    onClick={() =>
                      openAddModal({
                        type: 'faq',
                        category: chip.category,
                        title: chip.question,
                      })
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-dashed border-[#0E6B5C]/30 dark:border-[#E9A426]/35 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/75 px-3.5 py-2 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={2.4} />
                    <span>{chip.question}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* MAIN CONTENT: NO TABLE — MOBILE SINGLE-COLUMN / DESKTOP 2-COLUMN CARDS GRID */}
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[0, 1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-44 rounded-[22px] border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-white/60 dark:bg-[#0A2E27]/60 animate-pulse p-5"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            /* EMPTY STATE WITH CUSTOM ILLUSTRATION + CTA */
            <section className="rounded-[26px] border border-dashed border-[#0E6B5C]/28 dark:border-[#FAF6F0]/20 bg-white/65 dark:bg-[#0A2E27]/55 p-8 sm:p-12 text-center">
              <KnowledgeEmptyIllustration />
              <h2 className="mt-4 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                এখনো কোনো তথ্য যোগ করা হয়নি
              </h2>
              <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
                ডেলিভারি চার্জ, পেমেন্ট নিয়ম, পণ্য ও সাধারণ প্রশ্ন যোগ করুন — তাহলেই AI কাস্টমারদের সাথে সাথে সঠিক উত্তর দিতে পারবে।
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => openAddModal()}
                  className="xona-btn-primary min-h-[48px] px-6 py-3 text-sm cursor-pointer"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.4} />
                  <span>তথ্য যোগ করুন</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="xona-btn-secondary min-h-[48px] px-5 py-3 text-sm cursor-pointer"
                >
                  <Upload className="h-4 w-4" strokeWidth={2} />
                  <span>ফাইল ইম্পোর্ট</span>
                </button>
              </div>
            </section>
          ) : filteredItems.length === 0 ? (
            /* NO SEARCH / FILTER MATCH STATE */
            <section className="rounded-[24px] border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-white/70 dark:bg-[#0A2E27]/60 p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 text-[#0E6B5C] dark:text-[#E9A426]">
                <Search className="h-5 w-5" strokeWidth={2} />
              </div>
              <h2 className="mt-4 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                কোনো তথ্য মেলেনি
              </h2>
              <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                {searchQuery.trim()
                  ? `“${searchQuery.trim()}” এর সাথে কোনো তথ্য পাওয়া যায়নি।`
                  : 'এই ফিল্টারে কোনো তথ্য নেই।'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="xona-btn-secondary min-h-[44px] px-5 text-xs sm:text-sm cursor-pointer"
                  >
                    সব দেখান
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openAddModal({
                      type: activeChipMeta.defaultType ?? 'faq',
                      category: activeChipMeta.defaultCategory ?? 'business',
                      title: searchQuery.trim() || undefined,
                    })
                  }
                  className="xona-btn-primary min-h-[44px] px-5 text-xs sm:text-sm cursor-pointer"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  <span>তথ্য যোগ করুন</span>
                </button>
              </div>
            </section>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-2 gap-3.5 sm:gap-4 items-stretch">
              {filteredItems.map((item) => {
                const catMeta =
                  KNOWLEDGE_CATEGORIES.find((c) => c.id === item.category) ??
                  KNOWLEDGE_CATEGORIES[KNOWLEDGE_CATEGORIES.length - 1];
                const CatIcon = CATEGORY_ICONS[item.category] ?? FolderOpen;
                const isBlock = item.type === 'block';
                const parsed = splitKnowledgeBody(item.body);
                const isExpanded = Boolean(expandedCards[item.id]);
                const isLong = parsed.answer.length > 150;

                return (
                  <article
                    key={item.id}
                    className={`flex flex-col rounded-[22px] border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-white/85 dark:bg-[#0A2E27]/80 p-4 sm:p-5 shadow-sm transition-all hover:border-[#0E6B5C]/30 dark:hover:border-[#E9A426]/35 ${
                      !item.active ? 'opacity-65' : ''
                    }`}
                  >
                    {/* Card Header: Category Icon + Title + Active Switch */}
                    <div className="flex items-start gap-3">
                      <div
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${catMeta.tintClass} ${catMeta.iconColorClass}`}
                      >
                        <CatIcon className="h-5 w-5" strokeWidth={1.9} />
                      </div>

                      <div className="flex-1 min-w-0">
                        <h3 className="font-serif-bn text-[17px] sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug break-words">
                          {item.title}
                        </h3>
                        <p className="mt-0.5 text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9] flex flex-wrap items-center gap-x-1.5">
                          <span className={catMeta.iconColorClass}>{catMeta.label}</span>
                          <span aria-hidden="true" className="opacity-45">·</span>
                          <span className="inline-flex items-center gap-1">
                            {isBlock ? (
                              <>
                                <FileText className="h-3 w-3" strokeWidth={1.9} />
                                <span>তথ্য ব্লক</span>
                              </>
                            ) : (
                              <>
                                <HelpCircle className="h-3 w-3" strokeWidth={1.9} />
                                <span>FAQ</span>
                              </>
                            )}
                          </span>
                          {!item.active && (
                            <>
                              <span aria-hidden="true" className="opacity-45">·</span>
                              <span className="text-[#E4572E] font-semibold">বন্ধ</span>
                            </>
                          )}
                        </p>
                      </div>

                      {/* 44px touch-target wrapper around switch */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.active}
                        aria-label={item.active ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন'}
                        disabled={togglingId === item.id}
                        onClick={() => void handleToggleActive(item)}
                        className="inline-flex h-10 w-12 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-full cursor-pointer disabled:opacity-50"
                      >
                        <span
                          className={`relative inline-flex h-6 w-10 items-center rounded-full transition-colors ${
                            item.active
                              ? 'bg-[#2FBF71]'
                              : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/22'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                              item.active ? 'translate-x-5' : 'translate-x-1'
                            }`}
                          />
                        </span>
                      </button>
                    </div>

                    {/* Short Answer Preview + Optional Example */}
                    <div className="mt-3.5 flex-1 space-y-2">
                      <p
                        className={`text-sm leading-relaxed text-[#355952] dark:text-[#CBE3DC] whitespace-pre-line break-words ${
                          !isExpanded ? 'line-clamp-3' : ''
                        }`}
                      >
                        {parsed.answer}
                      </p>

                      {parsed.example && (
                        <p className="rounded-xl bg-[#0E6B5C]/[0.06] dark:bg-[#FAF6F0]/[0.05] px-3 py-2 text-xs text-[#355952] dark:text-[#B9CFC9] italic break-words">
                          উদাহরণ: {parsed.example}
                        </p>
                      )}

                      {isLong && (
                        <button
                          type="button"
                          onClick={() => toggleCardExpand(item.id)}
                          className="inline-flex min-h-[32px] items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <span>সংক্ষিপ্ত করুন</span>
                              <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                            </>
                          ) : (
                            <>
                              <span>পুরোটা দেখুন</span>
                              <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {/* Bottom Action Bar */}
                    <div className="mt-4 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                      {item.active ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPreviewFaqId(item.id);
                            setMobilePreviewOpen(true);
                          }}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-2.5 -ml-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/8 dark:hover:bg-[#FAF6F0]/8 cursor-pointer transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>টেস্ট করুন</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/75">
                          AI এটি ব্যবহার করবে না
                        </span>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          aria-label={`${item.title} এডিট করুন`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#355952] hover:bg-[#0E6B5C]/10 hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/10 dark:hover:text-[#E9A426] transition-colors cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" strokeWidth={1.9} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`${item.title} মুছে ফেলুন`}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#355952] hover:bg-[#E4572E]/12 hover:text-[#E4572E] dark:text-[#B9CFC9] dark:hover:bg-[#E4572E]/15 dark:hover:text-[#E4572E] transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.9} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MOBILE FAB (left-aligned above bottom nav, clear of floating support widget) */}
      <button
        type="button"
        onClick={() => openAddModal()}
        className="sm:hidden fixed bottom-[76px] left-4 z-30 inline-flex min-h-[50px] items-center gap-2 rounded-full bg-[#E9A426] px-5 py-3 text-sm font-bold text-[#06231E] shadow-[0_14px_34px_-6px_rgba(233,164,38,0.65)] active:scale-[0.97] transition-transform cursor-pointer"
      >
        <Plus className="h-4.5 w-4.5" strokeWidth={2.5} />
        <span>তথ্য যোগ করুন</span>
      </button>

      {/* Modals & Sheets */}
      <KnowledgeItemModal
        open={modalOpen}
        editingItem={editingItem}
        prefill={prefill}
        onClose={() => {
          setModalOpen(false);
          setEditingItem(null);
          setPrefill(null);
        }}
        onSave={handleSaveItem}
      />

      <DeleteKnowledgeDialog
        item={deleteTarget}
        deleting={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <AnswerPreviewSheet
        open={mobilePreviewOpen}
        onClose={() => setMobilePreviewOpen(false)}
        tenant={tenant}
        activeItems={activeItems}
        selectedFaq={selectedPreviewFaq}
        onAddMissingQuestion={(q) => openAddModal({ type: 'faq', title: q })}
      />

      <KnowledgeImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImportItems={handleBatchImport}
      />

      {tenantId && (
        <TeachAnswerModal
          open={teachQuestion !== null}
          tenantId={tenantId}
          initialQuestion={teachQuestion ?? ''}
          calls={recentCalls}
          onClose={() => setTeachQuestion(null)}
          onSuccessToast={showToast}
        />
      )}

      {/* VERSION HISTORY DRAWER */}
      {historyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="জ্ঞানভাণ্ডার সংস্করণ ইতিহাস"
          onClick={() => setHistoryOpen(false)}
          className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/65 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full flex flex-col bg-[#FAF6F0] dark:bg-[#0A2E27] border-l border-[#0E6B5C]/20 dark:border-[#FAF6F0]/12 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  সংস্করণ ইতিহাস
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  যেকোনো এডিট বা মুছে ফেলা তথ্য এক ক্লিকে পুনরুদ্ধার করুন
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="বন্ধ করুন"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean p-4 space-y-3">
              {versions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 p-6 text-center space-y-2">
                  <History className="mx-auto h-7 w-7 text-[#0E6B5C]/50 dark:text-[#E9A426]/65" />
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    এখনো কোনো ইতিহাস জমা হয়নি
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    কোনো তথ্য এডিট বা ডিলিট করলে স্বয়ংক্রিয়ভাবে এখানে ব্যাকআপ সংরক্ষিত হবে।
                  </p>
                </div>
              ) : (
                versions.map((ver) => {
                  const actionLabel =
                    ver.action === 'deleted'
                      ? 'মুছে ফেলা'
                      : ver.action === 'restored'
                        ? 'পুনরুদ্ধার'
                        : 'পরিবর্তন';
                  return (
                    <div
                      key={ver.id}
                      className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-white/75 dark:bg-[#06231E]/60 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-bold ${
                            ver.action === 'deleted'
                              ? 'text-[#B53714] dark:text-[#FFB09A]'
                              : ver.action === 'restored'
                                ? 'text-[#177442] dark:text-[#7CE8AB]'
                                : 'text-[#9A650B] dark:text-[#F6CB73]'
                          }`}
                        >
                          {actionLabel}
                        </span>
                        <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          {formatBanglaDateTime(ver.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {ver.title}
                      </p>
                      <p className="text-xs text-[#355952] dark:text-[#B9CFC9] line-clamp-3 whitespace-pre-line">
                        {ver.body}
                      </p>
                      <div className="pt-1 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {ver.actorName}
                        </span>
                        <button
                          type="button"
                          disabled={restoringVersionId === ver.id}
                          onClick={() => void handleRestoreVersion(ver)}
                          className="inline-flex min-h-[36px] items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>
                            {restoringVersionId === ver.id
                              ? 'পুনরুদ্ধার হচ্ছে...'
                              : 'পুনরুদ্ধার করুন'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bangla Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-32 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
