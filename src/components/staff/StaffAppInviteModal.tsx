import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Info,
  MessageCircle,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';
import {
  buildInviteUrl,
  buildStaffAppDeepLink,
  buildWhatsAppShareUrl,
} from '../../lib/staffUtils';

export interface StaffAppQrTarget {
  mode: 'invite' | 'member' | 'team';
  name?: string;
  email?: string;
  extension?: number;
  inviteToken?: string;
}

interface StaffAppInviteModalProps {
  target: StaffAppQrTarget | null;
  tenantId: string;
  businessName: string;
  onClose: () => void;
}

export function StaffAppInviteModal({
  target,
  tenantId,
  businessName,
  onClose,
}: StaffAppInviteModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedDeepLink, setCopiedDeepLink] = useState(false);
  const [copiedWebLink, setCopiedWebLink] = useState(false);

  const deepLink = useMemo(() => {
    if (!target || !tenantId) return '';
    return buildStaffAppDeepLink({
      tenantId,
      businessName,
      inviteToken: target.inviteToken,
      email: target.email,
      extension: target.extension,
    });
  }, [businessName, target, tenantId]);

  const webLink = useMemo(() => {
    if (!target || typeof window === 'undefined') return '';
    if (target.inviteToken) {
      return buildInviteUrl(window.location.origin, target.inviteToken);
    }
    return `${window.location.origin.replace(/\/+$/, '')}/login`;
  }, [target]);

  useEffect(() => {
    if (!deepLink) {
      setQrDataUrl(null);
      return;
    }

    let cancelled = false;
    void QRCode.toDataURL(deepLink, {
      width: 240,
      margin: 2,
      color: {
        dark: '#06231E',
        light: '#FAF6F0',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [deepLink]);

  useEffect(() => {
    setCopiedDeepLink(false);
    setCopiedWebLink(false);
  }, [target]);

  const handleCopy = async (value: string, kind: 'deep' | 'web') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (kind === 'deep') {
        setCopiedDeepLink(true);
        window.setTimeout(() => setCopiedDeepLink(false), 2000);
      } else {
        setCopiedWebLink(true);
        window.setTimeout(() => setCopiedWebLink(false), 2000);
      }
    } catch {
      // ignore clipboard restrictions
    }
  };

  const whatsappHref = useMemo(() => {
    if (!target) return '';
    if (target.inviteToken && webLink) {
      return buildWhatsAppShareUrl(
        businessName || 'Xona',
        target.name || 'স্টাফ',
        target.extension || 101,
        `${webLink}\n\nXona Staff Android অ্যাপ লিংক:\n${deepLink}`,
      );
    }
    const text = `আসসালামু আলাইকুম${target.name ? ` ${target.name}` : ''}, ${businessName || 'Xona'}-এর Xona Staff Android অ্যাপে লগইন করতে এই লিংকটি ওপেন করুন অথবা QR স্ক্যান করুন:\n${deepLink}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }, [businessName, deepLink, target, webLink]);

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/75 backdrop-blur-sm sm:p-4"
        >
          <motion.div
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-[24px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 sm:p-7 shadow-2xl space-y-5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <Smartphone className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>Xona Staff Android অ্যাপ</span>
                </p>
                <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {target.mode === 'invite'
                    ? 'অ্যাপ আমন্ত্রণ লিংক ও QR'
                    : target.mode === 'member'
                      ? `${target.name || 'স্টাফ'} — অ্যাপ যুক্ত করুন`
                      : 'স্টাফ মোবাইল অ্যাপ লিংক ও QR'}
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="বন্ধ করুন"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {(target.name || target.email || typeof target.extension === 'number') && (
              <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  {target.name && (
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {target.name}
                    </p>
                  )}
                  {target.email && (
                    <p className="text-xs text-[#355952] dark:text-[#B9CFC9] truncate">
                      {target.email}
                    </p>
                  )}
                </div>
                {typeof target.extension === 'number' && (
                  <span className="text-xs font-extrabold text-[#A36D0A] dark:text-[#E9A426] tabular-nums shrink-0">
                    Ext {target.extension}
                  </span>
                )}
              </div>
            )}

            {/* QR Stage */}
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#06231E]/[0.03] dark:bg-[#06231E]/75 p-5">
              {qrDataUrl ? (
                <div className="rounded-2xl bg-[#FAF6F0] p-3 shadow-md">
                  <img
                    src={qrDataUrl}
                    alt="Xona Staff Android অ্যাপ QR কোড"
                    className="h-48 w-48 block"
                  />
                </div>
              ) : (
                <div className="h-48 w-48 rounded-2xl bg-[#0E6B5C]/10 flex items-center justify-center">
                  <QrCode className="h-10 w-10 text-[#0E6B5C] dark:text-[#E9A426]" />
                </div>
              )}
              <p className="text-xs text-center text-[#355952] dark:text-[#B9CFC9] max-w-xs leading-relaxed">
                স্টাফের Android ফোনে Xona Staff অ্যাপ খুলে এই QR কোড স্ক্যান করুন অথবা নিচের লিংক কপি করে পাঠান।
              </p>
            </div>

            {/* Deep Link Copy */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9]">
                অ্যাপ ডিপ-লিংক
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={deepLink}
                  onFocus={(e) => e.currentTarget.select()}
                  className="xona-input text-xs font-mono flex-1"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy(deepLink, 'deep')}
                  className="xona-btn-primary px-4 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
                >
                  {copiedDeepLink ? (
                    <>
                      <Check className="h-4 w-4" strokeWidth={2.3} />
                      <span>কপি হয়েছে</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" strokeWidth={2} />
                      <span>অ্যাপ লিংক কপি</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Web Invite Link (if invite mode) */}
            {target.inviteToken && webLink && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9]">
                  ওয়েব আমন্ত্রণ লিংক
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    readOnly
                    value={webLink}
                    onFocus={(e) => e.currentTarget.select()}
                    className="xona-input text-xs font-mono flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy(webLink, 'web')}
                    className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
                  >
                    {copiedWebLink ? (
                      <>
                        <Check className="h-4 w-4 text-[#2FBF71]" strokeWidth={2.3} />
                        <span>কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" strokeWidth={2} />
                        <span>ওয়েব লিংক কপি</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-start gap-2.5 rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/10 px-3.5 py-3 text-xs text-[#355952] dark:text-[#FAF6F0]/90 leading-relaxed">
              <Info className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={1.9} />
              <span>
                মোবাইল অ্যাপ একই রিং গ্রুপ ও প্রথম-উত্তর কল লকে যুক্ত থাকবে — ওয়েব বা অ্যাপ যেখান থেকেই আগে কল ধরা হোক, অন্য সবার রিং সাথে সাথে বন্ধ হয়ে যাবে এবং কে ধরেছেন তা দেখাবে।
              </span>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-1">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#2FBF71] text-[#06231E] px-5 py-2.5 text-sm font-bold hover:brightness-105 transition-all"
              >
                <MessageCircle className="h-4 w-4" strokeWidth={2.1} />
                <span>WhatsApp-এ পাঠান</span>
              </a>

              <button
                type="button"
                onClick={onClose}
                className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
