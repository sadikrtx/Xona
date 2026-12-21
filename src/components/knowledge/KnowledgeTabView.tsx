import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  BookOpen,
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
  Smartphone,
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
import { VoiceOrb } from '../VoiceOrb';
import { AiRulesBoard } from './AiRulesBoard';
import {
  AnswerPreviewDesktop,
  AnswerPreviewPhoneFrame,
  AnswerPreviewSheet,
} from './AnswerPreviewPhone';
import { KnowledgeImportModal } from './KnowledgeImportModal';
import {
  DeleteKnowledgeDialog,
  KnowledgeItemModal,
  type KnowledgeItemDraft,
} from './KnowledgeItemModal';
import { TeachAnswerModal } from '../history/TeachAnswerModal';
import { UnansweredTeachBoard } from '../history/UnansweredTeachBoard';
import { LiveDataCard } from './LiveDataCard';

type KnowledgeSubtab = 'library' | 'live-data' | 'preview' | 'rules' | 'unanswered';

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

function generateItemId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `kn_${Date.now().toString(36)}_${rand}`;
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

  const [selectedCategory, setSelectedCategory] = useState<KnowledgeCategoryId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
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

  // Subscribe to knowledgeVersions for Version History + Restore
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

  // Subscribe to recent calls to surface unanswered customer questions in Coverage Gaps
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

  // Real active counts & 6-core-category completeness ring math
  const activeItems = useMemo(() => items.filter((item) => item.active), [items]);
  const activeCount = activeItems.length;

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

  // Hide suggested chip once an active FAQ with that exact question exists
  const visibleSuggestedQuestions = useMemo(() => {
    const activeFaqTitles = new Set(
      activeItems
        .filter((i) => i.type === 'faq')
        .map((i) => i.title.trim()),
    );
    return SUGGESTED_QUESTIONS.filter((chip) => !activeFaqTitles.has(chip.question.trim()));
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

  // Filtered list by category + search
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'all' && item.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) || item.body.toLowerCase().includes(q)
      );
    });
  }, [items, selectedCategory, searchQuery]);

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

      const delta =
        (draft.active ? 1 : 0) - (existing?.active ? 1 : 0);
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
    showToast('সেভ হয়েছে');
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

  const toggleBlockExpand = (id: string) => {
    setExpandedBlocks((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Completeness ring math (r = 24 -> circ ≈ 150.8)
  const ringRadius = 24;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - completenessPercent / 100);

  return (
    <div className="space-y-7 pb-16 lg:pb-4">
      {/* UNIQUE EDITORIAL LIBRARY HEADER STRIP */}
      <header className="relative overflow-hidden xona-glass p-5 sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 right-10 h-52 w-52 rounded-full blur-3xl opacity-20 dark:opacity-35"
          style={{
            background:
              'radial-gradient(circle, rgba(233, 164, 38, 0.5) 0%, rgba(14, 107, 92, 0.4) 55%, transparent 72%)',
          }}
        />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          {/* Left: Small breathing orb + title + honest real active count */}
          <div className="flex items-center gap-4 min-w-0">
            <div className="shrink-0">
              <VoiceOrb size="sm" mode="active" showWaveform={false} />
            </div>
            <div className="min-w-0">
              <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-tight">
                আপনার AI-কে শেখান
              </h1>
              <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
                {loading
                  ? 'তথ্য লোড হচ্ছে...'
                  : activeCount === 0
                    ? 'এখনো কিছু শেখানো হয়নি'
                    : `${toBanglaNumber(activeCount)}টি তথ্য সক্রিয় আছে`}
              </p>
            </div>
          </div>

          {/* Right: Real 6-Category Completeness Ring + Desktop Add Button + Mobile Preview Button */}
          <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
            <div className="flex items-center gap-3">
              <div
                className="relative h-14 w-14 flex items-center justify-center shrink-0"
                title={
                  loading
                    ? 'লোড হচ্ছে...'
                    : `৬টি মূল বিভাগের মধ্যে ${toBanglaNumber(coveredCoreCategories)}টি পূর্ণ`
                }
              >
                <svg viewBox="0 0 60 60" className="h-14 w-14 -rotate-90" aria-hidden="true">
                  <circle
                    cx="30"
                    cy="30"
                    r={ringRadius}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="5"
                    className="text-[#0E6B5C]/15 dark:text-[#FAF6F0]/12"
                  />
                  {!loading && completenessPercent > 0 && (
                    <circle
                      cx="30"
                      cy="30"
                      r={ringRadius}
                      fill="none"
                      stroke="#E9A426"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-500"
                    />
                  )}
                </svg>
                <span className="absolute text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  {loading ? '—' : <><CountUpNumber value={completenessPercent} />%</>}
                </span>
              </div>
              <div className="text-left">
                <p className="text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  {loading ? 'লোড হচ্ছে...' : `${toBanglaNumber(coveredCoreCategories)}/৬ বিভাগ`}
                </p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">সম্পূর্ণতা</p>
              </div>
            </div>

            {/* Import & History Quick Buttons */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="xona-btn-secondary px-3 py-2 text-xs cursor-pointer"
                title="CSV, TXT, PDF বা ওয়েবসাইট URL ইম্পোর্ট"
              >
                <Upload className="h-3.5 w-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">ইম্পোর্ট</span>
              </button>

              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="xona-btn-secondary px-3 py-2 text-xs cursor-pointer"
                title="সংস্করণ ইতিহাস"
              >
                <History className="h-3.5 w-3.5" strokeWidth={2} />
                <span className="hidden sm:inline">ইতিহাস</span>
                {versions.length > 0 && (
                  <span className="xona-digits text-[11px] opacity-80">
                    ({toBanglaNumber(versions.length)})
                  </span>
                )}
              </button>

              {/* Mobile/Tablet Preview Trigger (< xl) */}
              <button
                type="button"
                onClick={() => setMobilePreviewOpen(true)}
                className="xl:hidden xona-btn-secondary px-3 py-2 text-xs cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>টেস্ট</span>
              </button>

              {/* Desktop Prominent Add Button */}
              <button
                type="button"
                onClick={() => openAddModal()}
                className="hidden lg:inline-flex xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                <Plus className="h-4 w-4" strokeWidth={2.3} />
                <span>নতুন তথ্য যোগ করুন</span>
              </button>
            </div>
          </div>
        </div>

        {/* URL-backed Knowledge Sub-tabs */}
        <nav
          aria-label="জ্ঞানভাণ্ডার বিভাগ"
          className="relative z-10 mt-5 pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center gap-2 overflow-x-auto pb-0.5"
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
                className={`rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                  isActive
                    ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                    : 'border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/35 dark:hover:border-[#FAF6F0]/28'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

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
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} />
                <span>প্রথম তথ্য যোগ করুন</span>
              </button>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {activeItems.slice(0, 8).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedPreviewFaqId(item.id)}
                    className="w-full text-left rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 px-3.5 py-2.5 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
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
        <>

      {/* COVERAGE GAPS PANEL: Missing Core-6 Categories + Top Unanswered Questions */}
      {!loading && (missingCoreCategories.length > 0 || unansweredGaps.length > 0) && (
        <section
          aria-label="কভারেজ গ্যাপ বিশ্লেষণ"
          className="xona-glass p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4"
        >
          {missingCoreCategories.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-[#E9A426] shrink-0" />
                <h2 className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অপূর্ণ মূল বিভাগ ({toBanglaNumber(missingCoreCategories.length)}টি বাকি)
                </h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {missingCoreCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => openAddModal({ type: 'faq', category: cat.id })}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E9A426]/35 bg-[#E9A426]/10 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer transition-colors"
                  >
                    <Plus className="h-3 w-3 text-[#E9A426]" />
                    <span>{cat.label} যোগ করুন</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {unansweredGaps.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
                <h2 className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  সাম্প্রতিক কলে উত্তর না থাকা প্রশ্ন
                </h2>
              </div>
              <div className="space-y-1.5">
                {unansweredGaps.map((gap) => (
                  <div
                    key={gap.question}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 px-3 py-2 text-xs"
                  >
                    <span className="text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {gap.question}{' '}
                      <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                        ({toBanglaNumber(gap.count)} বার)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openAddModal({ type: 'faq', title: gap.question })
                      }
                      className="shrink-0 font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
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

      {/* SUGGESTED QUESTIONS HORIZONTAL STRIP (only shows chips not yet added as active FAQs) */}
      {visibleSuggestedQuestions.length > 0 && (
        <section aria-label="সাধারণ প্রশ্ন সাজেশন" className="space-y-2.5">
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            সাধারণ প্রশ্ন — ট্যাপ করে যোগ করুন
          </p>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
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
                className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/75 px-3.5 py-2 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] transition-all hover:border-[#E9A426] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={2.2} />
                <span>{chip.question}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* MOBILE HORIZONTALLY SCROLLABLE CATEGORY CHIP ROW */}
      <div className="lg:hidden sticky top-16 z-10 -mx-4 px-4 py-2.5 bg-[#FAF6F0]/94 dark:bg-[#06231E]/94 backdrop-blur-lg border-y border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
              selectedCategory === 'all'
                ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E]'
                : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>সব</span>
            <span className="tabular-nums opacity-85">({toBanglaNumber(activeCount)})</span>
          </button>

          {KNOWLEDGE_CATEGORIES.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id];
            const isSelected = selectedCategory === cat.id;
            const catCount = activeCountByCategory[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#E9A426] bg-[#E9A426]/18 text-[#06231E] dark:text-[#FAF6F0]'
                    : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 text-[#2C4E47] dark:text-[#B9CFC9]'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${cat.iconColorClass}`} strokeWidth={1.8} />
                <span>{cat.label}</span>
                <span className="tabular-nums text-[11px] opacity-80">
                  {toBanglaNumber(catCount)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* MAIN EDITORIAL WORKSPACE: Slim Category Rail (Left) + Masonry Library (Center) + Phone Preview (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Desktop Slim Left Category Rail */}
        <aside className="hidden lg:block lg:col-span-3 xl:col-span-3 sticky top-24 space-y-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`w-full flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm transition-all cursor-pointer border ${
              selectedCategory === 'all'
                ? 'border-[#E9A426]/65 bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0] font-semibold'
                : 'border-transparent text-[#2C4E47] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/[0.07] dark:hover:bg-[#FAF6F0]/[0.05] font-medium'
            }`}
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 text-[#0E6B5C] dark:text-[#E9A426]">
                <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.8} />
              </span>
              <span className="truncate">সব</span>
            </span>
            <span className="text-xs font-bold tabular-nums opacity-80 shrink-0">
              {toBanglaNumber(activeCount)}
            </span>
          </button>

          {KNOWLEDGE_CATEGORIES.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id];
            const isSelected = selectedCategory === cat.id;
            const catCount = activeCountByCategory[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`w-full flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-sm transition-all cursor-pointer border ${
                  isSelected
                    ? 'border-[#E9A426]/65 bg-[#E9A426]/12 text-[#06231E] dark:text-[#FAF6F0] font-semibold'
                    : 'border-transparent text-[#2C4E47] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/[0.07] dark:hover:bg-[#FAF6F0]/[0.05] font-medium'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${cat.tintClass} ${cat.iconColorClass}`}
                  >
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                  </span>
                  <span className="truncate">{cat.label}</span>
                </span>
                <span className="text-xs font-semibold tabular-nums opacity-80 shrink-0">
                  {toBanglaNumber(catCount)}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Center Knowledge Cards Column */}
        <div className="lg:col-span-9 xl:col-span-6 space-y-5 min-w-0">
          {/* Search Input Above Cards */}
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
              strokeWidth={1.8}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="যেমন: প্রশ্ন, শিরোনাম বা উত্তর খুঁজুন..."
              className="xona-input pl-11 pr-10 py-3 text-sm placeholder:italic"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="সার্চ মুছুন"
                className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-full text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:text-[#FAF6F0] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            )}
          </div>

          {loading ? (
            <div className="xona-glass p-8 text-center">
              <p className="text-sm font-medium text-[#355952] dark:text-[#B9CFC9]">
                আপনার ব্যবসার জ্ঞানভাণ্ডার লোড হচ্ছে...
              </p>
            </div>
          ) : items.length === 0 ? (
            /* Clean Bangla Empty State */
            <section className="xona-glass p-7 sm:p-10 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                <BookOpen className="h-6 w-6" strokeWidth={1.8} />
              </div>

              <h2 className="mt-5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                AI এখনো আপনার ব্যবসা সম্পর্কে কিছু জানে না
              </h2>
              <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
                উপরের সাধারণ প্রশ্নগুলো ট্যাপ করে অথবা নতুন তথ্য যোগ করে আপনার AI সহকারীকে শেখানো শুরু করুন।
              </p>

              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => openAddModal()}
                  className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  <span>নতুন তথ্য যোগ করুন</span>
                </button>
              </div>
            </section>
          ) : filteredItems.length === 0 ? (
            /* DISTINCT EMPTY SEARCH / CATEGORY FILTER STATE */
            <section className="xona-glass p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/8 text-[#0E6B5C] dark:text-[#E9A426]">
                <Search className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <h2 className="mt-4 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                খুঁজে পাওয়া যায়নি
              </h2>
              <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                {searchQuery
                  ? `“${searchQuery}” এর সাথে কোনো তথ্য মেলেনি।`
                  : 'এই বিভাগে এখনো কোনো তথ্য যোগ করা হয়নি।'}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer"
                  >
                    সার্চ মুছুন
                  </button>
                )}
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() =>
                      openAddModal({
                        type: 'faq',
                        category: selectedCategory,
                      })
                    }
                    className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2} />
                    <span>এই বিভাগে যোগ করুন</span>
                  </button>
                )}
              </div>
            </section>
          ) : (
            /* MASONRY 2-COLUMN DESKTOP / 1-COLUMN MOBILE KNOWLEDGE CARDS */
            <div className="columns-1 md:columns-2 gap-4 space-y-4">
              {filteredItems.map((item) => {
                const catMeta =
                  KNOWLEDGE_CATEGORIES.find((c) => c.id === item.category) ??
                  KNOWLEDGE_CATEGORIES[KNOWLEDGE_CATEGORIES.length - 1];
                const isBlock = item.type === 'block';
                const isExpanded = Boolean(expandedBlocks[item.id]);
                const isPreviewSelected = selectedPreviewFaqId === item.id;
                const isLongBlock = isBlock && item.body.length > 140;

                return (
                  <article
                    key={item.id}
                    className={`break-inside-avoid relative overflow-hidden xona-glass xona-card-lift p-5 transition-all ${
                      !item.active ? 'opacity-60' : ''
                    } ${
                      isPreviewSelected
                        ? 'ring-2 ring-[#E9A426]/70 border-[#E9A426]/70'
                        : ''
                    }`}
                  >
                    {/* Top Meta Row: Category + Type/Inactive indicator + Active Switch */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold min-w-0">
                        <span className={catMeta.iconColorClass}>{catMeta.label}</span>
                        <span aria-hidden="true" className="opacity-40">·</span>
                        <span className="inline-flex items-center gap-1 text-[#4C7169] dark:text-[#B9CFC9]">
                          {isBlock ? (
                            <>
                              <FileText className="h-3 w-3" strokeWidth={1.8} />
                              <span>তথ্য ব্লক</span>
                            </>
                          ) : (
                            <>
                              <HelpCircle className="h-3 w-3" strokeWidth={1.8} />
                              <span>প্রশ্ন-উত্তর</span>
                            </>
                          )}
                        </span>
                        {!item.active && (
                          <>
                            <span aria-hidden="true" className="opacity-40">·</span>
                            <span className="text-[#E4572E]">বন্ধ আছে</span>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.active}
                        aria-label={item.active ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন'}
                        disabled={togglingId === item.id}
                        onClick={() => void handleToggleActive(item)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          item.active
                            ? 'bg-[#2FBF71]'
                            : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                            item.active ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    {/* Card Content */}
                    <div
                      onClick={() => {
                        if (!isBlock && item.active) {
                          setSelectedPreviewFaqId(item.id);
                        }
                      }}
                      className={`mt-3.5 ${isBlock ? 'pl-2' : ''} ${
                        !isBlock && item.active ? 'cursor-pointer' : ''
                      }`}
                    >
                      <h3
                        className={`font-serif-bn font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug break-words ${
                          isBlock ? 'text-lg' : 'text-[19px]'
                        }`}
                      >
                        {item.title}
                      </h3>

                      <p
                        className={`mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9] whitespace-pre-line break-words ${
                          isBlock && !isExpanded ? 'line-clamp-3' : ''
                        }`}
                      >
                        {item.body}
                      </p>

                      {isLongBlock && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBlockExpand(item.id);
                          }}
                          className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <span>সংক্ষিপ্ত করুন</span>
                              <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                            </>
                          ) : (
                            <>
                              <span>আরো দেখুন</span>
                              <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {/* Bottom Actions Row */}
                    <div
                      className={`mt-4 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2 ${
                        isBlock ? 'pl-2' : ''
                      }`}
                    >
                      {!isBlock && item.active ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPreviewFaqId(item.id);
                            if (window.innerWidth < 1280) {
                              setMobilePreviewOpen(true);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.9} />
                          <span>{isPreviewSelected ? 'প্রিভিউতে আছে' : 'প্রিভিউ দেখুন'}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/70">
                          {item.active ? 'AI-এর জ্ঞানে যুক্ত' : 'AI ব্যবহার করবে না'}
                        </span>
                      )}

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          aria-label={`${item.title} এডিট করুন`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#355952] hover:bg-[#0E6B5C]/10 hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/10 dark:hover:text-[#E9A426] transition-colors cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.8} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`${item.title} মুছে ফেলুন`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#355952] hover:bg-[#E4572E]/12 hover:text-[#E4572E] dark:text-[#B9CFC9] dark:hover:bg-[#E4572E]/15 dark:hover:text-[#E4572E] transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sticky Phone-Shaped Grounded Test Chat (Desktop xl+) */}
        <div className="xl:col-span-3">
          <AnswerPreviewDesktop
            tenant={tenant}
            activeItems={activeItems}
            selectedFaq={selectedPreviewFaq}
            onAddMissingQuestion={(q) => openAddModal({ type: 'faq', title: q })}
          />
        </div>
      </div>
        </>
      )}

      {/* MOBILE FLOATING ACTION BUTTON (left-aligned above bottom nav, clear of support pill) */}
      <button
        type="button"
        onClick={() => openAddModal()}
        className="lg:hidden fixed bottom-[76px] left-4 z-30 xona-btn-primary px-4 py-3 text-sm shadow-[0_14px_34px_-6px_rgba(233,164,38,0.65)] cursor-pointer"
      >
        <Plus className="h-4 w-4" strokeWidth={2.4} />
        <span>নতুন তথ্য যোগ করুন</span>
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
          className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/65 backdrop-blur-sm"
        >
          <div className="w-full max-w-md h-full flex flex-col bg-[#FAF6F0] dark:bg-[#0A2E27] border-l border-[#0E6B5C]/20 dark:border-[#FAF6F0]/12 shadow-2xl">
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
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/10 cursor-pointer"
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
                          className={`font-bold px-2 py-0.5 rounded ${
                            ver.action === 'deleted'
                              ? 'bg-[#E4572E]/15 text-[#B53714] dark:text-[#FFB09A]'
                              : ver.action === 'restored'
                                ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                                : 'bg-[#E9A426]/15 text-[#9A650B] dark:text-[#F6CB73]'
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
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer disabled:opacity-50"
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
