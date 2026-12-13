import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpenCheck,
  Bot,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { matchKnowledgeAnswer } from '../../lib/knowledgeMatchUtils';
import {
  toBanglaNumber,
  type KnowledgeItemRecord,
  type TenantRecord,
} from '../../types/xona';

interface ChatTurn {
  id: string;
  role: 'customer' | 'ai';
  text: string;
  found?: boolean;
  sourceTitle?: string;
  sourceCategoryLabel?: string;
  sourceTypeLabel?: string;
  missedQuestion?: string;
}

interface AnswerPreviewContentProps {
  tenant: TenantRecord | null;
  activeItems: KnowledgeItemRecord[];
  selectedFaq: KnowledgeItemRecord | null;
  onAddMissingQuestion?: (question: string) => void;
  fullWidth?: boolean;
}

export function AnswerPreviewPhoneFrame({
  tenant,
  activeItems,
  selectedFaq,
  onAddMissingQuestion,
  fullWidth = false,
}: AnswerPreviewContentProps) {
  const { siteName } = useSiteSettings();
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;
  const greeting =
    tenant?.aiSettings?.greeting?.trim() ||
    'আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী, কীভাবে সাহায্য করতে পারি?';

  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastInjectedFaqIdRef = useRef<string | null>(null);

  const askQuestion = (rawQuestion: string) => {
    const clean = rawQuestion.trim();
    if (!clean) return;

    const match = matchKnowledgeAnswer(clean, activeItems);
    const ts = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const userTurn: ChatTurn = {
      id: `q_${ts}`,
      role: 'customer',
      text: clean,
    };

    const aiTurn: ChatTurn = match.found
      ? {
          id: `a_${ts}`,
          role: 'ai',
          text: match.answerText,
          found: true,
          sourceTitle: match.sourceTitle,
          sourceCategoryLabel: match.sourceCategoryLabel,
          sourceTypeLabel: match.sourceTypeLabel,
        }
      : {
          id: `a_${ts}`,
          role: 'ai',
          text:
            activeItems.length === 0
              ? 'এখনো কোনো সক্রিয় তথ্য সেভ করা হয়নি। আগে অন্তত একটি প্রশ্ন-উত্তর বা তথ্য ব্লক যোগ করুন।'
              : 'আমার সেভ করা তথ্যে এই প্রশ্নের উত্তর নেই — আমি আন্দাজে কোনো উত্তর বানিয়ে বলবো না।',
          found: false,
          missedQuestion: clean,
        };

    setTurns((prev) => [...prev, userTurn, aiTurn]);
    setInput('');
  };

  // When merchant clicks "প্রিভিউ দেখুন" on a card, run that FAQ question immediately
  useEffect(() => {
    if (!selectedFaq) return;
    if (lastInjectedFaqIdRef.current === selectedFaq.id) return;
    lastInjectedFaqIdRef.current = selectedFaq.id;
    askQuestion(selectedFaq.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFaq?.id]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    askQuestion(input);
  };

  const quickPrompts = activeItems.slice(0, 3);

  return (
    <div
      className={`rounded-[30px] border-[2px] border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 bg-[#06231E] text-[#FAF6F0] p-2.5 shadow-[0_24px_60px_-20px_rgba(6,35,30,0.75)] ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      <div className="rounded-[24px] bg-gradient-to-b from-[#0A2E27] via-[#06231E] to-[#06231E] overflow-hidden border border-[#FAF6F0]/10 flex flex-col">
        {/* Top bar */}
        <div className="pt-3 pb-3 px-4 border-b border-[#FAF6F0]/10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#E9A426]/20 text-[#E9A426]">
                <Bot className="h-4 w-4" strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#FAF6F0] truncate">{botName}</p>
                <p className="text-[10px] text-[#9CCAC0] xona-digits">
                  জ্ঞানভিত্তিক টেস্ট চ্যাট · {toBanglaNumber(activeItems.length)}টি সক্রিয় উৎস
                </p>
              </div>
            </div>

            {turns.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTurns([]);
                  lastInjectedFaqIdRef.current = null;
                }}
                title="চ্যাট রিসেট করুন"
                className="inline-flex items-center gap-1 rounded-full border border-[#FAF6F0]/18 px-2.5 py-1 text-[10px] font-semibold text-[#B9CFC9] hover:text-[#FAF6F0] cursor-pointer shrink-0"
              >
                <RotateCcw className="h-3 w-3" strokeWidth={2} />
                <span>রিসেট</span>
              </button>
            )}
          </div>
        </div>

        {/* Interactive Chat Transcript */}
        <div
          ref={scrollRef}
          className={`p-3.5 space-y-3 overflow-y-auto ${
            fullWidth ? 'min-h-[340px] max-h-[460px]' : 'min-h-[290px] max-h-[360px]'
          }`}
        >
          {/* AI Greeting Bubble */}
          <div className="flex items-start gap-2">
            <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-[#0E6B5C]/45 border border-[#FAF6F0]/12 px-3.5 py-2.5 text-xs leading-relaxed text-[#FAF6F0]">
              {greeting}
            </div>
          </div>

          {turns.length === 0 && (
            <div className="pt-2 space-y-2.5">
              <p className="text-[11px] text-[#9CCAC0] leading-relaxed">
                কাস্টমারের মতো যেকোনো প্রশ্ন লিখে টেস্ট করুন — AI শুধু আপনার সেভ করা তথ্য থেকেই উত্তর দেবে এবং উৎস দেখাবে।
              </p>
              {quickPrompts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {quickPrompts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => askQuestion(item.title)}
                      className="rounded-xl border border-[#FAF6F0]/16 bg-[#FAF6F0]/[0.06] hover:border-[#E9A426]/70 px-2.5 py-1.5 text-left text-[11px] text-[#E6F1EE] transition-colors cursor-pointer"
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {turns.map((turn) => (
            <motion.div
              key={turn.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className={turn.role === 'customer' ? 'flex justify-end' : 'flex flex-col items-start gap-1.5'}
            >
              {turn.role === 'customer' ? (
                <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-[#E9A426] text-[#06231E] px-3.5 py-2 text-xs font-semibold leading-relaxed shadow-sm break-words">
                  {turn.text}
                </div>
              ) : (
                <>
                  <div
                    className={`max-w-[92%] rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs leading-relaxed text-[#FAF6F0] whitespace-pre-line break-words border ${
                      turn.found
                        ? 'bg-[#0E6B5C]/48 border-[#2FBF71]/40'
                        : 'bg-[#E4572E]/18 border-[#E4572E]/40'
                    }`}
                  >
                    {turn.text}
                  </div>

                  {turn.found && turn.sourceTitle ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5 px-2 text-[10px] text-[#9AF0BE]">
                      <BookOpenCheck className="h-3 w-3 shrink-0" strokeWidth={2} />
                      <span>
                        উৎস: <strong className="font-semibold text-[#FAF6F0]">{turn.sourceTitle}</strong>
                        {turn.sourceCategoryLabel ? ` · ${turn.sourceCategoryLabel}` : ''}
                      </span>
                    </div>
                  ) : (
                    turn.missedQuestion &&
                    onAddMissingQuestion && (
                      <button
                        type="button"
                        onClick={() => onAddMissingQuestion(turn.missedQuestion!)}
                        className="ml-1 inline-flex items-center gap-1 rounded-lg border border-[#E9A426]/55 bg-[#E9A426]/15 px-2.5 py-1 text-[11px] font-semibold text-[#F6CB73] hover:bg-[#E9A426]/25 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" strokeWidth={2.3} />
                        <span>এই প্রশ্নের উত্তর যোগ করুন</span>
                      </button>
                    )
                  )}
                </>
              )}
            </motion.div>
          ))}
        </div>

        {/* Input Box */}
        <form
          onSubmit={handleSubmit}
          className="p-2.5 border-t border-[#FAF6F0]/12 bg-[#0A2E27]/75 flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="প্রশ্ন লিখে টেস্ট করুন..."
            aria-label="টেস্ট প্রশ্ন লিখুন"
            className="flex-1 min-w-0 rounded-xl border border-[#FAF6F0]/16 bg-[#06231E] px-3 py-2 text-xs text-[#FAF6F0] placeholder:text-[#8FB2AA] focus:outline-none focus:border-[#E9A426]"
          />
          <button
            type="submit"
            disabled={!input.trim()}
            aria-label="প্রশ্ন পাঠান"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E9A426] text-[#06231E] hover:brightness-105 disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        </form>

        {/* Grounded policy footer */}
        <div className="px-3.5 py-2 border-t border-[#FAF6F0]/8 bg-[#06231E] flex items-center justify-center gap-1.5 text-[10px] text-[#9CCAC0]">
          <ShieldCheck className="h-3 w-3 text-[#2FBF71] shrink-0" strokeWidth={2} />
          <span>শুধু সেভ করা সক্রিয় জ্ঞান থেকে উত্তর দেয় — আন্দাজে কিছু বলে না</span>
        </div>
      </div>
    </div>
  );
}

export function AnswerPreviewDesktop({
  tenant,
  activeItems,
  selectedFaq,
  onAddMissingQuestion,
}: AnswerPreviewContentProps) {
  return (
    <aside className="hidden xl:block sticky top-24">
      <AnswerPreviewPhoneFrame
        tenant={tenant}
        activeItems={activeItems}
        selectedFaq={selectedFaq}
        onAddMissingQuestion={onAddMissingQuestion}
      />
    </aside>
  );
}

interface AnswerPreviewSheetProps extends AnswerPreviewContentProps {
  open: boolean;
  onClose: () => void;
}

export function AnswerPreviewSheet({
  open,
  onClose,
  tenant,
  activeItems,
  selectedFaq,
  onAddMissingQuestion,
}: AnswerPreviewSheetProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="xl:hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-[#FAF6F0] dark:bg-[#0A2E27] p-4 pb-6 border-t sm:border border-[#FAF6F0]/15"
          >
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                জ্ঞানভিত্তিক টেস্ট চ্যাট
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="প্রিভিউ বন্ধ করুন"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
            <AnswerPreviewPhoneFrame
              tenant={tenant}
              activeItems={activeItems}
              selectedFaq={selectedFaq}
              onAddMissingQuestion={(q) => {
                onClose();
                onAddMissingQuestion?.(q);
              }}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
