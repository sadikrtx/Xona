import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  Eye,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Radio,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  formatBanglaDateTimeWithSeparator,
  type UnansweredQuestionGroup,
} from '../../lib/callHistoryUtils';
import { toBanglaNumber } from '../../types/xona';

interface UnansweredTeachBoardProps {
  groups: UnansweredQuestionGroup[];
  totalCallsCount: number;
  dismissingQuestion: string | null;
  onTeach: (question: string) => void;
  onDismiss: (question: string) => Promise<void>;
  onBulkDismiss?: (questions: string[]) => Promise<void>;
  onBulkApprove?: (questions: string[], sharedAnswer: string) => Promise<void>;
  onInspectCall?: (callId: string) => void;
  onOpenKnowledge?: () => void;
  onStartTestCall?: () => void;
}

type SortBy = 'frequency' | 'latest';

export function UnansweredTeachBoard({
  groups,
  totalCallsCount,
  dismissingQuestion,
  onTeach,
  onDismiss,
  onBulkDismiss,
  onBulkApprove,
  onInspectCall,
  onOpenKnowledge,
  onStartTestCall,
}: UnansweredTeachBoardProps) {
  const [confirmDismissQuestion, setConfirmDismissQuestion] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('frequency');
  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkApproveOpen, setBulkApproveOpen] = useState(false);
  const [bulkAnswerText, setBulkAnswerText] = useState('');

  const totalOccurrences = useMemo(
    () => groups.reduce((acc, g) => acc + g.count, 0),
    [groups],
  );

  const visibleGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? groups.filter((g) => g.question.toLowerCase().includes(q))
      : [...groups];

    return filtered.sort((a, b) => {
      if (sortBy === 'latest') {
        if (b.latestMs !== a.latestMs) return b.latestMs - a.latestMs;
        return b.count - a.count;
      }
      if (b.count !== a.count) return b.count - a.count;
      return b.latestMs - a.latestMs;
    });
  }, [groups, searchQuery, sortBy]);

  if (groups.length === 0) {
    /* Distinct Teach Answers Empty Experience (Never duplicates History empty card) */
    const noCallsYet = totalCallsCount === 0;
    return (
      <section className="xona-glass px-6 py-12 sm:px-10 sm:py-16 text-center flex flex-col items-center justify-center">
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-[#2FBF71]/40 bg-gradient-to-br from-[#0E6B5C]/18 via-[#2FBF71]/16 to-[#E9A426]/18 text-[#0E6B5C] dark:text-[#6EE7A8]">
          {noCallsYet ? (
            <Sparkles className="h-8 w-8 text-[#E9A426]" strokeWidth={1.9} />
          ) : (
            <Check className="h-9 w-9 text-[#2FBF71]" strokeWidth={2.5} />
          )}
        </div>

        <h2 className="mt-6 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          {noCallsYet ? 'শেখানোর মতো অজানা প্রশ্ন এখনো আসেনি' : 'সব প্রশ্নের উত্তর AI জানে'}
        </h2>
        <p className="mt-2.5 max-w-lg text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] leading-relaxed xona-digits">
          {noCallsYet
            ? 'কাস্টমারের কোনো প্রশ্নের উত্তর AI না জানলে সেটি স্বয়ংক্রিয়ভাবে এখানে জমা হবে। এক ক্লিকে উত্তর সেভ করলেই সেটি সক্রিয় FAQ হয়ে যাবে এবং সব কল থেকে সরে যাবে।'
            : `এখন পর্যন্ত বিশ্লেষিত ${toBanglaNumber(totalCallsCount)}টি কলে কোনো অজানা প্রশ্ন বাকি নেই। নতুন কোনো অজানা প্রশ্ন এলেই এখানে তালিকাভুক্ত হবে।`}
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          {onOpenKnowledge && (
            <button
              type="button"
              onClick={onOpenKnowledge}
              className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
            >
              <BookOpen className="h-4 w-4" strokeWidth={2} />
              <span>জ্ঞানভাণ্ডার দেখুন</span>
              <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
          {noCallsYet && onStartTestCall && (
            <button
              type="button"
              onClick={onStartTestCall}
              className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
            >
              <Radio className="h-4 w-4" strokeWidth={2} />
              <span>টেস্ট কল করে যাচাই করুন</span>
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Editorial Teach Studio Summary Strip (Distinct from History KPI ribbon) */}
      <div className="xona-glass p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <MessageSquarePlus className="h-4 w-4" strokeWidth={1.9} />
              <span>কল থেকে সংগৃহীত অজানা প্রশ্ন</span>
            </p>
            <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {toBanglaNumber(groups.length)}টি প্রশ্নের উত্তর বাকি · মোট{' '}
              {toBanglaNumber(totalOccurrences)} বার জিজ্ঞাসিত
            </h2>
            <p className="mt-0.5 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              উত্তর শেখালে সেটি সক্রিয় FAQ হিসেবে যুক্ত হবে এবং সংশ্লিষ্ট সব কল থেকে প্রশ্নটি স্বয়ংক্রিয়ভাবে মুছে যাবে।
            </p>
          </div>

          {onOpenKnowledge && (
            <button
              type="button"
              onClick={onOpenKnowledge}
              className="xona-btn-secondary px-4 py-2 text-xs shrink-0 self-start sm:self-center cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" strokeWidth={2} />
              <span>জ্ঞানভাণ্ডার</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          )}
        </div>

        {/* Search + Sort Toolbar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
              strokeWidth={1.8}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="অজানা প্রশ্ন খুঁজুন..."
              className="xona-input pl-10 py-2 text-xs sm:text-sm"
            />
          </div>

          <div
            role="group"
            aria-label="সাজানোর ধরন"
            className="inline-flex items-center rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-1 shrink-0"
          >
            <button
              type="button"
              onClick={() => setSortBy('frequency')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                sortBy === 'frequency'
                  ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                  : 'text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              বেশি জিজ্ঞাসিত
            </button>
            <button
              type="button"
              onClick={() => setSortBy('latest')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                sortBy === 'latest'
                  ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                  : 'text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              সাম্প্রতিকতম
            </button>
          </div>
        </div>

        {/* Bulk Selection & Actions Bar */}
        {(onBulkDismiss || onBulkApprove) && visibleGroups.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#274640] dark:text-[#D3E3DE] cursor-pointer">
              <input
                type="checkbox"
                checked={
                  visibleGroups.length > 0 &&
                  visibleGroups.every((g) => selectedSet.has(g.question))
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    setSelectedSet(new Set(visibleGroups.map((g) => g.question)));
                  } else {
                    setSelectedSet(new Set());
                  }
                }}
                className="h-4 w-4 accent-[#0E6B5C] rounded"
              />
              <span className="xona-digits">
                সব নির্বাচন করুন ({toBanglaNumber(selectedSet.size)} নির্বাচিত)
              </span>
            </label>

            {selectedSet.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {onBulkApprove && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => {
                      setBulkAnswerText('');
                      setBulkApproveOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C] text-[#FAF6F0] px-3.5 py-1.5 text-xs font-semibold hover:brightness-110 cursor-pointer disabled:opacity-55"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>একসাথে অনুমোদন ({toBanglaNumber(selectedSet.size)})</span>
                  </button>
                )}
                {onBulkDismiss && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={async () => {
                      setBulkBusy(true);
                      try {
                        await onBulkDismiss(Array.from(selectedSet));
                        setSelectedSet(new Set());
                      } finally {
                        setBulkBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/45 bg-[#E4572E]/10 px-3.5 py-1.5 text-xs font-semibold text-[#B53714] dark:text-[#FCA58B] hover:bg-[#E4572E]/20 cursor-pointer disabled:opacity-55"
                  >
                    {bulkBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>একসাথে বাদ দিন</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Distinct Editorial Teach Cards (Clean hairline borders, no thick left bar) */}
      {visibleGroups.length === 0 ? (
        <div className="xona-glass px-6 py-10 text-center space-y-2">
          <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
            খোঁজার সাথে কোনো প্রশ্ন মেলেনি
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
          >
            অনুসন্ধান পরিষ্কার করুন
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleGroups.map((item) => {
            const isBusy = dismissingQuestion === item.question;
            const firstCallId = item.callIds[0];
            const isChecked = selectedSet.has(item.question);

            return (
              <article
                key={item.question}
                className={`xona-glass xona-card-lift p-5 sm:p-6 flex flex-col justify-between gap-5 ${
                  isChecked ? 'border-[#0E6B5C] ring-1 ring-[#0E6B5C]/40' : 'border-[#E9A426]/28'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-2 font-bold text-[#8F5F09] dark:text-[#E9A426] xona-digits cursor-pointer">
                      {(onBulkDismiss || onBulkApprove) && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            setSelectedSet((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(item.question);
                              else next.delete(item.question);
                              return next;
                            });
                          }}
                          className="h-4 w-4 accent-[#0E6B5C] rounded"
                        />
                      )}
                      <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>{toBanglaNumber(item.count)}টি কলে জিজ্ঞাসিত</span>
                    </label>
                    <span className="inline-flex items-center gap-1 text-[#4C7169] dark:text-[#B9CFC9] xona-digits shrink-0">
                      <Calendar className="h-3.5 w-3.5 opacity-75" strokeWidth={1.8} />
                      <span>{formatBanglaDateTimeWithSeparator(item.latestDate)}</span>
                    </span>
                  </div>

                  <h3 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                    “{item.question}”
                  </h3>

                  {firstCallId && onInspectCall && (
                    <button
                      type="button"
                      onClick={() => onInspectCall(firstCallId)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#7CEAD0] hover:underline cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>সংশ্লিষ্ট কল দেখুন</span>
                    </button>
                  )}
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
      )}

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
      {/* Bulk Approve to FAQ Modal */}
      <AnimatePresence>
        {bulkApproveOpen && onBulkApprove && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !bulkBusy && setBulkApproveOpen(false)}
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
                একসাথে {toBanglaNumber(selectedSet.size)}টি প্রশ্ন অনুমোদন করুন
              </h3>
              <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                নির্বাচিত প্রশ্নগুলোর জন্য একটি সাধারণ উত্তর লিখুন (পরে জ্ঞানভাণ্ডার থেকে আলাদা করে সম্পাদনা করা যাবে):
              </p>
              <textarea
                rows={3}
                value={bulkAnswerText}
                onChange={(e) => setBulkAnswerText(e.target.value)}
                placeholder="যেমন: এই বিষয়ে বিস্তারিত জানতে আমাদের সাপোর্ট টিমের সাথে কথা বলুন অথবা কলব্যাক অনুরোধ করুন।"
                className="xona-input text-sm"
              />
              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setBulkApproveOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={async () => {
                    setBulkBusy(true);
                    try {
                      await onBulkApprove(Array.from(selectedSet), bulkAnswerText);
                      setSelectedSet(new Set());
                      setBulkApproveOpen(false);
                    } finally {
                      setBulkBusy(false);
                    }
                  }}
                  className="xona-btn-primary px-5 py-2 text-xs cursor-pointer disabled:opacity-55"
                >
                  {bulkBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>FAQ হিসেবে সংরক্ষণ করুন</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
