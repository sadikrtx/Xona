import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  MessageCircleQuestion,
  Plus,
  Send,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import { matchKnowledgeAnswer } from '../../lib/knowledgeMatchUtils';
import { toBanglaNumber, type KnowledgeItemRecord } from '../../types/xona';
import { splitKnowledgeBody } from './KnowledgeItemModal';

interface KnowledgeQuickTestBoxProps {
  activeItems: KnowledgeItemRecord[];
  onAddMissingQuestion: (question: string) => void;
  onOpenFullPreview: () => void;
}

export function KnowledgeQuickTestBox({
  activeItems,
  onAddMissingQuestion,
  onOpenFullPreview,
}: KnowledgeQuickTestBoxProps) {
  const [question, setQuestion] = useState('');
  const [submittedQuestion, setSubmittedQuestion] = useState('');

  const quickChips = useMemo(() => {
    const faqs = activeItems.filter((item) => item.type === 'faq');
    const source = faqs.length > 0 ? faqs : activeItems;
    return source.slice(0, 4).map((item) => item.title.trim()).filter(Boolean);
  }, [activeItems]);

  const result = useMemo(() => {
    if (!submittedQuestion.trim()) return null;
    return matchKnowledgeAnswer(submittedQuestion, activeItems);
  }, [submittedQuestion, activeItems]);

  const runTest = (rawQ: string) => {
    const clean = rawQ.trim();
    if (!clean) return;
    setQuestion(clean);
    setSubmittedQuestion(clean);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runTest(question);
  };

  const parsedAnswer = result?.found ? splitKnowledgeBody(result.answerText) : null;

  return (
    <section
      aria-label="AI-কে জিজ্ঞেস করে দেখুন"
      className="relative overflow-hidden rounded-[24px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-gradient-to-br from-[#0E6B5C]/[0.07] via-[#FAF6F0] to-[#E9A426]/[0.08] dark:from-[#0E6B5C]/28 dark:via-[#0A2E27] dark:to-[#E9A426]/[0.08] p-4 sm:p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E] shadow-sm">
            <MessageCircleQuestion className="h-5 w-5" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] leading-tight">
              AI-কে জিজ্ঞেস করে দেখুন
            </h2>
            <p className="text-[11px] sm:text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
              শুধু সংরক্ষিত{' '}
              <span className="font-semibold xona-digits">
                {toBanglaNumber(activeItems.length)}
              </span>
              টি সক্রিয় তথ্য থেকে উত্তর দেখাবে
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFullPreview}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 bg-white/70 dark:bg-[#06231E]/55 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:border-[#0E6B5C]/45 cursor-pointer transition-colors"
        >
          <Smartphone className="h-3.5 w-3.5" strokeWidth={2} />
          <span>ফোন প্রিভিউ</span>
        </button>
      </div>

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="mt-3.5 flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="যেমন: ঢাকার বাইরে ডেলিভারি চার্জ কত?"
            className="xona-input min-h-[46px] pr-10 text-sm placeholder:italic bg-white/85 dark:bg-[#06231E]/65"
          />
          {question && (
            <button
              type="button"
              onClick={() => {
                setQuestion('');
                setSubmittedQuestion('');
              }}
              aria-label="প্রশ্ন মুছুন"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-full text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={!question.trim()}
          aria-label="উত্তর দেখুন"
          className="inline-flex min-h-[46px] min-w-[46px] sm:px-4 items-center justify-center gap-1.5 rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E] text-sm font-bold shadow-sm hover:opacity-95 disabled:opacity-45 cursor-pointer transition-opacity shrink-0"
        >
          <Send className="h-4 w-4" strokeWidth={2.2} />
          <span className="hidden sm:inline">যাচাই</span>
        </button>
      </form>

      {/* Quick chips from saved active knowledge */}
      {quickChips.length > 0 && !result && (
        <div className="mt-3 flex items-center gap-2 overflow-x-auto xona-scroll-clean pb-0.5">
          <span className="text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9] shrink-0">
            চেষ্টা করুন:
          </span>
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => runTest(chip)}
              className="rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-white/75 dark:bg-[#06231E]/50 px-3 py-1.5 text-[11px] font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#0E6B5C] dark:hover:border-[#E9A426] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Grounded Answer Preview */}
      {result && (
        <div className="mt-3.5 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-white/85 dark:bg-[#06231E]/75 p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              প্রশ্ন: <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">“{submittedQuestion}”</span>
            </p>
            <button
              type="button"
              onClick={() => setSubmittedQuestion('')}
              aria-label="উত্তর বন্ধ করুন"
              className="text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:text-[#FAF6F0] cursor-pointer p-0.5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {result.found && parsedAnswer ? (
            <>
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#2FBF71]/16 text-[#1D884F] dark:text-[#5BE096]">
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={2.2} />
                </span>
                <div className="min-w-0 space-y-1.5">
                  <p className="text-sm leading-relaxed text-[#06231E] dark:text-[#FAF6F0] whitespace-pre-line break-words">
                    {parsedAnswer.answer}
                  </p>
                  {parsedAnswer.example && (
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] italic break-words">
                      উদাহরণ: {parsedAnswer.example}
                    </p>
                  )}
                </div>
              </div>
              <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                <span className="inline-flex items-center gap-1 font-semibold text-[#0E6B5C] dark:text-[#6EE7C8]">
                  <BookOpenCheck className="h-3.5 w-3.5" />
                  <span>উৎস:</span>
                </span>
                <span className="font-medium text-[#06231E] dark:text-[#FAF6F0] truncate max-w-[260px]">
                  {result.sourceTitle}
                </span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>{result.sourceCategoryLabel}</span>
                <span aria-hidden="true" className="opacity-45">·</span>
                <span>
                  {result.confidence === 'high' ? 'সরাসরি মিল' : 'কাছাকাছি মিল'}
                </span>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5 text-sm text-[#355952] dark:text-[#B9CFC9]">
                <AlertCircle className="h-4 w-4 mt-0.5 text-[#E9A426] shrink-0" />
                <p className="leading-relaxed">
                  {activeItems.length === 0
                    ? 'আপনার জ্ঞানভাণ্ডারে এখনো কোনো সক্রিয় তথ্য নেই। তাই AI এই প্রশ্নের উত্তর দিতে পারেনি।'
                    : 'সংরক্ষিত তথ্য থেকে এই প্রশ্নের নিশ্চিত উত্তর পাওয়া যায়নি। AI বানিয়ে কোনো উত্তর দেয় না।'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onAddMissingQuestion(submittedQuestion)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#0E6B5C] dark:bg-[#E9A426] px-4 py-2 text-xs font-bold text-[#FAF6F0] dark:text-[#06231E] hover:opacity-95 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
                <span>এই প্রশ্নের উত্তর যোগ করুন</span>
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
