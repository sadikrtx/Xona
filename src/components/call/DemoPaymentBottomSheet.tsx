import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  PhoneCall,
  RefreshCw,
  Send,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { formatBnBdt, formatBnNumber, isSafeHttpsUrl } from '../../lib/billingUtils';
import type { DemoPaymentWalletOption } from '../../lib/demoSalesUtils';
import type { DemoPackageOrderRecord } from '../../types/xona';

interface DemoPaymentBottomSheetProps {
  order: DemoPackageOrderRecord;
  loadingSession: boolean;
  sessionError: string | null;
  wallets: DemoPaymentWalletOption[];
  paymentUrl: string;
  verifiedPaid: boolean;
  checkingStatus: boolean;
  trxValue: string;
  savingTrx: boolean;
  trxSaved: boolean;
  trxError: string | null;
  onChangeTrx: (value: string) => void;
  onSubmitTrx: () => void;
  onRetrySession: () => void;
  onManualCheckStatus: () => void;
  onClose: () => void;
}

export const DemoPaymentBottomSheet: React.FC<DemoPaymentBottomSheetProps> = ({
  order,
  loadingSession,
  sessionError,
  wallets,
  paymentUrl,
  verifiedPaid,
  checkingStatus,
  trxValue,
  savingTrx,
  trxSaved,
  trxError,
  onChangeTrx,
  onSubmitTrx,
  onRetrySession,
  onManualCheckStatus,
  onClose,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  const hasSafeExternalUrl = isSafeHttpsUrl(paymentUrl);

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/50 backdrop-blur-[2px]">
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        className="w-full max-w-md max-h-[86%] flex flex-col rounded-t-3xl border-t border-x border-[#E9A426]/40 bg-[#082420] text-[#F7F3EA] shadow-2xl shadow-black/60 overflow-hidden"
      >
        {/* Top Live Call Running Indicator + Close */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#0B2E29] border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#2FBF71] opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#2FBF71]" />
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[#9EEAD8] truncate">
              <PhoneCall className="w-3.5 h-3.5 shrink-0" />
              কল চালু আছে · নিরাপদ অনলাইন পেমেন্ট
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="পেমেন্ট শিট বন্ধ করুন"
            className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/16 border border-white/10 flex items-center justify-center text-[#D4ECE6] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* Amount & Order Header */}
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-gradient-to-br from-[#0E6B5C]/35 to-[#0B2B26]/80 border border-white/12 px-3.5 py-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#A8D6CB]">
                {order.planSnapshot.name} · {formatBnNumber(order.planSnapshot.totalMinutes)} মিনিট
              </div>
              <div className="text-[11px] font-mono text-[#90C2B7] mt-0.5 truncate">
                অর্ডার: {order.orderId}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[10px] text-[#B7DDD4]">প্রদেয় টাকা</div>
              <div className="text-[20px] font-extrabold text-[#F6CB73] leading-tight">
                {formatBnBdt(order.amountBdt)}
              </div>
            </div>
          </div>

          {/* Verified Paid State */}
          {verifiedPaid ? (
            <div className="rounded-2xl bg-[#2FBF71]/18 border border-[#2FBF71]/45 p-4 text-center space-y-2">
              <div className="w-11 h-11 mx-auto rounded-full bg-[#2FBF71]/25 border border-[#2FBF71]/50 flex items-center justify-center text-[#7CF0AE]">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="text-[15px] font-extrabold text-[#F7F3EA]">
                পেমেন্ট সম্পন্ন ও যাচাইকৃত!
              </div>
              <p className="text-[12px] text-[#C8F5DB] leading-relaxed">
                আপনার <strong>{order.planSnapshot.name}</strong> ({formatBnBdt(order.amountBdt)}) পেমেন্ট সফলভাবে যাচাই হয়েছে।
                অর্ডার আইডি: <span className="font-mono font-bold">{order.orderId}</span>।
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#2FBF71] hover:bg-[#38CF7E] text-[#07211D] font-extrabold text-[13px] transition-colors cursor-pointer"
              >
                কলে ফিরে যান
              </button>
            </div>
          ) : loadingSession ? (
            <div className="rounded-2xl bg-white/5 border border-white/10 py-7 px-4 text-center space-y-2.5">
              <Loader2 className="w-6 h-6 animate-spin text-[#E9A426] mx-auto" />
              <div className="text-[13px] font-bold text-[#F7F3EA]">
                অনলাইন পেমেন্ট সেশন তৈরি হচ্ছে...
              </div>
              <div className="text-[11px] text-[#A8D6CB]">
                আপনার কল চালু আছে, কয়েক সেকেন্ড অপেক্ষা করুন।
              </div>
            </div>
          ) : (
            <>
              {/* Error Banner (if session creation failed or unavailable) */}
              {sessionError && (
                <div className="rounded-2xl bg-[#E9A426]/14 border border-[#E9A426]/40 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-[11.5px] text-[#FCE0A6] leading-relaxed">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#E9A426]" />
                    <span>{sessionError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={onRetrySession}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#F6CB73] hover:text-white underline cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    আবার চেষ্টা করুন
                  </button>
                </div>
              )}

              {/* Wallet Numbers with Copy Buttons */}
              {wallets.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-[#B7DDD4]">
                    <span className="inline-flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5 text-[#E9A426]" />
                      বিকাশ / নগদ / রকেট পেমেন্ট নাম্বার
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('amount', String(order.amountBdt))}
                      className="inline-flex items-center gap-1 text-[10.5px] text-[#F6CB73] hover:text-white cursor-pointer"
                    >
                      {copiedKey === 'amount' ? (
                        <>
                          <Check className="w-3 h-3 text-[#6EE7B7]" />
                          কপি হয়েছে
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          টাকা কপি
                        </>
                      )}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {wallets.map((w, idx) => {
                      const key = `wallet_${idx}_${w.number}`;
                      const isCopied = copiedKey === key;
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-2 rounded-xl bg-black/35 border border-white/12 px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-extrabold text-[#F6CB73]">
                                {w.method}
                              </span>
                              {w.accountType && (
                                <span className="text-[10px] text-[#9EC7BE]">
                                  ({w.accountType})
                                </span>
                              )}
                            </div>
                            <div className="text-[14px] font-mono font-extrabold text-[#F7F3EA] tracking-wide mt-0.5">
                              {w.number}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopy(key, w.number)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B5C]/45 hover:bg-[#0E6B5C]/70 border border-[#0E6B5C]/60 text-[11px] font-bold text-[#E6F8F3] transition-colors shrink-0 cursor-pointer"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#6EE7B7]" />
                                কপি হয়েছে
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                কপি করুন
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Optional Safe Online Payment Page Link */}
              {hasSafeExternalUrl && (
                <a
                  href={paymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#0E6B5C] hover:bg-[#138572] text-white font-bold text-[12.5px] transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  অনলাইন পেমেন্ট পাতায় যান
                </a>
              )}

              {/* TrxID Input (Strictly note-only; never marks order paid locally) */}
              <div className="rounded-2xl bg-white/5 border border-white/10 p-3 space-y-2">
                <div className="text-[11.5px] font-bold text-[#F7F3EA]">
                  টাকা পাঠানোর পর TrxID দিন
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={trxValue}
                    onChange={(e) => onChangeTrx(e.target.value)}
                    placeholder="যেমন: BKA8X29PLQ"
                    maxLength={160}
                    className="flex-1 min-w-0 rounded-xl bg-black/40 border border-white/15 focus:border-[#E9A426] focus:outline-none px-3 py-2 text-[12.5px] font-mono text-[#F7F3EA] placeholder:text-white/35"
                  />
                  <button
                    type="button"
                    onClick={onSubmitTrx}
                    disabled={savingTrx || trxValue.trim().length < 4}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E9A426] hover:bg-[#F1B23B] disabled:opacity-45 disabled:cursor-not-allowed text-[#0B2B26] font-extrabold text-[12px] transition-colors shrink-0 cursor-pointer"
                  >
                    {savingTrx ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    জমা দিন
                  </button>
                </div>

                {trxError && (
                  <div className="text-[11px] text-[#FFB59F] flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{trxError}</span>
                  </div>
                )}

                {trxSaved && (
                  <div className="text-[11px] text-[#9EEAD8] flex items-start gap-1.5 bg-[#0E6B5C]/25 border border-[#0E6B5C]/45 rounded-lg px-2.5 py-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#6EE7B7]" />
                    <span>
                      TrxID সংরক্ষিত হয়েছে। সার্ভার থেকে পেমেন্ট যাচাই সম্পন্ন হলেই অর্ডারটি পরিশোধিত হবে।
                    </span>
                  </div>
                )}
              </div>

              {/* Live 5s Auto-Verification Status Strip */}
              <div className="flex items-center justify-between gap-2 rounded-xl bg-black/25 border border-white/10 px-3 py-2 text-[11px] text-[#B7DDD4]">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Loader2
                    className={`w-3.5 h-3.5 text-[#E9A426] shrink-0 ${
                      checkingStatus ? 'animate-spin' : ''
                    }`}
                  />
                  <span className="truncate">প্রতি ৫ সেকেন্ডে স্বয়ংক্রিয় যাচাই চলছে...</span>
                </span>
                <button
                  type="button"
                  onClick={onManualCheckStatus}
                  disabled={checkingStatus}
                  className="text-[11px] font-bold text-[#F6CB73] hover:text-white shrink-0 cursor-pointer disabled:opacity-50"
                >
                  যাচাই করুন
                </button>
              </div>

              {/* Close & Keep Order Pending */}
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-[12px] font-semibold text-[#D4ECE6] transition-colors cursor-pointer"
              >
                পরে পেমেন্ট করব (অর্ডার অপেক্ষমাণ থাকবে)
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
};
