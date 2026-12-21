import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, Clock, Sparkles, Zap } from 'lucide-react';
import {
  computePlanPerMinuteRate,
  computeTotalPlanMinutes,
  formatBnBdt,
  formatBnNumber,
  formatBnPerMinuteRate,
  formatBnValidityLabel,
  getPlanBadgeLabel,
  isPlanPopular,
  normalizePlanType,
} from '../../lib/billingUtils';
import type { BillingPlanRecord } from '../../types/xona';

export interface PlanPricingCardProps {
  plan: Pick<
    BillingPlanRecord,
    | 'planId'
    | 'name'
    | 'minutes'
    | 'bonusMinutes'
    | 'priceBdt'
    | 'validityDays'
    | 'type'
    | 'isPopular'
    | 'badgeText'
    | 'isActive'
  >;
  mode: 'landing' | 'merchant' | 'preview';
  variant?: 'package' | 'topup';
  ctaLabel?: string;
  ctaTo?: string;
  onSelect?: () => void;
  elevated?: boolean;
  showFeatureBullets?: boolean;
  selected?: boolean;
  cardId?: string;
}

export function PlanPricingCard({
  plan,
  mode,
  variant,
  ctaLabel,
  ctaTo = '/signup',
  onSelect,
  elevated,
  showFeatureBullets = false,
  selected = false,
  cardId,
}: PlanPricingCardProps) {
  const resolvedType = variant ?? normalizePlanType(plan.type);
  const totalMinutes = computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes);
  const perMinRate = computePlanPerMinuteRate(plan.minutes, plan.bonusMinutes, plan.priceBdt);
  const popular = isPlanPopular(plan);
  const badgeLabel = getPlanBadgeLabel(plan);
  const isFeatured = elevated ?? (popular && resolvedType === 'package');

  const resolvedCta =
    ctaLabel ??
    (mode === 'landing'
      ? `${plan.name || 'প্যাকেজ'} দিয়ে শুরু করুন`
      : resolvedType === 'topup'
        ? 'টপ-আপ কিনুন'
        : 'প্যাকেজ কিনুন');

  if (resolvedType === 'topup') {
    return (
      <article
        id={cardId}
        className={`relative rounded-[20px] border p-5 flex flex-col justify-between gap-4 transition-all xona-card-lift ${
          selected
            ? 'border-[#E9A426] ring-2 ring-[#E9A426]/65 bg-gradient-to-br from-[#E9A426]/14 via-[#FAF6F0]/95 to-[#0E6B5C]/[0.08] dark:from-[#E9A426]/18 dark:via-[#0A2E27]/95 dark:to-[#0E6B5C]/30 shadow-[0_18px_42px_-16px_rgba(233,164,38,0.6)]'
            : isFeatured
              ? 'border-[#E9A426]/60 bg-gradient-to-br from-[#0E6B5C]/[0.07] via-[#FAF6F0]/90 to-[#E9A426]/[0.09] dark:from-[#0E6B5C]/30 dark:via-[#0A2E27]/90 dark:to-[#E9A426]/12 shadow-[0_14px_34px_-18px_rgba(233,164,38,0.45)]'
              : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/85 dark:bg-[#0A2E27]/75'
        }`}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="inline-flex items-center gap-1 text-[11px] font-bold tracking-wide text-[#0E6B5C] dark:text-[#E9A426]">
                <Zap className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
                <span>{selected ? 'নির্বাচিত টপ-আপ' : 'টপ-আপ প্যাক'}</span>
              </p>
              <h3 className="mt-1 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {plan.name || (mode === 'preview' ? 'নাম দিন' : 'টপ-আপ প্যাক')}
              </h3>
            </div>
            {(selected || badgeLabel) && (
              <span className="inline-flex items-center rounded-full bg-[#E9A426] px-2.5 py-0.5 text-[11px] font-bold text-[#06231E] whitespace-nowrap shrink-0">
                {selected ? 'নির্বাচিত' : badgeLabel}
              </span>
            )}
          </div>

          <div className="flex items-baseline justify-between gap-2 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div className="min-w-0">
              <p className="text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums leading-none">
                {mode === 'preview' && totalMinutes <= 0 ? (
                  <span className="text-base italic font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                    মিনিট দিন
                  </span>
                ) : (
                  <>
                    {formatBnNumber(totalMinutes)}{' '}
                    <span className="text-sm font-semibold text-[#355952] dark:text-[#B9CFC9]">
                      মিনিট
                    </span>
                  </>
                )}
              </p>
              {plan.bonusMinutes > 0 && (
                <p className="mt-1 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#6EE7C8] xona-digits tabular-nums">
                  {formatBnNumber(plan.minutes)} + {formatBnNumber(plan.bonusMinutes)} বোনাস
                </p>
              )}
            </div>

            <div className="text-right shrink-0">
              <p className="text-xl font-extrabold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums leading-none">
                {mode === 'preview' && plan.priceBdt <= 0 ? (
                  <span className="text-sm italic font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                    মূল্য দিন
                  </span>
                ) : (
                  formatBnBdt(plan.priceBdt)
                )}
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[#42665E] dark:text-[#B9CFC9] xona-digits tabular-nums">
                {mode === 'preview' && (plan.priceBdt <= 0 || totalMinutes <= 0)
                  ? '—'
                  : formatBnPerMinuteRate(perMinRate)}
              </p>
            </div>
          </div>

          <p className="flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Clock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.9} />
            <span className="xona-digits">{formatBnValidityLabel(plan.validityDays)}</span>
          </p>
        </div>

        {mode === 'landing' ? (
          <Link
            to={ctaTo}
            className="xona-btn-secondary w-full py-2.5 text-xs sm:text-sm whitespace-nowrap"
          >
            <span>{resolvedCta}</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.2} />
          </Link>
        ) : mode === 'preview' ? (
          <div className="xona-btn-secondary w-full py-2.5 text-xs sm:text-sm opacity-90 pointer-events-none select-none">
            <span>{resolvedCta}</span>
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
          </div>
        ) : (
          <button
            type="button"
            onClick={onSelect}
            className="xona-btn-secondary w-full py-2.5 text-xs sm:text-sm cursor-pointer whitespace-nowrap"
          >
            <span>{resolvedCta}</span>
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        )}
      </article>
    );
  }

  return (
    <article
      id={cardId}
      className={`relative rounded-[24px] p-6 sm:p-7 flex flex-col justify-between transition-all xona-card-lift ${
        selected
          ? 'xona-glass-elevated border-[#E9A426] ring-2 ring-[#E9A426]/65 shadow-[0_18px_46px_-18px_rgba(233,164,38,0.6)]'
          : isFeatured
            ? 'xona-glass-elevated border-[#E9A426]/65 dark:border-[#E9A426]/55 ring-1 ring-[#E9A426]/35'
            : 'xona-glass'
      }`}
    >
      <div>
        {/* Header: Bangla Name + Popular / Selected Badge */}
        <div className="flex items-start justify-between gap-2.5 min-h-[28px]">
          <h3 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
            {plan.name || (mode === 'preview' ? 'নাম দিন' : 'নতুন প্যাকেজ')}
          </h3>
          {selected ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E9A426] px-3 py-1 text-[11px] font-bold text-[#06231E] whitespace-nowrap shrink-0 shadow-sm">
              <Check className="h-3 w-3" strokeWidth={2.5} />
              <span>নির্বাচিত প্যাকেজ</span>
            </span>
          ) : (
            badgeLabel && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E9A426] px-3 py-1 text-[11px] font-bold text-[#06231E] whitespace-nowrap shrink-0 shadow-sm">
                <Sparkles className="h-3 w-3" strokeWidth={2.2} />
                <span>{badgeLabel}</span>
              </span>
            )
          )}
        </div>

        {/* Big Prominent Minutes Block */}
        <div className="mt-5 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 px-4 py-3.5">
          <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
            মোট কথা বলার সময়
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            {mode === 'preview' && totalMinutes <= 0 ? (
              <span className="text-xl italic font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                মিনিট দিন
              </span>
            ) : (
              <>
                <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums leading-none">
                  {formatBnNumber(totalMinutes)}
                </span>
                <span className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  মিনিট
                </span>
              </>
            )}
          </div>
          {plan.bonusMinutes > 0 && (
            <p className="mt-1.5 text-xs font-semibold text-[#1D884F] dark:text-[#6EE7C8] xona-digits tabular-nums">
              {formatBnNumber(plan.minutes)} মূল + {formatBnNumber(plan.bonusMinutes)} বোনাস মিনিট
            </p>
          )}
        </div>

        {/* Price + Per-Minute Rate */}
        <div
          className={`mt-5 pt-5 border-t flex items-baseline justify-between gap-3 ${
            isFeatured
              ? 'border-[#E9A426]/28'
              : 'border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10'
          }`}
        >
          <div className="min-w-0">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">প্যাকেজ মূল্য</p>
            <p className="mt-0.5 text-3xl sm:text-[2rem] font-extrabold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums leading-tight">
              {mode === 'preview' && plan.priceBdt <= 0 ? (
                <span className="text-xl italic font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                  মূল্য দিন
                </span>
              ) : (
                formatBnBdt(plan.priceBdt)
              )}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">কার্যকর রেট</p>
            <p className="mt-0.5 text-xs sm:text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
              {mode === 'preview' && (plan.priceBdt <= 0 || totalMinutes <= 0)
                ? '—'
                : formatBnPerMinuteRate(perMinRate)}
            </p>
          </div>
        </div>

        {/* Validity + Optional Core Capabilities */}
        <div className="mt-4 space-y-2 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
          <div className="flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={2} />
            <span>{formatBnValidityLabel(plan.validityDays)}</span>
          </div>

          {showFeatureBullets && (
            <ul className="pt-2 space-y-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <li className="flex items-start gap-2">
                <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                <span>ওয়েবসাইট উইজেট, ০৯৬ হটলাইন, SIM ও স্টাফ অ্যাপ</span>
              </li>
              <li className="flex items-start gap-2">
                <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                <span>কল রেকর্ডিং, বাংলা সারাংশ ও কাস্টমার বই</span>
              </li>
            </ul>
          )}
        </div>
      </div>

      {/* Single Primary Action Button */}
      {mode === 'landing' ? (
        <Link
          to={ctaTo}
          className={`${
            isFeatured ? 'xona-btn-primary' : 'xona-btn-secondary'
          } mt-6 w-full py-3 text-sm whitespace-nowrap`}
        >
          <span>{resolvedCta}</span>
          <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2.1} />
        </Link>
      ) : mode === 'preview' ? (
        <div
          className={`${
            isFeatured ? 'xona-btn-primary' : 'xona-btn-secondary'
          } mt-6 w-full py-3 text-sm opacity-95 pointer-events-none select-none`}
        >
          <span>{resolvedCta}</span>
          <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={2.1} />
        </div>
      ) : (
        <button
          type="button"
          onClick={onSelect}
          className={`${
            selected || isFeatured ? 'xona-btn-primary' : 'xona-btn-secondary'
          } mt-6 w-full py-3 text-sm cursor-pointer whitespace-nowrap`}
        >
          <span>{resolvedCta}</span>
          <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={2.1} />
        </button>
      )}
    </article>
  );
}
