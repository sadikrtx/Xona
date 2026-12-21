import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  Copy,
  Info,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import { Timestamp, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  buildInviteUrl,
  buildSmsShareUrl,
  buildWhatsAppShareUrl,
  generateSecureToken,
  getNextAvailableExtension,
  normalizeInviteBdPhone,
} from '../../lib/staffUtils';
import {
  toBanglaNumber,
  type StaffInviteRecord,
  type StaffMemberRecord,
} from '../../types/xona';

interface InviteStaffSheetProps {
  open: boolean;
  tenantId: string;
  businessName: string;
  staffList: StaffMemberRecord[];
  invites: StaffInviteRecord[];
  onInviteCreatedPhone?: (inviteId: string, phone: string) => void;
  onClose: () => void;
}

export function InviteStaffSheet({
  open,
  tenantId,
  businessName,
  staffList,
  invites,
  onInviteCreatedPhone,
  onClose,
}: InviteStaffSheetProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<{
    name: string;
    email: string;
    phone?: string;
    extension: number;
    url: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const nextExtension = getNextAvailableExtension(staffList, invites);

  useEffect(() => {
    if (open) {
      setName('');
      setEmail('');
      setPhone('');
      setError(null);
      setCreatedInvite(null);
      setCopied(false);
      setSubmitting(false);
    }
  }, [open]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !tenantId) return;

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const rawPhone = phone.trim();
    const normalizedPhone = rawPhone ? normalizeInviteBdPhone(rawPhone) : null;

    if (!cleanName) {
      setError('স্টাফের নাম লিখুন');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('সঠিক ইমেইল ঠিকানা লিখুন (লগইনের জন্য প্রয়োজন)');
      return;
    }
    if (rawPhone && !normalizedPhone) {
      setError('সঠিক বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)');
      return;
    }

    const alreadyStaff = staffList.some(
      (s) => s.email.trim().toLowerCase() === cleanEmail,
    );
    if (alreadyStaff) {
      setError('এই ইমেইলের একজন সদস্য ইতিমধ্যেই আপনার স্টাফ তালিকায় আছেন');
      return;
    }

    const alreadyPending = invites.some(
      (inv) => inv.status === 'pending' && inv.email.trim().toLowerCase() === cleanEmail,
    );
    if (alreadyPending) {
      setError('এই ইমেইলে ইতিমধ্যেই একটি অপেক্ষমাণ আমন্ত্রণ আছে — তালিকা থেকে পুনরায় পাঠাতে পারেন');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const token = generateSecureToken(28);
      const inviteId = `inv_${token.slice(0, 20)}`;
      const expiresAt = Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000));
      const extension = getNextAvailableExtension(staffList, invites);

      const batch = writeBatch(db);
      batch.set(doc(db, 'tenants', tenantId, 'staffInvites', inviteId), {
        email: cleanEmail,
        name: cleanName.slice(0, 100),
        extension,
        token,
        status: 'pending',
        expiresAt,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'publicInvites', token), {
        token,
        tenantId,
        inviteId,
        businessName: businessName.trim().slice(0, 120) || 'Xona',
        inviteeName: cleanName.slice(0, 100),
        inviteeEmail: cleanEmail,
        extension,
        status: 'pending',
        expiresAt,
        createdAt: serverTimestamp(),
      });

      await batch.commit();

      if (normalizedPhone && onInviteCreatedPhone) {
        onInviteCreatedPhone(inviteId, normalizedPhone);
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const url = buildInviteUrl(origin, token);
      setCreatedInvite({
        name: cleanName,
        email: cleanEmail,
        phone: normalizedPhone ?? undefined,
        extension,
        url,
      });
    } catch (err) {
      console.error('Could not create staff invite:', err);
      setError('আমন্ত্রণ তৈরি করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!createdInvite) return;
    try {
      await navigator.clipboard.writeText(createdInvite.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback noop if clipboard denied
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !submitting && onClose()}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl"
          >
            {/* Header */}
            <div className="shrink-0 flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-3.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <UserPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                  <span>নতুন টিম সদস্য</span>
                </p>
                <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {createdInvite ? 'আমন্ত্রণ লিংক তৈরি হয়েছে' : 'স্টাফ যোগ করুন'}
                </h2>
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
              {!createdInvite ? (
                <form id="invite-staff-form" onSubmit={handleCreateInvite} className="space-y-4">
                  <div className="flex items-center justify-between rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/10 px-4 py-3">
                    <span className="text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0]/90">
                      স্বয়ংক্রিয় এক্সটেনশন বরাদ্দ
                    </span>
                    <span className="rounded-full bg-[#E9A426] text-[#06231E] px-3 py-0.5 text-xs font-bold xona-digits">
                      Ext {toBanglaNumber(nextExtension)}
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="invite-staff-name"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1.5"
                    >
                      স্টাফের নাম *
                    </label>
                    <input
                      id="invite-staff-name"
                      type="text"
                      required
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="যেমন: রাহাত আহমেদ"
                      className="xona-input text-sm w-full min-w-0 placeholder:italic"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="invite-staff-email"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1.5"
                    >
                      স্টাফের ইমেইল (লগইনের জন্য) *
                    </label>
                    <div className="flex items-center gap-2.5 rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E]/80 px-3.5 py-2.5 focus-within:border-[#E9A426] transition-colors">
                      <Mail
                        className="h-4 w-4 shrink-0 text-[#4C7169] dark:text-[#B9CFC9]"
                        strokeWidth={1.8}
                      />
                      <input
                        id="invite-staff-email"
                        type="email"
                        required
                        maxLength={254}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="যেমন: staff@yourshop.com.bd"
                        className="w-full min-w-0 bg-transparent text-sm text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#6B8780] dark:placeholder:text-[#8FB2AA] placeholder:italic focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="invite-staff-phone"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1.5"
                    >
                      ফোন / WhatsApp নম্বর (ঐচ্ছিক — সরাসরি পাঠাতে)
                    </label>
                    <div className="flex items-center gap-2.5 rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E]/80 px-3.5 py-2.5 focus-within:border-[#E9A426] transition-colors">
                      <Phone
                        className="h-4 w-4 shrink-0 text-[#4C7169] dark:text-[#B9CFC9]"
                        strokeWidth={1.8}
                      />
                      <input
                        id="invite-staff-phone"
                        type="tel"
                        maxLength={20}
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="যেমন: 017XXXXXXXX"
                        className="w-full min-w-0 bg-transparent text-sm text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#6B8780] dark:placeholder:text-[#8FB2AA] placeholder:italic focus:outline-none xona-digits"
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      নম্বর দিলে এক ট্যাপে সরাসরি সেই স্টাফের WhatsApp বা SMS-এ আমন্ত্রণ পাঠাতে পারবেন।
                    </p>
                  </div>

                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/60 px-3.5 py-3 text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                    <Info className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={1.9} />
                    <span>
                      লিংক তৈরি হওয়ার পর WhatsApp, SMS বা কপি করে স্টাফকে পাঠান। মেয়াদ থাকবে ৭ দিন।
                    </span>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A]"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
                      <span>{error}</span>
                    </div>
                  )}
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                        {createdInvite.name}
                      </p>
                      <p className="text-xs text-[#355952] dark:text-[#B9CFC9] truncate">
                        {createdInvite.email}
                      </p>
                      {createdInvite.phone && (
                        <p className="text-xs text-[#0E6B5C] dark:text-[#7CEAD0] xona-digits mt-0.5">
                          ফোন: {toBanglaNumber(createdInvite.phone)}
                        </p>
                      )}
                    </div>
                    <span className="rounded-full bg-[#E9A426] text-[#06231E] px-3 py-1 text-xs font-bold xona-digits shrink-0">
                      Ext {toBanglaNumber(createdInvite.extension)}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9]">
                      আমন্ত্রণ লিংক (৭ দিনের মধ্যে ব্যবহারযোগ্য)
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        readOnly
                        value={createdInvite.url}
                        onFocus={(e) => e.currentTarget.select()}
                        className="xona-input text-xs font-mono flex-1 min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopy()}
                        className="xona-btn-primary px-4 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
                      >
                        {copied ? (
                          <>
                            <Check className="h-4 w-4" strokeWidth={2.3} />
                            <span>কপি হয়েছে</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" strokeWidth={2} />
                            <span>লিংক কপি</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/10 px-3.5 py-3 text-xs text-[#355952] dark:text-[#FAF6F0]/90 leading-relaxed">
                    <Info className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={1.9} />
                    <span>
                      সরাসরি নিচের বাটন থেকে WhatsApp বা SMS-এ আমন্ত্রণ লিংকটি পাঠিয়ে দিন।
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Pinned Footer */}
            <div className="shrink-0 px-5 sm:px-6 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0] dark:bg-[#0A2E27]">
              {!createdInvite ? (
                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={onClose}
                    className="xona-btn-secondary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    form="invite-staff-form"
                    disabled={submitting}
                    className="xona-btn-primary px-6 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>তৈরি হচ্ছে...</span>
                      </>
                    ) : (
                      <span>আমন্ত্রণ তৈরি করুন</span>
                    )}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={buildWhatsAppShareUrl(
                        businessName,
                        createdInvite.name,
                        createdInvite.extension,
                        createdInvite.url,
                        createdInvite.phone,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 rounded-full bg-[#2FBF71] text-[#06231E] px-5 py-2.5 text-xs sm:text-sm font-bold hover:brightness-105 transition-all"
                    >
                      <MessageCircle className="h-4 w-4" strokeWidth={2.1} />
                      <span>WhatsApp-এ পাঠান</span>
                    </a>

                    {createdInvite.phone && (
                      <a
                        href={buildSmsShareUrl(
                          businessName,
                          createdInvite.name,
                          createdInvite.extension,
                          createdInvite.url,
                          createdInvite.phone,
                        )}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]"
                      >
                        <Smartphone className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
                        <span>SMS</span>
                      </a>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    className="xona-btn-secondary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
                  >
                    সম্পন্ন
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
