import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, Hash, Loader2, Pencil, X } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { validateExtensionInput } from '../../lib/staffUtils';
import type { StaffInviteRecord, StaffMemberRecord } from '../../types/xona';

interface StaffEditModalProps {
  staff: StaffMemberRecord | null;
  tenantId: string;
  staffList: StaffMemberRecord[];
  invites: StaffInviteRecord[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function StaffEditModal({
  staff,
  tenantId,
  staffList,
  invites,
  onClose,
  onSaved,
}: StaffEditModalProps) {
  const [name, setName] = useState('');
  const [extensionText, setExtensionText] = useState('');
  const [canExportCrm, setCanExportCrm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (staff) {
      setName(staff.name || '');
      setExtensionText(String(staff.extension ?? 100));
      setCanExportCrm(Boolean(staff.permissions?.canExportCrm));
      setError(null);
      setSaving(false);
    }
  }, [staff]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staff || !tenantId || saving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setError('স্টাফের নাম খালি রাখা যাবে না');
      return;
    }

    const extResult = validateExtensionInput(
      extensionText,
      staffList,
      invites,
      staff.uid,
    );
    if (!extResult.ok) {
      setError(extResult.error);
      return;
    }

    setSaving(true);
    setError(null);

    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'staff', staff.uid), {
        name: cleanName.slice(0, 100),
        extension: extResult.value,
        permissions: {
          canExportCrm: staff.role === 'owner' ? true : canExportCrm,
        },
      });
      onSaved(`${cleanName}-এর তথ্য আপডেট হয়েছে`);
      onClose();
    } catch (err) {
      console.error('Could not update staff member:', err);
      setError('তথ্য সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {staff && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !saving && onClose()}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/75 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ y: 28, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 28, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>তথ্য সম্পাদনা</span>
                </p>
                <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  নাম ও এক্সটেনশন
                </h2>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1.5">
                  নাম *
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="যেমন: রাহাত আহমেদ"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1.5">
                  এক্সটেনশন নম্বর (১০০ - ৯৯৯৯) *
                </label>
                <div className="relative">
                  <Hash
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                    strokeWidth={1.9}
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={4}
                    value={extensionText}
                    onChange={(e) => setExtensionText(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="যেমন: 101"
                    className="xona-input pl-10 text-sm font-semibold tabular-nums xona-digits placeholder:italic"
                  />
                </div>
              </div>

              {staff.role === 'staff' && (
                <div className="flex items-start justify-between gap-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3.5 py-3">
                  <div className="space-y-0.5 min-w-0">
                    <span className="block text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      কাস্টমার CSV এক্সপোর্ট অনুমতি
                    </span>
                    <span className="block text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      চালু থাকলে এই স্টাফ কাস্টমার ট্যাব থেকে CSV ডাউনলোড করতে পারবেন (সব এক্সপোর্ট অডিট লগে থাকবে)।
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={canExportCrm}
                    aria-label="কাস্টমার CSV এক্সপোর্ট অনুমতি"
                    onClick={() => setCanExportCrm((prev) => !prev)}
                    className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      canExportCrm
                        ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                        : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        canExportCrm ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="xona-btn-secondary px-5 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="xona-btn-primary px-6 py-2 text-sm cursor-pointer disabled:opacity-60"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <span>সংরক্ষণ করুন</span>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
