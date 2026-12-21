import React from 'react';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Loader2,
  Mail,
  Package,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
  AlertCircle,
} from 'lucide-react';
import { computeTotalPlanMinutes, formatBnBdt, formatBnNumber } from '../../lib/billingUtils';
import { normalizeBdPhone } from '../../lib/sipUtils';
import type { BillingPlanRecord, DemoPackageOrderRecord } from '../../types/xona';

interface DemoSalesOrderCardProps {
  plans: BillingPlanRecord[];
  selectedPlan: BillingPlanRecord | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  awaitingConfirmationHint?: boolean;
  submitting: boolean;
  errorMessage: string | null;
  createdOrder: DemoPackageOrderRecord | null;
  paymentVerifiedPaid: boolean;
  onSelectPlan: (plan: BillingPlanRecord) => void;
  onChangeName: (value: string) => void;
  onChangePhone: (value: string) => void;
  onChangeEmail: (value: string) => void;
  onConfirmOrder: () => void;
  onOpenPayment: () => void;
  onMinimize: () => void;
}

export const DemoSalesOrderCard: React.FC<DemoSalesOrderCardProps> = ({
  plans,
  selectedPlan,
  customerName,
  customerPhone,
  customerEmail,
  awaitingConfirmationHint = false,
  submitting,
  errorMessage,
  createdOrder,
  paymentVerifiedPaid,
  onSelectPlan,
  onChangeName,
  onChangePhone,
  onChangeEmail,
  onConfirmOrder,
  onOpenPayment,
  onMinimize,
}) => {
  const activePlan = selectedPlan ?? plans[0] ?? null;
  const phoneCheck = normalizeBdPhone(customerPhone);
  const phoneTouched = customerPhone.trim().length > 0;
  const isPhoneValid = phoneCheck.valid && /^01[3-9]\d{8}$/.test(phoneCheck.normalized);
  const isNameValid = customerName.trim().length >= 2;
  const cleanEmail = customerEmail.trim();
  const isEmailValid = !cleanEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
  const canSubmit = Boolean(activePlan && isNameValid && isPhoneValid && isEmailValid && !submitting);

  const activeTotalMinutes = activePlan
    ? computeTotalPlanMinutes(activePlan.minutes, activePlan.bonusMinutes)
    : 0;

  return (
    <motion.div
      initial={{ opacity: 0, y: 18, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 14, scale: 0.98 }}
      transition={{ duration: 0.24, ease: 'easeOut' }}
      className="w-full max-w-md mb-3 rounded-2xl border border-[#E9A426]/40 bg-[#07211D]/92 backdrop-blur-md shadow-xl shadow-black/35 overflow-hidden text-left"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-gradient-to-r from-[#0E6B5C]/45 via-[#0B2B26]/85 to-[#E9A426]/18 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#E9A426]/20 border border-[#E9A426]/40 flex items-center justify-center text-[#F6CB73] shrink-0">
            <Package className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-[#F7F3EA] leading-tight truncate">
              {createdOrder
                ? paymentVerifiedPaid
                  ? 'প্যাকেজ অর্ডার পরিশোধিত'
                  : 'অর্ডার তৈরি হয়েছে (অপেক্ষমাণ)'
                : 'এখনই প্যাকেজ অর্ডার করুন'}
            </div>
            <div className="text-[10px] text-[#B7DDD4] truncate">
              কলের ভেতর থেকেই প্যাকেজ বেছে নিশ্চিত করুন
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onMinimize}
          aria-label="কার্ড ছোট করুন"
          className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 flex items-center justify-center text-[#D4ECE6] transition-colors shrink-0 cursor-pointer"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      </div>

      {/* Created Order State (Idempotent — prevents duplicate order creation) */}
      {createdOrder ? (
        <div className="p-3.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2 rounded-xl bg-white/6 border border-white/10 px-3 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[13px] font-extrabold text-[#F7F3EA]">
                  {createdOrder.planSnapshot.name}
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#0E6B5C]/45 text-[#9EEAD8] border border-[#0E6B5C]/50">
                  {formatBnNumber(createdOrder.planSnapshot.totalMinutes)} মিনিট
                </span>
              </div>
              <div className="text-[11px] text-[#C8E4DD] mt-1 truncate">
                {createdOrder.customerName} · {createdOrder.customerPhone}
              </div>
              <div className="text-[10px] font-mono text-[#9EC7BE] mt-0.5">
                অর্ডার আইডি: {createdOrder.orderId}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[15px] font-extrabold text-[#F6CB73]">
                {formatBnBdt(createdOrder.amountBdt)}
              </div>
              <span
                className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                  paymentVerifiedPaid
                    ? 'bg-[#2FBF71]/20 text-[#86F2B4] border-[#2FBF71]/45'
                    : 'bg-[#E9A426]/18 text-[#F6CB73] border-[#E9A426]/45'
                }`}
              >
                {paymentVerifiedPaid ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" />
                    পরিশোধিত
                  </>
                ) : (
                  'অপেক্ষমাণ'
                )}
              </span>
            </div>
          </div>

          {paymentVerifiedPaid ? (
            <div className="flex items-center gap-2 rounded-xl bg-[#2FBF71]/16 border border-[#2FBF71]/40 px-3 py-2 text-[11px] text-[#A8F7C8]">
              <ShieldCheck className="w-4 h-4 shrink-0 text-[#5CE396]" />
              <span>পেমেন্ট সফলভাবে যাচাই হয়েছে! আপনার অ্যাকাউন্ট চালুর জন্য আমাদের টিম প্রস্তুত।</span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenPayment}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#E9A426] hover:bg-[#F1B23B] text-[#0B2B26] font-extrabold text-[12.5px] shadow-md shadow-[#E9A426]/20 transition-all cursor-pointer"
              >
                <CreditCard className="w-4 h-4" />
                এখনই পেমেন্ট করুন ({formatBnBdt(createdOrder.amountBdt)})
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Editable Package & Customer Details Form */
        <div className="p-3.5 space-y-2.5">
          {/* Live Package Switcher */}
          {plans.length > 0 ? (
            <div className="grid grid-cols-3 gap-1.5">
              {plans.map((plan) => {
                const isSelected = activePlan?.id === plan.id;
                const mins = computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes);
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => onSelectPlan(plan)}
                    className={`rounded-xl px-2 py-2 text-left border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#0E6B5C]/45 border-[#E9A426] shadow-sm shadow-[#E9A426]/20'
                        : 'bg-white/5 border-white/12 hover:bg-white/10'
                    }`}
                  >
                    <div className="text-[11px] font-extrabold text-[#F7F3EA] truncate">
                      {plan.name}
                    </div>
                    <div className="text-[10px] text-[#B7DDD4] truncate">
                      {formatBnNumber(mins)} মিনিট
                    </div>
                    <div className="text-[11.5px] font-extrabold text-[#F6CB73] mt-0.5">
                      {formatBnBdt(plan.priceBdt)}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-[#F6CB73] bg-[#E9A426]/12 border border-[#E9A426]/30 rounded-xl px-3 py-2">
              এই মুহূর্তে সক্রিয় কোনো প্যাকেজ লোড হয়নি।
            </div>
          )}

          {/* Selected Package Summary Strip */}
          {activePlan && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-white/6 border border-white/10 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[12px] font-extrabold text-[#F7F3EA] truncate">
                  {activePlan.name} · {formatBnNumber(activeTotalMinutes)} মিনিট
                </div>
                {activePlan.bonusMinutes > 0 && (
                  <div className="text-[10px] text-[#8CE7D1]">
                    ({formatBnNumber(activePlan.minutes)} + {formatBnNumber(activePlan.bonusMinutes)} বোনাস মিনিট)
                  </div>
                )}
              </div>
              <div className="text-[15px] font-extrabold text-[#F6CB73] shrink-0">
                {formatBnBdt(activePlan.priceBdt)}
              </div>
            </div>
          )}

          {/* Editable Customer Fields (Auto-filled from call + manual override) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] font-semibold text-[#B7DDD4] mb-1 flex items-center gap-1">
                <User className="w-3 h-3 text-[#E9A426]" />
                আপনার নাম *
              </span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => onChangeName(e.target.value)}
                placeholder="যেমন: তানভীর আহমেদ"
                maxLength={120}
                className="w-full rounded-xl bg-black/35 border border-white/15 focus:border-[#E9A426] focus:outline-none px-2.5 py-1.5 text-[12px] text-[#F7F3EA] placeholder:text-white/35"
              />
            </label>

            <label className="block">
              <span className="text-[10px] font-semibold text-[#B7DDD4] mb-1 flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-[#E9A426]" />
                  মোবাইল নাম্বার *
                </span>
                {phoneTouched && (
                  <span
                    className={`text-[9.5px] font-bold ${
                      isPhoneValid ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
                    }`}
                  >
                    {isPhoneValid ? 'সঠিক ✓' : '১১ সংখ্যা (01...)'}
                  </span>
                )}
              </span>
              <input
                type="tel"
                inputMode="numeric"
                value={customerPhone}
                onChange={(e) => onChangePhone(e.target.value)}
                placeholder="017XXXXXXXX"
                maxLength={18}
                className={`w-full rounded-xl bg-black/35 border focus:outline-none px-2.5 py-1.5 text-[12px] text-[#F7F3EA] placeholder:text-white/35 ${
                  phoneTouched && !isPhoneValid
                    ? 'border-[#E4572E]/70 focus:border-[#E4572E]'
                    : 'border-white/15 focus:border-[#E9A426]'
                }`}
              />
            </label>
          </div>

          <label className="block">
            <span className="text-[10px] font-semibold text-[#B7DDD4] mb-1 flex items-center gap-1">
              <Mail className="w-3 h-3 text-[#8CE7D1]" />
              ইমেইল (ঐচ্ছিক)
            </span>
            <input
              type="email"
              value={customerEmail}
              onChange={(e) => onChangeEmail(e.target.value)}
              placeholder="যেমন: name@yourshop.com.bd"
              maxLength={254}
              className={`w-full rounded-xl bg-black/35 border focus:outline-none px-2.5 py-1.5 text-[12px] text-[#F7F3EA] placeholder:text-white/35 placeholder:italic ${
                cleanEmail && !isEmailValid
                  ? 'border-[#E4572E]/70 focus:border-[#E4572E]'
                  : 'border-white/15 focus:border-[#E9A426]'
              }`}
            />
          </label>

          {/* AI Readback / Explicit Visitor Confirmation Banner */}
          {activePlan && (awaitingConfirmationHint || (isNameValid && isPhoneValid)) && (
            <div className="flex items-start gap-2 rounded-xl bg-[#0E6B5C]/28 border border-[#0E6B5C]/55 px-2.5 py-2 text-[10.5px] text-[#D7F5ED]">
              <Sparkles className="w-3.5 h-3.5 text-[#F6CB73] shrink-0 mt-0.5" />
              <span>
                নিশ্চিত করুন: <strong>{activePlan.name}</strong> ({formatBnBdt(activePlan.priceBdt)})
                {isPhoneValid ? ` · নাম্বার ${phoneCheck.normalized}` : ''}। সব ঠিক থাকলে নিচে ট্যাপ করুন।
              </span>
            </div>
          )}

          {errorMessage && (
            <div className="flex items-start gap-1.5 rounded-xl bg-[#E4572E]/18 border border-[#E4572E]/45 px-2.5 py-1.5 text-[11px] text-[#FFD3C6]">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onConfirmOrder}
            disabled={!canSubmit}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#E9A426] hover:bg-[#F2B33B] disabled:opacity-45 disabled:cursor-not-allowed text-[#0B2B26] font-extrabold text-[13px] shadow-md shadow-[#E9A426]/20 transition-all cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                অর্ডার তৈরি হচ্ছে...
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                অর্ডার করুন {activePlan ? `· ${formatBnBdt(activePlan.priceBdt)}` : ''}
              </>
            )}
          </button>
        </div>
      )}
    </motion.div>
  );
};
