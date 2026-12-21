import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  detectBdOperator,
  getCanonicalCustomerId,
  importCustomersToCrmBatch,
  parseCustomerCrmImportCsv,
  sanitizeCustomerName,
} from '../../lib/customerCrmUtils';
import { normalizeDigitsToEnglish } from '../../lib/campaignUtils';
import { normalizeBdPhone } from '../../lib/sipUtils';
import { toBanglaNumber } from '../../types/xona';

interface CustomerCrmImportModalProps {
  isOpen: boolean;
  tenantId: string;
  existingPhones: Set<string>;
  onClose: () => void;
  onImported: (addedCount: number) => void;
}

export const CustomerCrmImportModal: React.FC<CustomerCrmImportModalProps> = ({
  isOpen,
  tenantId,
  existingPhones,
  onClose,
  onImported,
}) => {
  const [mode, setMode] = useState<'csv' | 'manual'>('csv');
  const [rawText, setRawText] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualTags, setManualTags] = useState('');
  const [manualPreferredTime, setManualPreferredTime] = useState('');
  const [manualAddress, setManualAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const preview = useMemo(
    () => parseCustomerCrmImportCsv(rawText, existingPhones),
    [rawText, existingPhones],
  );

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawText(text);
    };
    reader.onerror = () => {
      setErrorMsg('CSV ফাইলটি পড়া যায়নি। অনুগ্রহ করে UTF-8 টেক্সট বা CSV দিন।');
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleDownloadSampleCsv = () => {
    const csv =
      '\uFEFFনাম,মোবাইল নম্বর,ট্যাগ\n' +
      'নুসরাত জাহান,01711223344,নিয়মিত\n' +
      'রাকিবুল ইসলাম,01819222333,ঢাকা\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'xona-customers-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvCommit = async () => {
    if (preview.validCount === 0 || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const count = await importCustomersToCrmBatch(db, tenantId, preview.rows, 'csv');
      setRawText('');
      onImported(count);
      onClose();
    } catch (err) {
      console.error('CRM CSV import failed:', err);
      setErrorMsg('কাস্টমার ইম্পোর্ট সেভ করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  const handleManualCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);

    const phoneRes = normalizeBdPhone(normalizeDigitsToEnglish(manualPhone));
    if (!phoneRes.valid) {
      setErrorMsg(phoneRes.error || 'সঠিক বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)');
      return;
    }

    if (existingPhones.has(phoneRes.normalized)) {
      setErrorMsg('এই মোবাইল নাম্বারটি ইতিমধ্যেই কাস্টমার বইয়ে সংরক্ষিত আছে।');
      return;
    }

    const tags = manualTags
      .split(/[,|/+]/)
      .map((t) => t.trim().slice(0, 40))
      .filter((t) => t.length > 0)
      .slice(0, 20);

    const customerId = getCanonicalCustomerId(phoneRes.normalized);
    setSaving(true);
    try {
      await setDoc(doc(db, 'tenants', tenantId, 'customers', customerId), {
        customerId,
        tenantId,
        phone: phoneRes.normalized,
        normalizedPhone: phoneRes.normalized,
        name: sanitizeCustomerName(manualName).slice(0, 120),
        operator: detectBdOperator(phoneRes.normalized),
        firstCallAt: null,
        lastCallAt: null,
        lastCallStatus: null,
        lastCallSummary: null,
        lastCallChannel: null,
        totalCalls: 0,
        confirmedOrders: 0,
        cancelledOrders: 0,
        noAnswerCalls: 0,
        totalValueBdt: 0,
        tags,
        preferredTime: manualPreferredTime.trim().slice(0, 120) || null,
        address: manualAddress.trim().slice(0, 300) || null,
        doNotCall: false,
        doNotCallAt: null,
        source: 'manual',
        syncedCallIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setManualName('');
      setManualPhone('');
      setManualTags('');
      setManualPreferredTime('');
      setManualAddress('');
      onImported(1);
      onClose();
    } catch (err) {
      console.error('Manual customer add failed:', err);
      setErrorMsg('কাস্টমার কার্ড যোগ করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="কাস্টমার যোগ ও CSV ইম্পোর্ট"
    >
      <div className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FAF6F0] dark:bg-[#0B2823] text-[#06231E] dark:text-[#FAF6F0] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#D8CBBB]/80 dark:border-[#17463E]">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold tracking-tight">
              নতুন কাস্টমার ও CSV ইম্পোর্ট
            </h3>
            <p className="text-xs text-[#355952] dark:text-[#A3C2BB] mt-0.5">
              ফরম্যাট: নাম, মোবাইল নাম্বার, ট্যাগ (ডুপ্লিকেট ও ভুল নাম্বার আগেই দেখাবে)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[#0E6B5C]/10 dark:hover:bg-[#17463E] transition-colors"
            aria-label="বন্ধ করুন"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-3 flex items-center gap-2 border-b border-[#D8CBBB]/60 dark:border-[#17463E]/80 pb-3">
          <button
            type="button"
            onClick={() => {
              setMode('csv');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              mode === 'csv'
                ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                : 'bg-[#F2ECE1] dark:bg-[#06231E] text-[#355952] dark:text-[#B9CFC9]'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            CSV তালিকা ইম্পোর্ট
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('manual');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              mode === 'manual'
                ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                : 'bg-[#F2ECE1] dark:bg-[#06231E] text-[#355952] dark:text-[#B9CFC9]'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            একজন কাস্টমার যোগ
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs font-semibold text-[#B53714] dark:text-[#FF9E82] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'csv' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  উদাহরণ: <span className="font-mono">নুসরাত জাহান, 01711223344, নিয়মিত</span>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadSampleCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#D8CBBB] dark:border-[#17463E] text-xs font-bold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    নমুনা CSV ডাউনলোড
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#0E6B5C]/40 text-xs font-bold text-[#0E6B5C] dark:text-[#7CEAD0] hover:bg-[#0E6B5C]/10 transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    CSV ফাইল বাছাই করুন
                  </button>
                </div>
              </div>

              <textarea
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                rows={6}
                placeholder={'যেমন:\nরাকিব হাসান, 01711000111, নিয়মিত\nতানিয়া আক্তার, 01819222333, ঢাকা'}
                className="w-full rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3.5 py-3 text-xs font-mono text-[#06231E] dark:text-[#FAF6F0] placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
              />

              {preview.rows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold xona-digits">
                    <span className="text-[#1D884F] dark:text-[#6EE7A8]">
                      নতুন যোগ হবে: {toBanglaNumber(preview.validCount)}টি
                    </span>
                    <span className="text-[#9A650B] dark:text-[#E9A426]">
                      ডুপ্লিকেট বাদ: {toBanglaNumber(preview.duplicateCount)}টি
                    </span>
                    <span className="text-[#B53714] dark:text-[#FF9E82]">
                      ভুল তথ্য: {toBanglaNumber(preview.invalidCount)}টি
                    </span>
                  </div>

                  <div className="max-h-52 overflow-y-auto rounded-2xl border border-[#D8CBBB] dark:border-[#17463E] divide-y divide-[#D8CBBB]/60 dark:divide-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E]">
                    {preview.rows.slice(0, 60).map((row) => (
                      <div
                        key={`${row.lineNumber}-${row.rawLine}`}
                        className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold truncate">
                            {row.name || 'নাম অজানা'}{' '}
                            <span className="font-mono font-semibold text-[#355952] dark:text-[#A3C2BB]">
                              · {row.phone}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#355952] dark:text-[#96B9B2] truncate">
                            {row.valid
                              ? `${row.operator}${row.tags.length > 0 ? ` · ${row.tags.join(', ')}` : ''}`
                              : row.skipReason}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-[11px] font-bold ${
                            row.valid
                              ? 'text-[#1D884F] dark:text-[#6EE7A8]'
                              : row.isDuplicate
                                ? 'text-[#9A650B] dark:text-[#E9A426]'
                                : 'text-[#B53714] dark:text-[#FF9E82]'
                          }`}
                        >
                          {row.valid ? 'সঠিক' : row.isDuplicate ? 'ডুপ্লিকেট' : 'ভুল'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={handleCsvCommit}
                  disabled={preview.validCount === 0 || saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0E6B5C] hover:bg-[#0B564A] disabled:opacity-50 text-[#FAF6F0] text-xs font-bold transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {saving
                    ? 'সেভ হচ্ছে...'
                    : `${toBanglaNumber(preview.validCount)} জন ইম্পোর্ট করুন`}
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleManualCommit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold mb-1">কাস্টমারের নাম</label>
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="যেমন: নুসরাত জাহান (ঐচ্ছিক)"
                    className="w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3 py-2.5 text-sm placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">মোবাইল নম্বর *</label>
                  <input
                    type="tel"
                    required
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                    placeholder="যেমন: 017XXXXXXXX"
                    className="w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3 py-2.5 text-sm font-mono placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold mb-1">ট্যাগ (কমা দিয়ে)</label>
                  <input
                    type="text"
                    value={manualTags}
                    onChange={(e) => setManualTags(e.target.value)}
                    placeholder="যেমন: নিয়মিত, ঢাকা"
                    className="w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3 py-2.5 text-sm placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">পছন্দের কল সময় (ঐচ্ছিক)</label>
                  <input
                    type="text"
                    value={manualPreferredTime}
                    onChange={(e) => setManualPreferredTime(e.target.value)}
                    placeholder="যেমন: সন্ধ্যা ৬টা–৮টা"
                    className="w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3 py-2.5 text-sm placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">ঠিকানা (ঐচ্ছিক)</label>
                <input
                  type="text"
                  value={manualAddress}
                  onChange={(e) => setManualAddress(e.target.value)}
                  placeholder="যেমন: বাসা ১২, রোড ৪, ধানমন্ডি, ঢাকা"
                  className="w-full rounded-xl border border-[#D8CBBB] dark:border-[#17463E] bg-[#FFFFFF] dark:bg-[#06231E] px-3 py-2.5 text-sm placeholder:italic placeholder:text-[#6E8B84]/70 dark:placeholder:text-[#8FB0A8]/45 focus:outline-none focus:ring-2 focus:ring-[#0E6B5C]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0E6B5C] hover:bg-[#0B564A] disabled:opacity-50 text-[#FAF6F0] text-xs font-bold transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  {saving ? 'সেভ হচ্ছে...' : 'কাস্টমার সেভ করুন'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
