import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Battery,
  BatteryCharging,
  BatteryLow,
  Check,
  Clock,
  Copy,
  Info,
  Loader2,
  PauseCircle,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Signal,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  buildSimPairingQrPayload,
  createSimPairingCodeDoc,
  evaluateSimGatewayStatus,
  formatPairingCodeDisplay,
  formatSignalLabel,
  revokeSimPairingCodeDoc,
  SIM_PAIRING_CODE_TTL_MS,
  unpairSimGatewayDevice,
} from '../../lib/simGatewayUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type SimGatewayLinkRecord,
  type SimGatewayPointerRecord,
  type TenantRecord,
} from '../../types/xona';

interface SimGatewayStudioProps {
  tenant: TenantRecord | null;
  simGatewayPointer: SimGatewayPointerRecord | null;
  simGatewayLink: SimGatewayLinkRecord | null;
  loadingSimGateway: boolean;
  onBack: () => void;
  onOpenSip096: () => void;
}

export function SimGatewayStudio({
  tenant,
  simGatewayPointer,
  simGatewayLink,
  loadingSimGateway,
  onBack,
  onOpenSip096,
}: SimGatewayStudioProps) {
  const tenantId = tenant?.tenantId ?? '';
  const businessName = tenant?.businessName || 'Xona Business';

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAtMs, setPairingExpiresAtMs] = useState<number>(0);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [unpairModalOpen, setUnpairModalOpen] = useState(false);
  const [unpairing, setUnpairing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  // Refresh 5s clock for 90s offline threshold & 10-minute pairing countdown
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  const isPaired = Boolean(
    simGatewayPointer &&
      simGatewayPointer.status === 'active' &&
      simGatewayLink &&
      simGatewayLink.status === 'active',
  );

  const statusMeta = useMemo(
    () => evaluateSimGatewayStatus(simGatewayLink, nowTick),
    [simGatewayLink, nowTick],
  );

  // Watch active pairing code doc so UI clears immediately when claimed
  useEffect(() => {
    if (!pairingCode) return;
    const unsub = onSnapshot(
      doc(db, 'simPairingCodes', pairingCode),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as { status?: string; claimedDeviceModel?: string };
        if (data.status === 'claimed') {
          setPairingCode(null);
          setQrDataUrl(null);
          setPairingExpiresAtMs(0);
          showToast(
            data.claimedDeviceModel
              ? `${data.claimedDeviceModel} সফলভাবে যুক্ত হয়েছে`
              : 'SIM গেটওয়ে ফোন যুক্ত হয়েছে',
          );
        }
      },
      () => undefined,
    );
    return () => unsub();
  }, [pairingCode]);

  // Clear expired pairing code automatically
  const remainingCodeSec = useMemo(() => {
    if (!pairingCode || pairingExpiresAtMs <= 0) return 0;
    return Math.max(0, Math.floor((pairingExpiresAtMs - nowTick) / 1000));
  }, [nowTick, pairingCode, pairingExpiresAtMs]);

  useEffect(() => {
    if (pairingCode && pairingExpiresAtMs > 0 && nowTick >= pairingExpiresAtMs) {
      setPairingCode(null);
      setQrDataUrl(null);
      setPairingExpiresAtMs(0);
    }
  }, [nowTick, pairingCode, pairingExpiresAtMs]);

  // Generate QR code image whenever pairingCode changes
  useEffect(() => {
    let active = true;
    if (!pairingCode) {
      setQrDataUrl(null);
      return;
    }

    const payload = buildSimPairingQrPayload(pairingCode);
    void QRCode.toDataURL(payload, {
      width: 240,
      margin: 2,
      color: {
        dark: '#06231E',
        light: '#FAF6F0',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [pairingCode]);

  const handleGeneratePairingCode = async () => {
    if (!tenantId || generatingCode) return;
    setErrorMessage(null);
    setGeneratingCode(true);
    try {
      if (pairingCode) {
        await revokeSimPairingCodeDoc(db, pairingCode).catch(() => undefined);
      }
      const res = await createSimPairingCodeDoc(db, tenantId, businessName);
      setPairingCode(res.code);
      setPairingExpiresAtMs(res.expiresAtMs || Date.now() + SIM_PAIRING_CODE_TTL_MS);
      showToast('নতুন পেয়ারিং কোড তৈরি হয়েছে (১০ মিনিট মেয়াদ)');
    } catch {
      setErrorMessage('পেয়ারিং কোড তৈরি করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleCopyCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(formatPairingCodeDisplay(pairingCode));
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
      showToast('পেয়ারিং কোড কপি হয়েছে');
    } catch {
      setErrorMessage('ক্লিপবোর্ডে কপি করা যায়নি।');
    }
  };

  const handleConfirmUnpair = async () => {
    if (!tenantId || unpairing) return;
    setErrorMessage(null);
    setUnpairing(true);
    try {
      await unpairSimGatewayDevice(db, tenantId, simGatewayPointer);
      setUnpairModalOpen(false);
      showToast('ফোনটির সংযোগ বিচ্ছিন্ন করা হয়েছে');
    } catch {
      setErrorMessage('সংযোগ বিচ্ছিন্ন করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setUnpairing(false);
    }
  };

  const batteryLevel =
    typeof simGatewayLink?.batteryLevel === 'number' ? simGatewayLink.batteryLevel : null;
  const signalLevel =
    typeof simGatewayLink?.signalLevel === 'number' ? simGatewayLink.signalLevel : null;

  const formattedCountdown = `${Math.floor(remainingCodeSec / 60)}:${String(
    remainingCodeSec % 60,
  ).padStart(2, '0')}`;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
            <span>সব চ্যানেল</span>
          </button>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            নিজের SIM গেটওয়ে স্টুডিও
          </h1>
          <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
            Xona SIM Gateway Android অ্যাপ যুক্ত করে নিজের SIM নাম্বার থেকে ক্লিক-টু-কল ও মিসড কল ট্র্যাকিং চালু করুন।
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className={`h-2.5 w-2.5 rounded-full ${statusMeta.dotClass}`} />
          <span className={statusMeta.textClass}>{statusMeta.label}</span>
        </div>
      </div>

      {/* HONEST CAPABILITIES & LIMITS NOTICE */}
      <section className="rounded-[22px] border border-[#E9A426]/40 bg-[#E9A426]/10 dark:bg-[#0A2E27]/90 p-5 space-y-3">
        <div className="flex items-start gap-3">
          <Info
            className="h-5 w-5 shrink-0 text-[#9A650B] dark:text-[#E9A426] mt-0.5"
            strokeWidth={2}
          />
          <div className="space-y-1.5 text-xs sm:text-sm text-[#274640] dark:text-[#D8EBE5] leading-relaxed">
            <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
              স্পষ্ট সীমাবদ্ধতা (Android SIM নিয়ম)
            </p>
            <p>
              Android কোনো অ্যাপকে সাধারণ SIM কলের ভেতরে AI ভয়েস ঢুকাতে বা অডিও ওয়েবসাইটে স্ট্রিম করতে দেয় না। তাই এই গেটওয়ে দিয়ে{' '}
              <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                AI সরাসরি SIM নাম্বারে কথা বলতে পারবে না
              </span>
              — প্যানেল থেকে অটো-ডায়াল হবে ও মানুষ ফোনে কথা বলবে, ইনকামিং/মিসড কল রিয়েল-টাইমে প্যানেলে আসবে, এক ট্যাপে কলব্যাক করা যাবে এবং কল আউটকাম লগ হবে। একটি SIM-এ একসাথে কেবল ১টি কল করা যায়।
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-[#42665E] dark:text-[#B9CFC9]">
                ফোন নাম্বারে AI ভয়েস চাইলে 096 ব্যবহার করুন অথবা SIM থেকে 096-এ কল ফরওয়ার্ডিং দিন:
              </span>
              <button
                type="button"
                onClick={onOpenSip096}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                <span>096 IPTSP স্টুডিও দেখুন</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="বন্ধ করুন"
            className="shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {loadingSimGateway ? (
        <div className="xona-glass p-8 text-center">
          <p className="text-sm font-medium text-[#355952] dark:text-[#B9CFC9]">
            SIM গেটওয়ে তথ্য লোড হচ্ছে...
          </p>
        </div>
      ) : isPaired && simGatewayLink ? (
        /* PAIRED DEVICE STUDIO */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 cols: Device Hero + Live Telemetry */}
          <section className="lg:col-span-7 relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 p-6 sm:p-7 space-y-6 shadow-[0_24px_60px_-20px_rgba(6,35,30,0.85)]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-16 h-56 w-56 rounded-full blur-3xl opacity-35"
              style={{
                background:
                  'radial-gradient(circle, rgba(233, 164, 38, 0.55) 0%, rgba(14, 107, 92, 0.35) 55%, transparent 72%)',
              }}
            />

            {/* Header: Beacon + Device Identity */}
            <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl border border-[#E9A426]/45 bg-[#0E6B5C]/35 text-[#E9A426]">
                  <Smartphone className="h-6 w-6" strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#9ABAB2]">পেয়ার্ড Android ডিভাইস</p>
                  <h2 className="mt-0.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0] truncate">
                    {simGatewayLink.deviceModel}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#B9CFC9] xona-digits tabular-nums">
                    {simGatewayLink.operatorName || 'অপারেটর অজানা'}
                    {simGatewayLink.activeSimSlot ? ` · SIM ${toBanglaNumber(simGatewayLink.activeSimSlot)}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs font-bold shrink-0">
                {statusMeta.status === 'offline' ? (
                  <WifiOff className="h-4 w-4 text-[#E4572E]" strokeWidth={2} />
                ) : statusMeta.status === 'paused' ? (
                  <PauseCircle className="h-4 w-4 text-[#E9A426]" strokeWidth={2} />
                ) : (
                  <Wifi className="h-4 w-4 text-[#2FBF71]" strokeWidth={2} />
                )}
                <span className={statusMeta.textClass}>{statusMeta.label}</span>
              </div>
            </div>

            {/* Big SIM Number Strip */}
            <div className="relative z-10 rounded-2xl border border-[#FAF6F0]/12 bg-[#0A2E27]/85 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium text-[#9ABAB2]">সক্রিয় SIM নাম্বার</p>
                <p className="mt-1 font-mono text-2xl sm:text-3xl font-bold tracking-wide text-[#FAF6F0] tabular-nums">
                  {simGatewayLink.simNumber?.trim() || 'অ্যাপে SIM সিলেক্ট করুন'}
                </p>
              </div>
              <div className="text-right text-xs text-[#B9CFC9] space-y-0.5 tabular-nums">
                <p>সর্বশেষ হার্টবিট: {statusMeta.lastSeenAgoLabel}</p>
                <p className="text-[11px] text-[#8FB0A8]">
                  ৩০ সেকেন্ড পরপর সিঙ্ক · ৯০ সেকেন্ডে অফলাইন
                </p>
              </div>
            </div>

            {/* Live Status Detail Banner (offline/paused/busy honesty) */}
            {!statusMeta.canDial && (
              <div className="relative z-10 rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/12 px-4 py-3 flex items-start gap-2.5 text-xs text-[#FFE5A8]">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
                <span>{statusMeta.detail}</span>
              </div>
            )}

            {/* Telemetry Row: Battery · Signal · Daily Limit */}
            <div className="relative z-10 grid grid-cols-3 gap-3 pt-1">
              <div className="rounded-2xl border border-[#FAF6F0]/10 bg-[#0A2E27]/65 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[#9ABAB2]">
                  {batteryLevel !== null && batteryLevel <= 20 ? (
                    <BatteryLow className="h-3.5 w-3.5 text-[#E4572E]" strokeWidth={2} />
                  ) : batteryLevel !== null && batteryLevel >= 85 ? (
                    <BatteryCharging className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2} />
                  ) : (
                    <Battery className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                  )}
                  <span>ব্যাটারি</span>
                </div>
                <p className="mt-1.5 font-mono text-lg font-bold text-[#FAF6F0] xona-digits tabular-nums">
                  {batteryLevel !== null ? `${toBanglaNumber(batteryLevel)}%` : '—'}
                </p>
              </div>

              <div className="rounded-2xl border border-[#FAF6F0]/10 bg-[#0A2E27]/65 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[#9ABAB2]">
                  <Signal className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                  <span>সিগন্যাল</span>
                </div>
                <p className="mt-1.5 text-sm font-bold text-[#FAF6F0]">
                  {formatSignalLabel(signalLevel)}
                </p>
              </div>

              <div className="rounded-2xl border border-[#FAF6F0]/10 bg-[#0A2E27]/65 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[#9ABAB2]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2} />
                  <span>দৈনিক সীমা</span>
                </div>
                <p className="mt-1.5 font-mono text-sm font-bold text-[#FAF6F0] xona-digits tabular-nums">
                  {toBanglaNumber(simGatewayLink.dailyDialCount ?? 0)} / {toBanglaNumber(simGatewayLink.dailyDialLimit ?? 150)}
                </p>
              </div>
            </div>

            {/* Footer: Paired At + Unpair */}
            <div className="relative z-10 pt-4 border-t border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#9ABAB2]">
                <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span>যুক্ত হয়েছে: {formatBanglaDateTime(simGatewayLink.pairedAt)}</span>
              </span>

              <button
                type="button"
                onClick={() => setUnpairModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/45 px-4 py-2 text-xs font-semibold text-[#FFB09A] hover:bg-[#E4572E]/16 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>সংযোগ বিচ্ছিন্ন করুন</span>
              </button>
            </div>
          </section>

          {/* Right 5 cols: Today's SIM Counters + Live Activity */}
          <aside className="lg:col-span-5 space-y-5">
            <section className="xona-glass p-6 space-y-4">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  আজকের SIM পরিসংখ্যান
                </p>
                <h3 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  গেটওয়ে কল রিপোর্ট
                </h3>
              </div>

              <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                <div className="py-3 flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-2 text-[#274640] dark:text-[#B9CFC9]">
                    <PhoneOutgoing className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                    <span>আউটগোয়িং কল</span>
                  </span>
                  <span className="font-mono text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                    {toBanglaNumber(simGatewayLink.todayOutgoing ?? 0)}
                  </span>
                </div>

                <div className="py-3 flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-2 text-[#274640] dark:text-[#B9CFC9]">
                    <PhoneIncoming className="h-4 w-4 text-[#2FBF71]" strokeWidth={1.9} />
                    <span>ইনকামিং কল</span>
                  </span>
                  <span className="font-mono text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                    {toBanglaNumber(simGatewayLink.todayIncoming ?? 0)}
                  </span>
                </div>

                <div className="py-3 flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-2 text-[#274640] dark:text-[#B9CFC9]">
                    <PhoneMissed className="h-4 w-4 text-[#E4572E]" strokeWidth={1.9} />
                    <span>মিসড কল</span>
                  </span>
                  <span className="font-mono text-base font-bold text-[#E4572E] dark:text-[#FFB09A] xona-digits tabular-nums">
                    {toBanglaNumber(simGatewayLink.todayMissed ?? 0)}
                  </span>
                </div>
              </div>
            </section>

            <section className="xona-glass p-6 space-y-3">
              <h3 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নিরাপত্তা ও গোপনীয়তা নিশ্চিতকরণ
              </h3>
              <ul className="space-y-2 text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                <li>· শুধুমাত্র আপনার যুক্ত প্যানেল থেকে পাঠানো নাম্বারেই ডায়াল হয়।</li>
                <li>· কোনো SMS পড়া হয় না, কোনো কনট্যাক্ট আপলোড হয় না এবং কোনো কল রেকর্ড করা হয় না।</li>
                <li>· স্টাফ ডায়ালার থেকে “SIM থেকে কল” বেছে নিলে ডুপ্লিকেট কল লক স্বয়ংক্রিয়ভাবে কাজ করে।</li>
              </ul>
            </section>
          </aside>
        </div>
      ) : (
        /* UNPAIRED FLOW: GENERATE ONE-TIME CODE + QR */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 xona-glass p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C] text-[#E9A426]">
                <QrCode className="h-6 w-6" strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  Android ফোন পেয়ার করুন
                </h2>
                <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                  একবার ব্যবহারযোগ্য পেয়ারিং কোড তৈরি করুন, তারপর আপনার Android ফোনের{' '}
                  <span className="font-semibold">Xona SIM Gateway</span> অ্যাপ থেকে QR স্ক্যান করুন বা কোডটি লিখুন।
                </p>
              </div>
            </div>

            {!pairingCode ? (
              <div className="pt-2 space-y-4">
                <button
                  type="button"
                  disabled={generatingCode}
                  onClick={() => void handleGeneratePairingCode()}
                  className="xona-btn-primary px-6 py-3.5 text-sm cursor-pointer"
                >
                  {generatingCode ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>কোড তৈরি হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Smartphone className="h-4 w-4" strokeWidth={2} />
                      <span>পেয়ারিং কোড ও QR তৈরি করুন</span>
                    </>
                  )}
                </button>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  প্রতিটি কোডের মেয়াদ ১০ মিনিট এবং কেবল একটি ফোনের জন্য ব্যবহারযোগ্য।
                </p>
              </div>
            ) : (
              <div className="rounded-[22px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#06231E] text-[#FAF6F0] p-6 space-y-5">
                <div className="flex flex-col sm:flex-row items-center gap-6">
                  {/* Real QR Image */}
                  <div className="rounded-2xl bg-[#FAF6F0] p-3 shrink-0 shadow-lg">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt="Xona SIM Gateway Pairing QR"
                        className="h-44 w-44 block"
                      />
                    ) : (
                      <div className="h-44 w-44 flex items-center justify-center text-[#06231E]">
                        <Loader2 className="h-6 w-6 animate-spin" />
                      </div>
                    )}
                  </div>

                  {/* Manual 8-Char Code + Countdown */}
                  <div className="flex-1 text-center sm:text-left space-y-3 min-w-0">
                    <p className="text-xs font-semibold text-[#E9A426]">
                      একবার ব্যবহারযোগ্য পেয়ারিং কোড
                    </p>
                    <p className="font-mono text-3xl sm:text-4xl font-extrabold tracking-[0.14em] text-[#FAF6F0] tabular-nums select-all">
                      {formatPairingCodeDisplay(pairingCode)}
                    </p>
                    <p className="text-xs text-[#B9CFC9] xona-digits tabular-nums">
                      মেয়াদ বাকি: {toBanglaNumber(formattedCountdown)} · ফোন যুক্ত হলে স্ক্রিন স্বয়ংক্রিয়ভাবে আপডেট হবে
                    </p>

                    <div className="pt-2 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyCode()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#E9A426] text-[#06231E] px-4 py-2 text-xs font-bold hover:brightness-105 cursor-pointer"
                      >
                        {copiedCode ? (
                          <>
                            <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                            <span>কপি হয়েছে</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>কোড কপি করুন</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={generatingCode}
                        onClick={() => void handleGeneratePairingCode()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#FAF6F0]/20 px-4 py-2 text-xs font-semibold text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>নতুন কোড</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Right 5 cols: 3-Step Pairing Guide */}
          <aside className="lg:col-span-5 xona-glass p-6 space-y-4">
            <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              যুক্ত করার ধাপসমূহ
            </h3>
            <ol className="space-y-3.5 text-sm text-[#274640] dark:text-[#D3E3DE]">
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C] text-[#FAF6F0] text-xs font-bold">
                  ১
                </span>
                <span>ব্যবসার Android ফোনে Xona SIM Gateway APK ইনস্টল করে খুলুন।</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C] text-[#FAF6F0] text-xs font-bold">
                  ২
                </span>
                <span>অ্যাপে QR কোড স্ক্যান করুন অথবা ৮ অক্ষরের পেয়ারিং কোড লিখে আপনার ব্যবসার নাম যাচাই করুন।</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C] text-[#FAF6F0] text-xs font-bold">
                  ৩
                </span>
                <span>ফোন ও ব্যাটারি অপটিমাইজেশন অনুমতি দিন — এরপর স্টাফ ডায়ালারে “SIM থেকে কল” অপশন চালু হয়ে যাবে।</span>
              </li>
            </ol>

            <div className="pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9] flex items-center gap-2">
              <Phone className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.9} />
              <span>পেয়ার্ড ফোন ৩০ সেকেন্ড পরপর অনলাইন সিগন্যাল পাঠাবে।</span>
            </div>
          </aside>
        </div>
      )}

      {/* UNPAIR CONFIRMATION MODAL */}
      <AnimatePresence>
        {unpairModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !unpairing && setUnpairModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[22px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E4572E]/14 text-[#E4572E]">
                  <AlertTriangle className="h-5 w-5" strokeWidth={2} />
                </div>
                <div>
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    SIM গেটওয়ে সংযোগ বিচ্ছিন্ন করবেন?
                  </h3>
                  <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                    ফোনটি আনপেয়ার করলে প্যানেল থেকে “SIM থেকে কল” ও ইনকামিং মিসড কল সিঙ্ক বন্ধ হয়ে যাবে। পরে আবার নতুন কোড দিয়ে যুক্ত করতে পারবেন।
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={unpairing}
                  onClick={() => setUnpairModalOpen(false)}
                  className="rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 px-4 py-2 text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={unpairing}
                  onClick={() => void handleConfirmUnpair()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] px-5 py-2 text-xs font-bold text-[#FAF6F0] hover:brightness-110 cursor-pointer disabled:opacity-60"
                >
                  {unpairing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>বিচ্ছিন্ন হচ্ছে...</span>
                    </>
                  ) : (
                    <span>সংযোগ বিচ্ছিন্ন করুন</span>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Local Studio Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            role="status"
            className="fixed bottom-20 lg:bottom-6 right-6 z-50 rounded-full border border-[#E9A426]/50 bg-[#06231E] text-[#FAF6F0] px-5 py-2.5 text-xs sm:text-sm font-semibold shadow-xl"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
