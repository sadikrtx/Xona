import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  FileText,
  HelpCircle,
  Loader2,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  KNOWLEDGE_CATEGORIES,
  toBanglaNumber,
  type KnowledgeCategoryId,
  type KnowledgeItemRecord,
  type KnowledgeItemType,
} from '../../types/xona';

export interface KnowledgeItemDraft {
  type: KnowledgeItemType;
  category: KnowledgeCategoryId;
  title: string;
  body: string;
  active: boolean;
}

interface KnowledgeItemModalProps {
  open: boolean;
  editingItem: KnowledgeItemRecord | null;
  prefill?: {
    type?: KnowledgeItemType;
    category?: KnowledgeCategoryId;
    title?: string;
  } | null;
  onClose: () => void;
  onSave: (draft: KnowledgeItemDraft, editingId?: string) => Promise<void>;
}

const MAX_TITLE = 220;
const MAX_BODY = 4000;

export function KnowledgeItemModal({
  open,
  editingItem,
  prefill,
  onClose,
  onSave,
}: KnowledgeItemModalProps) {
  const [type, setType] = useState<KnowledgeItemType>('faq');
  const [category, setCategory] = useState<KnowledgeCategoryId>('business');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const [initialSnapshot, setInitialSnapshot] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setConfirmDiscardOpen(false);

    if (editingItem) {
      setType(editingItem.type);
      setCategory(editingItem.category);
      setTitle(editingItem.title);
      setBody(editingItem.body);
      setActive(editingItem.active);
      setInitialSnapshot(
        JSON.stringify({
          type: editingItem.type,
          category: editingItem.category,
          title: editingItem.title,
          body: editingItem.body,
          active: editingItem.active,
        }),
      );
    } else {
      const nextType = prefill?.type ?? 'faq';
      const nextCategory = prefill?.category ?? 'business';
      const nextTitle = prefill?.title ?? '';
      setType(nextType);
      setCategory(nextCategory);
      setTitle(nextTitle);
      setBody('');
      setActive(true);
      setInitialSnapshot(
        JSON.stringify({
          type: nextType,
          category: nextCategory,
          title: nextTitle,
          body: '',
          active: true,
        }),
      );
    }
  }, [open, editingItem, prefill]);

  const isDirty =
    open &&
    JSON.stringify({ type, category, title, body, active }) !== initialSnapshot;

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
        } else {
          requestClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const canSave = title.trim().length > 0 && body.trim().length > 0 && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanTitle = title.trim().slice(0, MAX_TITLE);
    const cleanBody = body.trim().slice(0, MAX_BODY);

    if (!cleanTitle || !cleanBody) {
      setErrorMsg('প্রশ্ন/শিরোনাম এবং উত্তর/বিবরণ উভয়ই লিখুন।');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          type,
          category,
          title: cleanTitle,
          body: cleanBody,
          active,
        },
        editingItem?.id,
      );
      onClose();
    } catch {
      setErrorMsg('তথ্য সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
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
          transition={{ duration: 0.16 }}
          onClick={requestClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="knowledge-modal-title"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 28, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-[24px] sm:rounded-[24px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-7 shadow-[0_28px_80px_-18px_rgba(6,35,30,0.8)]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <h2
                  id="knowledge-modal-title"
                  className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
                >
                  {editingItem ? 'তথ্য এডিট করুন' : 'নতুন তথ্য যোগ করুন'}
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                  আপনার ব্যবসার সঠিক তথ্য লিখুন, AI ঠিক এটাই কাস্টমারকে বলবে।
                </p>
              </div>
              <button
                type="button"
                onClick={requestClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-2.5 text-sm text-[#B53714] dark:text-[#FFB09A]"
              >
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-5">
              {/* Kind Selector: Two Selectable Cards */}
              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2">
                  তথ্যের ধরন
                </span>
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      {
                        value: 'faq' as KnowledgeItemType,
                        label: 'প্রশ্ন-উত্তর',
                        hint: 'কাস্টমারের সাধারণ প্রশ্ন',
                        icon: HelpCircle,
                      },
                      {
                        value: 'block' as KnowledgeItemType,
                        label: 'তথ্য ব্লক',
                        hint: 'বিস্তারিত নীতিমালা বা বিবরণ',
                        icon: FileText,
                      },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const selected = type === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setType(opt.value)}
                        aria-pressed={selected}
                        className={`rounded-2xl p-3.5 text-left border transition-all cursor-pointer ${
                          selected
                            ? 'border-[#E9A426] bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0]'
                            : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45'
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 ${
                            selected ? 'text-[#0E6B5C] dark:text-[#E9A426]' : 'opacity-70'
                          }`}
                          strokeWidth={1.9}
                        />
                        <p className="mt-2 text-sm font-bold">{opt.label}</p>
                        <p className="text-[11px] opacity-80 mt-0.5">{opt.hint}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Category Selector */}
              <div>
                <label
                  htmlFor="knowledge-category"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  বিভাগ
                </label>
                <select
                  id="knowledge-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as KnowledgeCategoryId)}
                  className="xona-input cursor-pointer"
                >
                  {KNOWLEDGE_CATEGORIES.map((cat) => (
                    <option
                      key={cat.id}
                      value={cat.id}
                      className="bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0]"
                    >
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Question or Title */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="knowledge-title"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
                  >
                    {type === 'faq' ? 'কাস্টমারের প্রশ্ন' : 'শিরোনাম'}
                  </label>
                  <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {toBanglaNumber(title.length)} / {toBanglaNumber(MAX_TITLE)}
                  </span>
                </div>
                <input
                  id="knowledge-title"
                  type="text"
                  maxLength={MAX_TITLE}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    type === 'faq'
                      ? 'যেমন: ঢাকার বাইরে ডেলিভারি চার্জ কত?'
                      : 'যেমন: আমাদের রিটার্ন ও এক্সচেঞ্জ নীতিমালা'
                  }
                  className="xona-input"
                />
              </div>

              {/* Answer or Body with Character Count */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="knowledge-body"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
                  >
                    {type === 'faq' ? 'AI যে উত্তর দেবে' : 'বিস্তারিত তথ্য'}
                  </label>
                  <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {toBanglaNumber(body.length)} / {toBanglaNumber(MAX_BODY)}
                  </span>
                </div>
                <textarea
                  id="knowledge-body"
                  rows={type === 'block' ? 6 : 4}
                  maxLength={MAX_BODY}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={
                    type === 'faq'
                      ? 'সংক্ষেপে ও স্পষ্টভাবে লিখুন AI কাস্টমারকে কী বলবে...'
                      : 'সম্পূর্ণ নীতিমালা বা বিবরণ এখানে লিখুন...'
                  }
                  className="xona-input resize-y"
                />
              </div>

              {/* Active Toggle */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    সক্রিয় রাখুন
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    চালু থাকলে AI কাস্টমারের প্রশ্নে এই তথ্য ব্যবহার করবে।
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={active}
                  onClick={() => setActive((prev) => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    active ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                      active ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Footer Actions */}
              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={requestClose}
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
                      <span>সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Unsaved Changes Confirmation Overlay */}
            {confirmDiscardOpen && (
              <div className="absolute inset-0 z-20 flex items-center justify-center rounded-[24px] bg-[#06231E]/88 backdrop-blur-md p-6">
                <div className="xona-glass max-w-sm w-full p-6 text-center bg-[#FAF6F0] dark:bg-[#0A2E27]">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E9A426]/18 text-[#E9A426]">
                    <AlertTriangle className="h-5 w-5" strokeWidth={1.9} />
                  </div>
                  <h3 className="mt-4 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    পরিবর্তন সেভ হয়নি, বের হবেন?
                  </h3>
                  <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    বের হয়ে গেলে লেখা তথ্য হারিয়ে যাবে।
                  </p>
                  <div className="mt-5 flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setConfirmDiscardOpen(false)}
                      className="xona-btn-primary px-5 py-2 text-xs cursor-pointer"
                    >
                      থাকুন
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDiscardOpen(false);
                        onClose();
                      }}
                      className="xona-btn-secondary px-5 py-2 text-xs cursor-pointer"
                    >
                      বের হয়ে যান
                    </button>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface DeleteKnowledgeDialogProps {
  item: KnowledgeItemRecord | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function DeleteKnowledgeDialog({
  item,
  deleting,
  onCancel,
  onConfirm,
}: DeleteKnowledgeDialogProps) {
  return (
    <AnimatePresence>
      {item && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={() => !deleting && onCancel()}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/80 backdrop-blur-sm p-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[22px] border border-[#E4572E]/35 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 shadow-2xl"
          >
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#E4572E]/15 text-[#E4572E]">
                <Trash2 className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="min-w-0">
                <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  তথ্যটি মুছে ফেলবেন?
                </h3>
                <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed break-words">
                  “{item.title}” মুছে ফেললে AI আর এই তথ্য ব্যবহার করতে পারবে না।
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={onCancel}
                className="xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void onConfirm()}
                className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] px-5 py-2 text-xs sm:text-sm font-semibold text-[#FAF6F0] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>মুছে ফেলা হচ্ছে...</span>
                  </>
                ) : (
                  <span>মুছে ফেলুন</span>
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
