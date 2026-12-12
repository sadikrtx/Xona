import { AnimatePresence, motion } from 'motion/react';
import { Bot, MessageCircle, X } from 'lucide-react';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import type { KnowledgeItemRecord, TenantRecord } from '../../types/xona';

interface AnswerPreviewContentProps {
  tenant: TenantRecord | null;
  selectedFaq: KnowledgeItemRecord | null;
}

function AnswerPreviewPhoneFrame({ tenant, selectedFaq }: AnswerPreviewContentProps) {
  const { siteName } = useSiteSettings();
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;
  const greeting =
    tenant?.aiSettings?.greeting?.trim() ||
    'আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী, কীভাবে সাহায্য করতে পারি?';

  return (
    <div className="rounded-[34px] border-[3px] border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 bg-[#06231E] text-[#FAF6F0] p-3 shadow-[0_24px_60px_-20px_rgba(6,35,30,0.75)]">
      {/* Phone inner bezel */}
      <div className="rounded-[26px] bg-gradient-to-b from-[#0A2E27] via-[#06231E] to-[#06231E] overflow-hidden border border-[#FAF6F0]/10">
        {/* Top notch & clear preview banner */}
        <div className="pt-3 pb-3 px-4 border-b border-[#FAF6F0]/10 text-center">
          <div
            aria-hidden="true"
            className="mx-auto mb-2.5 h-1.5 w-14 rounded-full bg-[#FAF6F0]/20"
          />
          <p className="text-[11px] font-semibold text-[#E9A426] tracking-wide">
            প্রিভিউ — আসল কল পরের ধাপে
          </p>
          <div className="mt-2 flex items-center justify-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E9A426]/20 text-[#E9A426]">
              <Bot className="h-3.5 w-3.5" strokeWidth={1.9} />
            </span>
            <span className="text-xs font-semibold text-[#FAF6F0] truncate max-w-[180px]">
              {botName}
            </span>
          </div>
        </div>

        {/* Chat transcript mock */}
        <div className="p-4 space-y-3.5 min-h-[300px] max-h-[380px] overflow-y-auto">
          {/* AI Greeting Bubble from Prompt 2 aiSettings */}
          <div className="flex items-start gap-2">
            <div className="max-w-[88%] rounded-2xl rounded-tl-sm bg-[#0E6B5C]/45 border border-[#FAF6F0]/12 px-3.5 py-2.5 text-xs leading-relaxed text-[#FAF6F0]">
              {greeting}
            </div>
          </div>

          {selectedFaq ? (
            <motion.div
              key={selectedFaq.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="space-y-3.5"
            >
              {/* Customer Question Bubble */}
              <div className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-[#E9A426] text-[#06231E] px-3.5 py-2.5 text-xs font-semibold leading-relaxed shadow-sm">
                  {selectedFaq.title}
                </div>
              </div>

              {/* Saved AI Answer Bubble */}
              <div className="flex items-start gap-2">
                <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-[#0E6B5C]/45 border border-[#E9A426]/35 px-3.5 py-2.5 text-xs leading-relaxed text-[#FAF6F0] whitespace-pre-line">
                  {selectedFaq.body}
                </div>
              </div>
            </motion.div>
          ) : (
            <div className="pt-8 text-center px-3">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#FAF6F0]/[0.07] text-[#B9CFC9]">
                <MessageCircle className="h-4 w-4" strokeWidth={1.8} />
              </div>
              <p className="mt-3 text-xs text-[#B9CFC9] leading-relaxed">
                যেকোনো সক্রিয় প্রশ্ন-উত্তর কার্ডে ট্যাপ করলে এখানে কাস্টমারের প্রশ্ন ও আপনার সেভ করা উত্তর দেখা যাবে।
              </p>
            </div>
          )}
        </div>

        {/* Bottom disclaimer bar */}
        <div className="px-4 py-2.5 border-t border-[#FAF6F0]/10 bg-[#0A2E27]/60 text-center">
          <p className="text-[10px] text-[#B9CFC9]/75">
            শুধু সেভ করা তথ্যের প্রিভিউ — লাইভ ভয়েস কল পরের ধাপে
          </p>
        </div>
      </div>
    </div>
  );
}

export function AnswerPreviewDesktop({ tenant, selectedFaq }: AnswerPreviewContentProps) {
  return (
    <aside className="hidden xl:block sticky top-24">
      <AnswerPreviewPhoneFrame tenant={tenant} selectedFaq={selectedFaq} />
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
  selectedFaq,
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
            className="w-full sm:max-w-sm rounded-t-[28px] sm:rounded-[28px] bg-[#FAF6F0] dark:bg-[#0A2E27] p-4 pb-6 border-t sm:border border-[#FAF6F0]/15"
          >
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                উত্তর প্রিভিউ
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
            <AnswerPreviewPhoneFrame tenant={tenant} selectedFaq={selectedFaq} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
