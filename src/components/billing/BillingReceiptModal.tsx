import { Download, Printer, ShieldCheck, X } from 'lucide-react';
import {
  downloadOrderInvoiceHtml,
  formatBnBdt,
  formatBnDateTime,
  formatBnNumber,
  formatBnValidityLabel,
  getOrderStatusMeta,
} from '../../lib/billingUtils';
import type { BillingOrderRecord, TenantRecord } from '../../types/xona';

interface BillingReceiptModalProps {
  order: BillingOrderRecord | null;
  tenant: TenantRecord | null;
  onClose: () => void;
}

export function BillingReceiptModal({
  order,
  tenant,
  onClose,
}: BillingReceiptModalProps) {
  if (!order) return null;

  const statusMeta = getOrderStatusMeta(order.status);
  const businessName = tenant?.businessName || order.tenantName || 'ব্যবসা';
  const ownerEmail = tenant?.ownerEmail || order.createdByEmail || '';
  const totalMinutes =
    order.creditedMinutes > 0
      ? order.creditedMinutes
      : order.planSnapshot?.totalMinutes || 0;

  const handleDownloadInvoice = () => {
    downloadOrderInvoiceHtml(order, tenant);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/80 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="xona-print-receipt w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-[24px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-8 shadow-2xl space-y-5 text-[#06231E] dark:text-[#FAF6F0]"
      >
        {/* Top Row */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
          <div>
            <p className="font-wordmark text-2xl font-bold tracking-tight">
              <span className="text-[#E9A426]">X</span>ona
            </p>
            <p className="mt-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              মিনিট রিচার্জ রসিদ
            </p>
          </div>

          <div className="flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleDownloadInvoice}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/20 px-3.5 py-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2} />
              <span>ইনভয়েস ডাউনলোড</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C] text-[#FAF6F0] px-3.5 py-2 text-xs font-semibold hover:brightness-110 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
              <span>প্রিন্ট / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="রসিদ বন্ধ করুন"
              className="rounded-full p-2 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        {/* Receipt Hero Meta */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">অর্ডার আইডি</p>
            <p className="font-mono text-xl font-extrabold text-[#0E6B5C] dark:text-[#E9A426] tracking-wide">
              {order.orderId}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">পরিশোধিত মূল্য</p>
            <p className="text-2xl font-extrabold xona-digits tabular-nums">
              {formatBnBdt(order.amountBdt)}
            </p>
          </div>
        </div>

        {/* Business & Status Breakdown */}
        <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4 sm:p-5 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">প্রতিষ্ঠান</span>
            <span className="font-semibold text-right">{businessName}</span>
          </div>
          {ownerEmail && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">ইমেইল</span>
              <span className="font-mono text-xs text-right break-all">{ownerEmail}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">স্ট্যাটাস</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2FBF71]">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2.2} />
              <span>{statusMeta.label}</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">অর্ডার তৈরি</span>
            <span className="text-xs tabular-nums">{formatBnDateTime(order.createdAt)}</span>
          </div>
          {order.paidAt && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">পরিশোধ নিশ্চিত</span>
              <span className="text-xs tabular-nums">{formatBnDateTime(order.paidAt)}</span>
            </div>
          )}
          {order.expiresAt && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">প্যাকেজের মেয়াদ শেষ</span>
              <span className="text-xs tabular-nums">{formatBnDateTime(order.expiresAt)}</span>
            </div>
          )}
        </div>

        {/* Plan & Minute Ledger */}
        <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 sm:p-5 space-y-2.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">{order.planSnapshot.name}</span>
            <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              {formatBnValidityLabel(order.planSnapshot.validityDays)}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs text-[#355952] dark:text-[#B9CFC9]">
            <span>মূল মিনিট</span>
            <span className="tabular-nums font-semibold">
              {formatBnNumber(order.planSnapshot.minutes)} মিনিট
            </span>
          </div>

          {order.planSnapshot.bonusMinutes > 0 && (
            <div className="flex items-center justify-between text-xs text-[#0E6B5C] dark:text-[#E9A426]">
              <span>বোনাস মিনিট</span>
              <span className="tabular-nums font-semibold">
                +{formatBnNumber(order.planSnapshot.bonusMinutes)} মিনিট
              </span>
            </div>
          )}

          <div className="pt-2.5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between font-bold">
            <span>মোট ক্রেডিট মিনিট</span>
            <span className="text-base text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
              {formatBnNumber(totalMinutes)} মিনিট
            </span>
          </div>
        </div>

        {/* Payment Reference / Manual Note */}
        {(order.paymentRef || order.tenantTrxNote || order.manualNote) && (
          <div className="text-xs text-[#4C7169] dark:text-[#B9CFC9] space-y-1">
            {order.paymentRef && (
              <p>
                PayVerify রেফারেন্স:{' '}
                <span className="font-mono text-[#06231E] dark:text-[#FAF6F0]">
                  {order.paymentRef}
                </span>
              </p>
            )}
            {order.tenantTrxNote && (
              <p>
                প্রেরিত TrxID নোট:{' '}
                <span className="font-mono text-[#06231E] dark:text-[#FAF6F0]">
                  {order.tenantTrxNote}
                </span>
              </p>
            )}
            {order.manualNote && (
              <p>
                ম্যানুয়াল নোট:{' '}
                <span className="text-[#06231E] dark:text-[#FAF6F0]">{order.manualNote}</span>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
