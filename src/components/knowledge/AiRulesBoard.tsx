import React, { useEffect, useState } from 'react';
import { Loader2, Lock, Pencil, Save, Shield } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { TenantRecord } from '../../types/xona';

interface AiRulesBoardProps {
  tenant: TenantRecord | null;
  onSavedToast: (msg: string) => void;
}

export function AiRulesBoard({ tenant, onSavedToast }: AiRulesBoardProps) {
  const savedNeverSay = tenant?.aiRules?.neverSay ?? '';
  const savedHandoffWhen = tenant?.aiRules?.handoffWhen ?? '';

  const [editing, setEditing] = useState(false);
  const [neverSay, setNeverSay] = useState(savedNeverSay);
  const [handoffWhen, setHandoffWhen] = useState(savedHandoffWhen);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setNeverSay(savedNeverSay);
      setHandoffWhen(savedHandoffWhen);
    }
  }, [savedNeverSay, savedHandoffWhen, editing]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!tenant?.tenantId) {
      setErrorMsg('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }

    setSaving(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        aiRules: {
          neverSay: neverSay.trim().slice(0, 2000),
          handoffWhen: handoffWhen.trim().slice(0, 2000),
        },
      });
      setEditing(false);
      onSavedToast('সেভ হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorMsg('AI-এর নিয়ম সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setNeverSay(savedNeverSay);
    setHandoffWhen(savedHandoffWhen);
    setErrorMsg(null);
    setEditing(false);
  };

  return (
    <section className="rounded-[22px] border-2 border-dashed border-[#E9A426]/55 bg-[#E9A426]/[0.05] dark:bg-[#0A2E27]/60 backdrop-blur-xl p-6 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#E9A426]/20">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#E9A426]/18 text-[#9E680A] dark:text-[#E9A426]">
            <Shield className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              AI-এর নিয়ম
            </h2>
            <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
              সীমারেখা ও স্টাফ ট্রান্সফার শর্ত ঠিক করে দিন—AI কখনোই এই নিয়ম ভাঙবে না।
            </p>
          </div>
        </div>

        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>এডিট</span>
          </button>
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-2.5 text-sm text-[#B53714] dark:text-[#FFB09A]"
        >
          {errorMsg}
        </div>
      )}

      {!editing ? (
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              যা AI কখনো বলবে না
            </h3>
            <p className="text-sm leading-relaxed text-[#06231E] dark:text-[#FAF6F0] whitespace-pre-line">
              {savedNeverSay ? (
                savedNeverSay
              ) : (
                <span className="text-[#4C7169] dark:text-[#B9CFC9]/65">কিছু লেখা নেই</span>
              )}
            </p>
          </div>

          <div className="space-y-2 md:border-l md:border-[#E9A426]/20 md:pl-6">
            <h3 className="text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              কখন স্টাফের কাছে পাঠাবে
            </h3>
            <p className="text-sm leading-relaxed text-[#06231E] dark:text-[#FAF6F0] whitespace-pre-line">
              {savedHandoffWhen ? (
                savedHandoffWhen
              ) : (
                <span className="text-[#4C7169] dark:text-[#B9CFC9]/65">কিছু লেখা নেই</span>
              )}
            </p>
          </div>

          <div className="md:col-span-2 pt-2 flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
            <span>নিয়মাবলি সুরক্ষিত আছে — পরিবর্তন করতে “এডিট” বাটনে চাপুন।</span>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSave} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label
                htmlFor="ai-rules-never-say"
                className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                যা AI কখনো বলবে না
              </label>
              <textarea
                id="ai-rules-never-say"
                rows={4}
                maxLength={2000}
                value={neverSay}
                onChange={(e) => setNeverSay(e.target.value)}
                placeholder="যেমন: পণ্যের ক্রয়মূল্য, পাইকারি ডিসকাউন্ট, ব্যক্তিগত ফোন নাম্বার বা প্রতিদ্বন্দ্বী ব্র্যান্ড নিয়ে কথা বলবে না..."
                className="xona-input resize-y"
              />
            </div>

            <div>
              <label
                htmlFor="ai-rules-handoff"
                className="block text-sm font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                কখন স্টাফের কাছে পাঠাবে
              </label>
              <textarea
                id="ai-rules-handoff"
                rows={4}
                maxLength={2000}
                value={handoffWhen}
                onChange={(e) => setHandoffWhen(e.target.value)}
                placeholder="যেমন: কাস্টমার রাগান্বিত হলে, বড় কর্পোরেট অর্ডার চাইলে, অথবা সরাসরি ম্যানেজারের সাথে কথা বলতে চাইলে..."
                className="xona-input resize-y"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>সেভ হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" strokeWidth={2} />
                  <span>সেভ করুন</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleCancel}
              className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
            >
              বাতিল
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
