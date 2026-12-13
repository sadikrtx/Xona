import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  ListPlus,
  Loader2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  parseCustomerImportLines,
  validateSingleCustomerInput,
  type ParsedCustomerImportRow,
} from '../../lib/campaignUtils';
import { toBanglaNumber } from '../../types/xona';

export interface CustomerImportSubmitRow {
  name: string;
  phone: string;
  orderId: string;
  amount: number;
}

interface CustomerImportModalProps {
  open: boolean;
  campaignName: string;
  existingPhones: Set<string>;
  otherActiveCampaignPhones: Map<string, string>;
  doNotCallPhones?: Set<string>;
  saving: boolean;
  onClose: () => void;
  onImportRows: (rows: CustomerImportSubmitRow[]) => Promise<void>;
}

type ImportMode = 'paste' | 'csv' | 'manual';

export function CustomerImportModal({
  open,
  campaignName,
  existingPhones,
  otherActiveCampaignPhones,
  doNotCallPhones,
  saving,
  onClose,
  onImportRows,
}: CustomerImportModalProps) {
  const [mode, setMode] = useState<ImportMode>('paste');

  // Paste & CSV text state
  const [rawPasteText, setRawPasteText] = useState('');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvReadError, setCsvReadError] = useState<string | null>(null);

  // Manual single add state
  const [singleName, setSingleName] = useState('');
  const [singlePhone, setSinglePhone] = useState('');
  const [singleOrderId, setSingleOrderId] = useState('');
  const [singleAmount, setSingleAmount] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeText = mode === 'paste' ? rawPasteText : mode === 'csv' ? csvRawText : '';

  const parsedBatch = useMemo(() => {
    if (mode === 'manual' || !activeText.trim()) return null;
    return parseCustomerImportLines(
      activeText,
      existingPhones,
      otherActiveCampaignPhones,
      doNotCallPhones,
    );
  }, [activeText, doNotCallPhones, existingPhones, mode, otherActiveCampaignPhones]);

  const manualPreview = useMemo(() => {
    if (mode !== 'manual') return null;
    if (!singleName.trim() && !singlePhone.trim()) return null;
    return validateSingleCustomerInput(
      {
        name: singleName,
        phone: singlePhone,
        orderId: singleOrderId,
        amount: singleAmount,
      },
      existingPhones,
      otherActiveCampaignPhones,
      doNotCallPhones,
    );
  }, [
    doNotCallPhones,
    existingPhones,
    mode,
    otherActiveCampaignPhones,
    singleAmount,
    singleName,
    singleOrderId,
    singlePhone,
  ]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setCsvReadError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setCsvReadError('ফাইলটি ২ MB-এর বেশি হতে পারবে না');
      return;
    }
    try {
      const text = await file.text();
      setCsvRawText(text);
      setCsvFileName(file.name);
    } catch {
      setCsvReadError('CSV ফাইলটি পড়া যায়নি। UTF-8 ফরম্যাটে চেষ্টা করুন।');
    }
  };

  const resetAll = () => {
    setRawPasteText('');
    setCsvRawText('');
    setCsvFileName(null);
    setCsvReadError(null);
    setSingleName('');
    setSinglePhone('');
    setSingleOrderId('');
    setSingleAmount('');
    setManualError(null);
  };

  const handleClose = () => {
    if (saving) return;
    resetAll();
    onClose();
  };

  const handleSubmitBatch = async () => {
    if (!parsedBatch || parsedBatch.validCount === 0 || saving) return;
    const validRows: CustomerImportSubmitRow[] = parsedBatch.rows
      .filter((r) => r.valid)
      .map((r) => ({
        name: r.name,
        phone: r.phone,
        orderId: r.orderId,
        amount: r.amount,
      }));
    await onImportRows(validRows);
    resetAll();
    onClose();
  };

  const handleSubmitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setManualError(null);
    const res = validateSingleCustomerInput(
      {
        name: singleName,
        phone: singlePhone,
        orderId: singleOrderId,
        amount: singleAmount,
      },
      existingPhones,
      otherActiveCampaignPhones,
      doNotCallPhones,
    );
    if (!res.valid) {
      setManualError(res.error || 'তথ্য সঠিকভাবে পূরণ করুন');
      return;
    }
    await onImportRows([
      {
        name: res.name,
        phone: res.phone,
        orderId: res.orderId,
        amount: res.amount,
      },
    ]);
    setSingleName('');
    setSinglePhone('');
    setSingleOrderId('');
    setSingleAmount('');
    onClose();
  };

  const renderBatchPreview = (rows: ParsedCustomerImportRow[]) => (
    <div className="space-y-2.5">
      {/* Honest Parse Summary Ribbon */}
      {parsedBatch && (
        <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/60 px-3.5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold">
          <span className="text-[#187A45] dark:text-[#6EE7A8]">
            সঠিক: {toBanglaNumber(parsedBatch.validCount)}টি
          </span>
          {parsedBatch.duplicateCount > 0 && (
            <span className="text-[#9A650B] dark:text-[#FCD34D]">
              ডুপ্লিকেট (বাদ): {toBanglaNumber(parsedBatch.duplicateCount)}টি
            </span>
          )}
          {parsedBatch.blockedDncCount > 0 && (
            <span className="text-[#B53714] dark:text-[#FF9E82]">
              কল করবেন না (বাদ): {toBanglaNumber(parsedBatch.blockedDncCount)}টি
            </span>
          )}
          {parsedBatch.invalidCount > 0 && (
            <span className="text-[#B53714] dark:text-[#FF9E82]">
              ত্রুটিপূর্ণ লাইন: {toBanglaNumber(parsedBatch.invalidCount)}টি
            </span>
          )}
          {parsedBatch.crossCampaignWarningCount > 0 && (
            <span className="text-[#9A650B] dark:text-[#E9A426]">
              অন্য ক্যাম্পেইনে সক্রিয়: {toBanglaNumber(parsedBatch.crossCampaignWarningCount)}টি
            </span>
          )}
        </div>
      )}

      {/* Flowing Preview List (no plain HTML table) */}
      <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
        {rows.map((row) => (
          <div
            key={`${row.lineNumber}-${row.rawLine}`}
            className={`rounded-2xl border px-3.5 py-2.5 text-xs space-y-1 ${
              row.valid
                ? row.otherCampaignWarning
                  ? 'border-[#E9A426]/45 bg-[#E9A426]/[0.08]'
                  : 'border-[#2FBF71]/35 bg-[#2FBF71]/[0.06]'
                : 'border-[#E4572E]/35 bg-[#E4572E]/[0.07]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    row.valid
                      ? row.otherCampaignWarning
                        ? 'bg-[#E9A426]'
                        : 'bg-[#2FBF71]'
                      : 'bg-[#E4572E]'
                  }`}
                />
                <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {row.name}
                </span>
                <span className="font-mono text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                  {row.phone}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] shrink-0 xona-digits">
                {row.orderId && <span className="font-mono">#{row.orderId}</span>}
                {row.amount > 0 && <span>৳{toBanglaNumber(row.amount)}</span>}
                <span className="text-[10px] opacity-70">লাইন {toBanglaNumber(row.lineNumber)}</span>
              </div>
            </div>

            {row.skipReason && (
              <p className="text-[11px] font-semibold text-[#B53714] dark:text-[#FFB09A]">
                {row.skipReason}
              </p>
            )}
            {row.valid && row.otherCampaignWarning && (
              <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9A650B] dark:text-[#FFE09A]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                <span>সতর্কতা: {row.otherCampaignWarning}</span>
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={handleClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ y: 32, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-[24px] sm:rounded-[24px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] truncate">
                  {campaignName}
                </p>
                <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  কাস্টমার তালিকা যোগ করুন
                </h2>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={saving}
                aria-label="বন্ধ করুন"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {/* 3-Way Method Selector */}
            <div className="px-5 pt-4 shrink-0">
              <div
                role="tablist"
                aria-label="কাস্টমার যোগ করার পদ্ধতি"
                className="grid grid-cols-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-1 gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'paste'}
                  onClick={() => setMode('paste')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 px-2 text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'paste'
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  <ListPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>লাইন পেস্ট</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'csv'}
                  onClick={() => setMode('csv')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 px-2 text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'csv'
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>CSV ফাইল</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'manual'}
                  onClick={() => setMode('manual')}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 px-2 text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'manual'
                      ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>একজন যোগ</span>
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {mode === 'paste' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="paste-customers"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      প্রতি লাইনে: নাম, মোবাইল, অর্ডার আইডি, টাকা
                    </label>
                    <textarea
                      id="paste-customers"
                      rows={5}
                      value={rawPasteText}
                      onChange={(e) => setRawPasteText(e.target.value)}
                      placeholder={`উদাহরণ:\nতানভীর আহমেদ, 01711223344, ORD-1042, 1250\nসাদিয়া ইসলাম, +8801812345678, ORD-1043, 890`}
                      className="xona-input font-mono text-xs sm:text-sm leading-relaxed"
                    />
                    <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      ভুল লাইন বাদ দিয়ে শুধু সঠিক নাম্বারগুলো যোগ হবে — কোনো লাইন গোপনে বাদ দেওয়া হয় না।
                    </p>
                  </div>

                  {parsedBatch && parsedBatch.rows.length > 0 && renderBatchPreview(parsedBatch.rows)}
                </div>
              )}

              {mode === 'csv' && (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv,.txt"
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-2xl border-2 border-dashed border-[#0E6B5C]/30 dark:border-[#FAF6F0]/22 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-5 py-6 text-center hover:border-[#E9A426] transition-colors cursor-pointer space-y-2"
                  >
                    <Upload className="mx-auto h-6 w-6 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {csvFileName ? `নির্বাচিত ফাইল: ${csvFileName}` : 'CSV ফাইল বেছে নিন'}
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      কলাম: নাম, মোবাইল, অর্ডার আইডি, টাকা (হেডার থাকলে স্বয়ংক্রিয়ভাবে চিনবে)
                    </p>
                  </button>

                  {csvReadError && (
                    <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                      {csvReadError}
                    </p>
                  )}

                  {parsedBatch && parsedBatch.rows.length > 0 && renderBatchPreview(parsedBatch.rows)}
                </div>
              )}

              {mode === 'manual' && (
                <form id="manual-add-customer-form" onSubmit={(e) => void handleSubmitManual(e)} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="mc-name" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                        কাস্টমারের নাম *
                      </label>
                      <input
                        id="mc-name"
                        type="text"
                        maxLength={120}
                        value={singleName}
                        onChange={(e) => {
                          setSingleName(e.target.value);
                          if (manualError) setManualError(null);
                        }}
                        placeholder="যেমন: রাশেদ করিম"
                        className="xona-input text-sm"
                      />
                    </div>

                    <div>
                      <label htmlFor="mc-phone" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                        মোবাইল নাম্বার *
                      </label>
                      <input
                        id="mc-phone"
                        type="tel"
                        inputMode="tel"
                        value={singlePhone}
                        onChange={(e) => {
                          setSinglePhone(e.target.value);
                          if (manualError) setManualError(null);
                        }}
                        placeholder="01XXXXXXXXX"
                        className="xona-input font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label htmlFor="mc-order" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                        অর্ডার আইডি (ঐচ্ছিক)
                      </label>
                      <input
                        id="mc-order"
                        type="text"
                        maxLength={100}
                        value={singleOrderId}
                        onChange={(e) => setSingleOrderId(e.target.value)}
                        placeholder="ORD-2054"
                        className="xona-input font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label htmlFor="mc-amount" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                        টাকার পরিমাণ (BDT)
                      </label>
                      <input
                        id="mc-amount"
                        type="text"
                        inputMode="decimal"
                        value={singleAmount}
                        onChange={(e) => {
                          setSingleAmount(e.target.value);
                          if (manualError) setManualError(null);
                        }}
                        placeholder="1450"
                        className="xona-input font-mono text-sm"
                      />
                    </div>
                  </div>

                  {manualError && (
                    <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                      {manualError}
                    </p>
                  )}

                  {!manualError && manualPreview?.valid && manualPreview.warning && (
                    <div className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-3.5 py-2.5 flex items-center gap-2 text-xs font-semibold text-[#9A650B] dark:text-[#FFE09A]">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#E9A426]" strokeWidth={2} />
                      <span>{manualPreview.warning}</span>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={handleClose}
                className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                বাতিল
              </button>

              {mode === 'manual' ? (
                <button
                  type="submit"
                  form="manual-add-customer-form"
                  disabled={saving}
                  className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  ) : (
                    <Check className="h-4 w-4" strokeWidth={2.2} />
                  )}
                  <span>তালিকায় যোগ করুন</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving || !parsedBatch || parsedBatch.validCount === 0}
                  onClick={() => void handleSubmitBatch()}
                  className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  ) : (
                    <Check className="h-4 w-4" strokeWidth={2.2} />
                  )}
                  <span>
                    {parsedBatch && parsedBatch.validCount > 0
                      ? `${toBanglaNumber(parsedBatch.validCount)} জন যোগ করুন`
                      : 'তালিকায় যোগ করুন'}
                  </span>
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
