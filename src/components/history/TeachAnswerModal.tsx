import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpen,
  Building2,
  CreditCard,
  FolderOpen,
  HelpCircle,
  Loader2,
  Package,
  RotateCcw,
  Save,
  ShoppingBag,
  Truck,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  KNOWLEDGE_CATEGORIES,
  toBanglaNumber,
  type KnowledgeCategoryId,
  type TenantCallRecord,
} from '../../types/xona';

interface TeachAnswerModalProps {
  open: boolean;
  tenantId: string;
  initialQuestion: string;
  calls: TenantCallRecord[];
  onClose: () => void;
  onSuccessToast: (message: string) => void;
}

const CATEGORY_ICONS: Record<KnowledgeCategoryId, typeof Building2> = {
  business: Building2,
  products: Package,
  delivery: Truck,
  returns: RotateCcw,
  payment: CreditCard,
  order_process: ShoppingBag,
  other: FolderOpen,
};

export function TeachAnswerModal({
  open,
  tenantId,
  initialQuestion,
  calls,
  onClose,
  onSuccessToast,
}: TeachAnswerModalProps) {
  const [question, setQuestion] = useState(initialQuestion);
  const [answer, setAnswer] = useState('');
  const [category, setCategory] = useState<KnowledgeCategoryId>('business');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuestion(initialQuestion);
      setAnswer('');
      setCategory('business');
      setErrorMsg(null);
    }
  }, [open, initialQuestion]);

  const canSave = question.trim().length > 0 && answer.trim().length > 0 && !saving;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanQuestion = question.trim().slice(0, 220);
    const cleanAnswer = answer.trim().slice(0, 4000);
    if (!cleanQuestion) {
      setErrorMsg('প্রশ্নটি লিখুন।');
      return;
    }
    if (!cleanAnswer) {
      setErrorMsg('AI-কে শেখানোর জন্য উত্তর লেখা আবশ্যক।');
      return;
    }

    setSaving(true);
    try {
      const targetQuestion = initialQuestion.trim();
      const matchingCalls = calls.filter(
        (call) =>
          Array.isArray(call.unanswered) &&
          call.unanswered.some((q) => typeof q === 'string' && q.trim() === targetQuestion),
      );

      // Batch 1: Create the new active FAQ + update up to 400 matching calls
      const newFaqRef = doc(collection(db, 'tenants', tenantId, 'knowledgeItems'));
      const firstBatch = writeBatch(db);
      firstBatch.set(newFaqRef, {
        tenantId,
        type: 'faq',
        category,
        title: cleanQuestion,
        body: cleanAnswer,
        active: true,
        sortOrder: Date.now(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const firstChunk = matchingCalls.slice(0, 400);
      for (const call of firstChunk) {
        const nextUnanswered = (call.unanswered ?? []).filter(
          (q) => typeof q !== 'string' || q.trim() !== targetQuestion,
        );
        firstBatch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
          unanswered: nextUnanswered,
        });
      }
      await firstBatch.commit();

      // Any remaining matching calls beyond 400
      for (let i = 400; i < matchingCalls.length; i += 400) {
        const chunk = matchingCalls.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const call of chunk) {
          const nextUnanswered = (call.unanswered ?? []).filter(
            (q) => typeof q !== 'string' || q.trim() !== targetQuestion,
          );
          batch.update(doc(db, 'tenants', tenantId, 'calls', call.id), {
            unanswered: nextUnanswered,
          });
        }
        await batch.commit();
      }

      // Keep tenant.setup.knowledgeAdded synced (>= 3 active knowledge items)
      try {
        const activeSnap = await getDocs(
          query(
            collection(db, 'tenants', tenantId, 'knowledgeItems'),
            where('tenantId', '==', tenantId),
            limit(200),
          ),
        );
        const activeCount = activeSnap.docs.filter((d) => d.data()?.active === true).length;
        await updateDoc(doc(db, 'tenants', tenantId), {
          'setup.knowledgeAdded': activeCount >= 3,
        });
      } catch {
        // Non-blocking setup flag sync
      }

      onSuccessToast(
        matchingCalls.length > 0
          ? `সক্রিয় FAQ যুক্ত হয়েছে এবং ${toBanglaNumber(matchingCalls.length)}টি কল থেকে প্রশ্নটি সরানো হয়েছে`
          : 'AI শিখে গেছে — পরের কল থেকে এই উত্তর দেবে',
      );
      onClose();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `tenants/${tenantId}/knowledgeItems`);
      } catch {
        setErrorMsg('উত্তরটি সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={() => !saving && onClose()}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/78 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ y: 28, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-[26px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-7 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426]">
                  <BookOpen className="h-5 w-5" strokeWidth={1.9} />
                </div>
                <div>
                  <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    AI-কে উত্তর শেখান
                  </h2>
                  <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    সেভ করলে এটি আপনার জ্ঞানভাণ্ডারে সক্রিয় প্রশ্নোত্তর হিসেবে যুক্ত হবে।
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-5">
              {/* Editable Question */}
              <div>
                <label
                  htmlFor="teach-question-input"
                  className="flex items-center gap-1.5 text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  <HelpCircle className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
                  <span>কাস্টমারের প্রশ্ন</span>
                </label>
                <input
                  id="teach-question-input"
                  type="text"
                  required
                  maxLength={220}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  className="xona-input"
                />
              </div>

              {/* Required Answer */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="teach-answer-input"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
                  >
                    AI কী উত্তর দেবে <span className="text-[#E4572E]">*</span>
                  </label>
                  <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    {toBanglaNumber(answer.length)}/{toBanglaNumber(4000)}
                  </span>
                </div>
                <textarea
                  id="teach-answer-input"
                  rows={4}
                  required
                  maxLength={4000}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="স্পষ্ট ও সহজ বাংলায় উত্তর লিখুন, যাতে পরের কলে AI ঠিক এটাই বলতে পারে..."
                  className="xona-input resize-y min-h-[110px]"
                />
              </div>

              {/* Prompt 3 Categories */}
              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2">
                  বিভাগ নির্বাচন করুন
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {KNOWLEDGE_CATEGORIES.map((cat) => {
                    const Icon = CATEGORY_ICONS[cat.id];
                    const selected = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setCategory(cat.id)}
                        aria-pressed={selected}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all cursor-pointer text-left ${
                          selected
                            ? 'border-[#E9A426] bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                            : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            selected ? 'text-[#0E6B5C] dark:text-[#E9A426]' : 'opacity-75'
                          }`}
                          strokeWidth={1.8}
                        />
                        <span className="truncate">{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {errorMsg && (
                <p role="alert" className="text-sm text-[#E4572E]">
                  {errorMsg}
                </p>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={!canSave}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>সেভ করে শেখান</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
