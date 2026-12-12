import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookOpen,
  Calendar,
  Check,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Trash2,
} from 'lucide-react';
import {
  formatShortBanglaDate,
  type UnansweredQuestionGroup,
} from '../../lib/callHistoryUtils';

interface UnansweredTeachBoardProps {
  groups: UnansweredQuestionGroup[];
  dismissingQuestion: string | null;
  onTeach: (question: string) => void;
  onDismiss: (question: string) => Promise<void>;
}

export function UnansweredTeachBoard({
  groups,
  dismissingQuestion,
  onTeach,
  onDismiss,
}: UnansweredTeachBoardProps) {
  const [confirmDismissQuestion, setConfirmDismissQuestion] = useState<string | null>(null);

  if (groups.length === 0) {
    /* Calm Designed Empty Board State: Checkmark Orb + "সব প্রশ্নের উত্তর AI জানে" */
    return (
      <section className="xona-glass px-6 py-14 sm:py-20 text-center flex flex-col items-center justify-center">
        <div className="relative flex h-24 w-24 items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-[#2FBF71]/35 animate-xona-ring-1"
          />
          <div
            className="relative flex h-20 w-20 items-center justify-center rounded-full border border-[#2FBF71]/45 text-[#06231E] shadow-[0_0_40px_-8px_rgba(47,191,113,0.55)]"
            style={{
              background:
                'radial-gradient(circle at 35% 30%, #A9F5CB 0%, #2FBF71 58%, #0E6B5C 100%)',
            }}
          >
            <Check className="h-9 w-9 text-[#06231E]" strokeWidth={2.5} />
          </div>
        </div>

        <h2 className="mt-7 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          সব প্রশ্নের উত্তর AI জানে
        </h2>
        <p className="mt-2.5 max-w-md text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          সম্পন্ন কলগুলোতে এমন কোনো প্রশ্ন বাকি নেই যার উত্তর AI দিতে পারেনি। নতুন কোনো অজানা প্রশ্ন এলে এখানে জমা হবে।
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Teach Board Intro Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <MessageSquarePlus className="h-4 w-4" strokeWidth={1.9} />
            <span>শেখান বোর্ড</span>
          </p>
          <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            উত্তর না পাওয়া প্রশ্ন ({groups.length})
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
            সবচেয়ে বেশি জিজ্ঞেস করা প্রশ্নগুলো উপরে রাখা হয়েছে। এক ট্যাপেই উত্তর লিখে AI-কে শিখিয়ে দিন।
          </p>
        </div>
      </div>

      {/* Distinct Editorial Teach Cards (Not a timeline, not a table) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {groups.map((item) => {
          const isBusy = dismissingQuestion === item.question;
          return (
            <article
              key={item.question}
              className="xona-glass xona-card-lift relative overflow-hidden p-5 sm:p-6 flex flex-col justify-between gap-5 border-l-[4px] border-l-[#E9A426]"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                    <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>{item.count}টি কলে জিজ্ঞেস করা হয়েছে</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#4C7169] dark:text-[#B9CFC9] tabular-nums shrink-0">
                    <Calendar className="h-3.5 w-3.5 opacity-75" strokeWidth={1.8} />
                    <span>{formatShortBanglaDate(item.latestDate)}</span>
                  </span>
                </div>

                <h3 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                  “{item.question}”
                </h3>
              </div>

              <div className="pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onTeach(item.question)}
                  className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer"
                >
                  <BookOpen className="h-4 w-4" strokeWidth={2} />
                  <span>উত্তর শেখান</span>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmDismissQuestion(item.question)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#E4572E] hover:bg-[#E4572E]/10 transition-colors cursor-pointer"
                >
                  {isBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                  )}
                  <span>বাদ দিন</span>
                </button>
              </div>
            </article>
          );
        })}
      </div>

      {/* Dismiss Confirmation Modal */}
      <AnimatePresence>
        {confirmDismissQuestion && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !dismissingQuestion && setConfirmDismissQuestion(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/78 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[22px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                প্রশ্নটি বাদ দেবেন?
              </h3>
              <p className="text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                “<span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">{confirmDismissQuestion}</span>”
                প্রশ্নটি সব কল থেকে সরিয়ে দেওয়া হবে এবং AI-কে শেখানো হবে না।
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={Boolean(dismissingQuestion)}
                  onClick={() => setConfirmDismissQuestion(null)}
                  className="xona-btn-secondary px-4 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={Boolean(dismissingQuestion)}
                  onClick={() => {
                    const target = confirmDismissQuestion;
                    void onDismiss(target).then(() => setConfirmDismissQuestion(null));
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-sm font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-55"
                >
                  {dismissingQuestion && (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  )}
                  <span>হ্যাঁ, বাদ দিন</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
