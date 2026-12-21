import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Building2,
  ClipboardList,
  CreditCard,
  FileText,
  FolderOpen,
  HelpCircle,
  Loader2,
  Package,
  RotateCcw,
  Save,
  Trash2,
  Truck,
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

const EXAMPLE_MARKER_REGEX = /\n\nউদাহরণ:\s*([\s\S]+)$/;

export function splitKnowledgeBody(rawBody: string): {
  answer: string;
  example: string;
} {
  const text = rawBody ?? '';
  const match = text.match(EXAMPLE_MARKER_REGEX);
  if (!match || match.index === undefined) {
    return { answer: text, example: '' };
  }
  return {
    answer: text.slice(0, match.index).trimEnd(),
    example: match[1].trim(),
  };
}

export function composeKnowledgeBody(answer: string, example: string): string {
  const cleanAnswer = answer.trim();
  const cleanExample = example.trim();
  if (!cleanExample) {
    return cleanAnswer.slice(0, MAX_BODY);
  }
  const combined = `${cleanAnswer}\n\nউদাহরণ: ${cleanExample}`;
  return combined.slice(0, MAX_BODY);
}

const CATEGORY_ICON_MAP: Record<KnowledgeCategoryId, typeof Building2> = {
  business: Building2,
  products: Package,
  delivery: Truck,
  returns: RotateCcw,
  payment: CreditCard,
  order_process: ClipboardList,
  other: FolderOpen,
};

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
const MAX_EXAMPLE = 400;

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
  const [example, setExample] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [touched, setTouched] = useState<{ title?: boolean; body?: boolean }>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setTouched({});
    setConfirmDiscardOpen(false);

    if (editingItem) {
      const parsed = splitKnowledgeBody(editingItem.body);
      setType(editingItem.type);
      setCategory(editingItem.category);
      setTitle(editingItem.title);
      setBody(parsed.answer);
      setExample(parsed.example);
      setActive(editingItem.active);
      setInitialSnapshot(
        JSON.stringify({
          type: editingItem.type,
          category: editingItem.category,
          title: editingItem.title,
          body: parsed.answer,
          example: parsed.example,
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
      setExample('');
      setActive(true);
      setInitialSnapshot(
        JSON.stringify({
          type: nextType,
          category: nextCategory,
          title: nextTitle,
          body: '',
          example: '',
          active: true,
        }),
      );
    }
  }, [open, editingItem, prefill]);

  const isDirty =
    open &&
    JSON.stringify({ type, category, title, body, example, active }) !== initialSnapshot;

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

  const cleanTitle = title.trim();
  const cleanBody = body.trim();
  const titleError =
    touched.title && cleanTitle.length === 0
      ? type === 'faq'
        ? 'অনুগ্রহ করে কাস্টমারের প্রশ্ন লিখুন।'
        : 'অনুগ্রহ করে একটি শিরোনাম লিখুন।'
      : null;
  const bodyError =
    touched.body && cleanBody.length === 0
      ? type === 'faq'
        ? 'অনুগ্রহ করে AI যে উত্তর দেবে তা লিখুন।'
        : 'অনুগ্রহ করে বিস্তারিত তথ্য লিখুন।'
      : null;

  const combinedLength = composeKnowledgeBody(body, example).length;
  const overLimit = combinedLength > MAX_BODY;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setTouched({ title: true, body: true });

    const finalTitle = title.trim().slice(0, MAX_TITLE);
    const finalAnswer = body.trim();
    const finalExample = example.trim().slice(0, MAX_EXAMPLE);

    if (!finalTitle || !finalAnswer) {
      setErrorMsg('প্রশ্ন/বিষয় এবং উত্তর উভয়ই পূরণ করুন।');
      return;
    }

    const composedBody = composeKnowledgeBody(finalAnswer, finalExample);
    if (composedBody.length === 0) {
      setErrorMsg('অনুগ্রহ করে একটি সঠিক উত্তর লিখুন।');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          type,
          category,
          title: finalTitle,
          body: composedBody,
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
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/75 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="knowledge-modal-title"
            initial={{ y: 48, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col w-full sm:max-w-xl max-h-[92dvh] sm:max-h-[88vh] rounded-t-[28px] sm:rounded-[24px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-[0_28px_80px_-18px_rgba(6,35,30,0.8)] overflow-hidden"
          >
            {/* Mobile Drag Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="h-1.5 w-11 rounded-full bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/22" />
            </div>

            {/* Sticky Top Header */}
            <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-3 sm:pt-5 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 shrink-0 bg-[#FAF6F0] dark:bg-[#0A2E27]">
              <div className="min-w-0">
                <h2
                  id="knowledge-modal-title"
                  className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-tight"
                >
                  {editingItem ? 'তথ্য এডিট করুন' : 'তথ্য যোগ করুন'}
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                  সঠিক তথ্য দিন — AI কাস্টমারের প্রশ্নে ঠিক এই তথ্য থেকেই উত্তর দেবে।
                </p>
              </div>
              <button
                type="button"
                onClick={requestClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-11 w-11 -mr-1.5 -mt-1 shrink-0 items-center justify-center rounded-full text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/10 cursor-pointer transition-colors"
              >
                <X className="h-5 w-5" strokeWidth={2} />
              </button>
            </div>

            {/* Form Wrapper with Scrollable Body + Sticky Bottom Save Bar */}
            <form
              onSubmit={handleSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean px-5 sm:px-6 py-5 space-y-5">
                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm font-medium text-[#B53714] dark:text-[#FFB09A]"
                  >
                    {errorMsg}
                  </div>
                )}

                {/* Kind Selector */}
                <div>
                  <span className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0] mb-2">
                    তথ্যের ধরন
                  </span>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          value: 'faq' as KnowledgeItemType,
                          label: 'প্রশ্ন-উত্তর (FAQ)',
                          hint: 'সরাসরি সাধারণ প্রশ্ন',
                          icon: HelpCircle,
                        },
                        {
                          value: 'block' as KnowledgeItemType,
                          label: 'তথ্য ব্লক',
                          hint: 'নীতিমালা বা বিস্তারিত',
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
                          className={`min-h-[60px] rounded-2xl p-3 text-left border transition-all cursor-pointer flex items-start gap-2.5 ${
                            selected
                              ? 'border-[#0E6B5C] bg-[#0E6B5C]/10 text-[#06231E] dark:border-[#E9A426] dark:bg-[#E9A426]/14 dark:text-[#FAF6F0]'
                              : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40'
                          }`}
                        >
                          <Icon
                            className={`h-4 w-4 mt-0.5 shrink-0 ${
                              selected ? 'text-[#0E6B5C] dark:text-[#E9A426]' : 'opacity-70'
                            }`}
                            strokeWidth={2}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold leading-tight">{opt.label}</p>
                            <p className="text-[11px] opacity-80 mt-0.5">{opt.hint}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Category Selector Chips */}
                <div>
                  <span className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0] mb-2">
                    বিভাগ বেছে নিন
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="বিভাগ"
                    className="flex flex-wrap gap-2"
                  >
                    {KNOWLEDGE_CATEGORIES.map((cat) => {
                      const Icon = CATEGORY_ICON_MAP[cat.id];
                      const selected = category === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setCategory(cat.id)}
                          className={`inline-flex items-center gap-1.5 min-h-[40px] rounded-full px-3.5 py-2 text-xs font-semibold border transition-all cursor-pointer ${
                            selected
                              ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E] shadow-sm'
                              : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-white/60 dark:bg-[#06231E]/45 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45'
                          }`}
                        >
                          <Icon
                            className={`h-3.5 w-3.5 shrink-0 ${
                              selected ? 'text-current' : cat.iconColorClass
                            }`}
                            strokeWidth={2}
                          />
                          <span>{cat.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Question / Subject */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label
                      htmlFor="knowledge-title"
                      className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0]"
                    >
                      {type === 'faq' ? 'প্রশ্ন / বিষয়' : 'বিষয় / শিরোনাম'}
                      <span className="text-[#E4572E] ml-0.5">*</span>
                    </label>
                    <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {toBanglaNumber(title.length)} / {toBanglaNumber(MAX_TITLE)}
                    </span>
                  </div>
                  <input
                    id="knowledge-title"
                    type="text"
                    maxLength={MAX_TITLE}
                    value={title}
                    onBlur={() => setTouched((prev) => ({ ...prev, title: true }))}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={
                      type === 'faq'
                        ? 'যেমন: ঢাকার বাইরে ডেলিভারি চার্জ কত?'
                        : 'যেমন: রিটার্ন ও এক্সচেঞ্জ নীতিমালা'
                    }
                    className={`xona-input min-h-[46px] placeholder:italic ${
                      titleError ? 'border-[#E4572E] focus:border-[#E4572E]' : ''
                    }`}
                  />
                  {titleError && (
                    <p className="mt-1.5 text-xs font-medium text-[#B53714] dark:text-[#FFB09A]">
                      {titleError}
                    </p>
                  )}
                </div>

                {/* Answer Textarea */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label
                      htmlFor="knowledge-body"
                      className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0]"
                    >
                      উত্তর
                      <span className="text-[#E4572E] ml-0.5">*</span>
                    </label>
                    <span
                      className={`text-[11px] xona-digits ${
                        overLimit
                          ? 'text-[#E4572E] font-bold'
                          : 'text-[#4C7169] dark:text-[#B9CFC9]'
                      }`}
                    >
                      {toBanglaNumber(combinedLength)} / {toBanglaNumber(MAX_BODY)}
                    </span>
                  </div>
                  <textarea
                    id="knowledge-body"
                    rows={type === 'block' ? 5 : 4}
                    maxLength={MAX_BODY}
                    value={body}
                    onBlur={() => setTouched((prev) => ({ ...prev, body: true }))}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder={
                      type === 'faq'
                        ? 'যেমন: ঢাকার ভেতরে ৬০ টাকা, ঢাকার বাইরে ১২০ টাকা। ২–৩ কার্যদিবসে ডেলিভারি।'
                        : 'যেমন: পণ্য হাতে পাওয়ার ৭ দিনের মধ্যে অব্যবহৃত অবস্থায় এক্সচেঞ্জ করা যাবে।'
                    }
                    className={`xona-input resize-y placeholder:italic leading-relaxed ${
                      bodyError ? 'border-[#E4572E] focus:border-[#E4572E]' : ''
                    }`}
                  />
                  {bodyError && (
                    <p className="mt-1.5 text-xs font-medium text-[#B53714] dark:text-[#FFB09A]">
                      {bodyError}
                    </p>
                  )}
                </div>

                {/* Optional Example */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label
                      htmlFor="knowledge-example"
                      className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0]"
                    >
                      উদাহরণ{' '}
                      <span className="text-xs font-normal text-[#4C7169] dark:text-[#B9CFC9]">
                        (ঐচ্ছিক)
                      </span>
                    </label>
                    <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {toBanglaNumber(example.length)} / {toBanglaNumber(MAX_EXAMPLE)}
                    </span>
                  </div>
                  <textarea
                    id="knowledge-example"
                    rows={2}
                    maxLength={MAX_EXAMPLE}
                    value={example}
                    onChange={(e) => setExample(e.target.value)}
                    placeholder="যেমন: কাস্টমার বললে “চট্টগ্রামে কত লাগবে?” → উত্তর হবে ১২০ টাকা।"
                    className="xona-input resize-none placeholder:italic text-sm leading-relaxed"
                  />
                  <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    বাস্তব উদাহরণ দিলে AI প্রশ্নটা আরও নির্ভুলভাবে বুঝতে পারবে।
                  </p>
                </div>

                {/* Active Toggle */}
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-white/50 dark:bg-[#06231E]/40 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      সক্রিয় রাখুন
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      চালু থাকলে AI সাথে সাথে এই তথ্য ব্যবহার করবে।
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    onClick={() => setActive((prev) => !prev)}
                    className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      active ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                    }`}
                  >
                    <span
                      className={`inline-block h-6 w-6 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                        active ? 'translate-x-7' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Sticky Bottom Save Bar */}
              <div className="sticky bottom-0 shrink-0 flex items-center gap-3 px-5 sm:px-6 pt-3.5 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/95 dark:bg-[#0A2E27]/95 backdrop-blur-md">
                <button
                  type="button"
                  onClick={requestClose}
                  className="xona-btn-secondary min-h-[46px] px-5 text-sm cursor-pointer shrink-0"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving || overLimit}
                  className="xona-btn-primary flex-1 min-h-[46px] px-6 text-sm cursor-pointer justify-center disabled:opacity-55"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>{editingItem ? 'আপডেট করুন' : 'সেভ করুন'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Unsaved Changes Confirmation Overlay */}
            {confirmDiscardOpen && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#06231E]/85 backdrop-blur-md p-6">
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
                      className="xona-btn-primary min-h-[44px] px-5 text-xs cursor-pointer"
                    >
                      থাকুন
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDiscardOpen(false);
                        onClose();
                      }}
                      className="xona-btn-secondary min-h-[44px] px-5 text-xs cursor-pointer"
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
                  “{item.title}” মুছে ফেললে AI আর এই তথ্য ব্যবহার করতে পারবে না। পরে ইতিহাস থেকে পুনরুদ্ধার করা যাবে।
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={onCancel}
                className="xona-btn-secondary min-h-[44px] px-5 text-xs sm:text-sm cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void onConfirm()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#E4572E] px-5 text-xs sm:text-sm font-semibold text-[#FAF6F0] transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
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
