import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  Download,
  Globe,
  Headphones,
  KeyRound,
  Loader2,
  MessageCircle,
  Palette,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  SearchCheck,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { doc, updateDoc, writeBatch } from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  buildPublicWidgetPayload,
  DEFAULT_WIDGET_SETTINGS,
  generateWidgetKey,
  maskWidgetKey,
  normalizeWidgetSettings,
} from '../../lib/publicWidgetSync';
import { evaluateSimGatewayStatus } from '../../lib/simGatewayUtils';
import { resolveEffectiveDurationCapSeconds } from '../../lib/securityUtils';
import type {
  SimGatewayLinkRecord,
  SimGatewayPointerRecord,
  SipSettingsRecord,
  TenantRecord,
  WidgetColorOption,
  WidgetPositionOption,
} from '../../types/xona';
import { CallStage } from '../call/CallStage';
import { SelfServiceSetupWizard } from './SelfServiceSetupWizard';
import { SimGatewayStudio } from './SimGatewayStudio';
import { Sip096SetupStudio } from './Sip096SetupStudio';

type NumbersSubtab = 'list' | 'widget' | '096' | 'sim' | 'whatsapp';

interface WidgetSetupStudioProps {
  tenant: TenantRecord | null;
  initialOpenStudio?: boolean;
  urlSubtab?: string;
  onSelectSubtab?: (subtab?: NumbersSubtab) => void;
  sipSettings?: SipSettingsRecord | null;
  loadingSip?: boolean;
  simGatewayPointer?: SimGatewayPointerRecord | null;
  simGatewayLink?: SimGatewayLinkRecord | null;
  loadingSimGateway?: boolean;
}

const COLOR_OPTIONS: {
  id: WidgetColorOption;
  label: string;
  swatchBg: string;
  buttonClasses: string;
}[] = [
  {
    id: 'teal',
    label: 'ডিপ টিল',
    swatchBg: 'bg-[#0E6B5C]',
    buttonClasses:
      'bg-[#0E6B5C] text-[#FAF6F0] shadow-[0_12px_28px_-6px_rgba(14,107,92,0.75)]',
  },
  {
    id: 'marigold',
    label: 'মেরিগোল্ড',
    swatchBg: 'bg-[#E9A426]',
    buttonClasses:
      'bg-[#E9A426] text-[#06231E] shadow-[0_12px_28px_-6px_rgba(233,164,38,0.75)]',
  },
  {
    id: 'dark',
    label: 'ডার্ক টিল',
    swatchBg: 'bg-[#06231E]',
    buttonClasses:
      'bg-[#06231E] text-[#E9A426] border border-[#E9A426]/55 shadow-[0_12px_28px_-6px_rgba(6,35,30,0.85)]',
  },
];

const POSITION_OPTIONS: { id: WidgetPositionOption; label: string }[] = [
  { id: 'bottom-right', label: 'নিচে ডানে' },
  { id: 'bottom-left', label: 'নিচে বামে' },
];

export function WidgetSetupStudio({
  tenant,
  initialOpenStudio = false,
  urlSubtab,
  onSelectSubtab,
  sipSettings = null,
  loadingSip = false,
  simGatewayPointer = null,
  simGatewayLink = null,
  loadingSimGateway = false,
}: WidgetSetupStudioProps) {
  const { workerUrl, siteName, settingsLoaded } = useSiteSettings();
  const cleanWorkerUrl = (workerUrl || '').trim().replace(/\/+$/, '');
  const [localChannelView, setLocalChannelView] = useState<
    'list' | 'widget' | 'sip096' | 'sim' | 'whatsapp'
  >(initialOpenStudio ? 'widget' : 'list');

  const channelView: 'list' | 'widget' | 'sip096' | 'sim' | 'whatsapp' = onSelectSubtab
    ? urlSubtab === 'widget'
      ? 'widget'
      : urlSubtab === '096' || urlSubtab === 'sip096'
        ? 'sip096'
        : urlSubtab === 'sim'
          ? 'sim'
          : urlSubtab === 'whatsapp'
            ? 'whatsapp'
            : initialOpenStudio
              ? 'widget'
              : 'list'
    : localChannelView;

  const setChannelView = (next: 'list' | 'widget' | 'sip096' | 'sim' | 'whatsapp') => {
    if (onSelectSubtab) {
      if (next === 'list') {
        onSelectSubtab(undefined);
      } else if (next === 'sip096') {
        onSelectSubtab('096');
      } else {
        onSelectSubtab(next);
      }
    } else {
      setLocalChannelView(next);
    }
  };

  const savedWidgetKey = tenant?.widgetKey ?? '';
  const savedOrigins = tenant?.allowedOrigins ?? [];
  const savedAppearance = normalizeWidgetSettings(tenant?.widgetSettings);

  // Local appearance draft synced from real saved values
  const [color, setColor] = useState<WidgetColorOption>(savedAppearance.color);
  const [position, setPosition] = useState<WidgetPositionOption>(savedAppearance.position);
  const [welcomeText, setWelcomeText] = useState<string>(
    tenant?.widgetSettings?.welcomeText ?? DEFAULT_WIDGET_SETTINGS.welcomeText,
  );

  // Origin editor
  const [originInput, setOriginInput] = useState('');
  const [originError, setOriginError] = useState<string | null>(null);
  const [savingOrigin, setSavingOrigin] = useState(false);
  const [originToRemove, setOriginToRemove] = useState<string | null>(null);

  // Key actions
  const [generatingKey, setGeneratingKey] = useState(false);
  const [confirmRegenerateOpen, setConfirmRegenerateOpen] = useState(false);

  // Appearance save
  const [savingAppearance, setSavingAppearance] = useState(false);

  // Copy states
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);

  // Live preview test call modal
  const [previewCallOpen, setPreviewCallOpen] = useState(false);

  // Platform guide tab + Install checker + QR Code state
  const [installPlatform, setInstallPlatform] = useState<'html' | 'wordpress' | 'shopify'>('html');
  const [checkUrlInput, setCheckUrlInput] = useState('');
  const [checkingInstall, setCheckingInstall] = useState(false);
  const [installCheckResult, setInstallCheckResult] = useState<{
    ok: boolean;
    state?: 'verified' | 'key_mismatch' | 'not_found' | 'cors_manual' | 'error';
    detected?: boolean;
    keyMatchesExpected?: boolean;
    foundKeys?: string[];
    hasWidgetScript?: boolean;
    hasWidgetIframeLink?: boolean;
    finalUrl?: string;
    httpStatus?: number;
    checkedAtLabel?: string;
    via?: string;
    message?: string;
    error?: string;
  } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [waPhoneInput, setWaPhoneInput] = useState('');
  const [waGreetingInput, setWaGreetingInput] = useState('');
  const [waQrDataUrl, setWaQrDataUrl] = useState('');
  const [copiedWaLink, setCopiedWaLink] = useState(false);

  // Feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const savedColor = tenant?.widgetSettings?.color;
  const savedPosition = tenant?.widgetSettings?.position;
  const savedWelcome = tenant?.widgetSettings?.welcomeText;

  useEffect(() => {
    if (savedColor === 'teal' || savedColor === 'marigold' || savedColor === 'dark') {
      setColor(savedColor);
    }
    if (savedPosition === 'bottom-right' || savedPosition === 'bottom-left') {
      setPosition(savedPosition);
    }
    if (typeof savedWelcome === 'string') {
      setWelcomeText(savedWelcome);
    }
  }, [savedColor, savedPosition, savedWelcome]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const copyText = async (text: string, which: 'key' | 'embed') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'key') {
        setCopiedKey(true);
        window.setTimeout(() => setCopiedKey(false), 2000);
      } else {
        setCopiedEmbed(true);
        window.setTimeout(() => setCopiedEmbed(false), 2000);
      }
      showToast('কপি হয়েছে');
    } catch {
      setErrorBanner('ক্লিপবোর্ডে কপি করা যায়নি। ম্যানুয়ালি সিলেক্ট করে কপি করুন।');
    }
  };

  const handleGenerateOrRegenerateKey = async () => {
    if (!tenant?.tenantId) return;
    setErrorBanner(null);
    setGeneratingKey(true);
    try {
      const newKey = generateWidgetKey();
      const oldKey = tenant.widgetKey;
      const websiteConnected = savedOrigins.length > 0;

      const batch = writeBatch(db);
      batch.update(doc(db, 'tenants', tenant.tenantId), {
        widgetKey: newKey,
        'setup.websiteConnected': websiteConnected,
        ...(tenant.widgetSettings
          ? {}
          : {
              widgetSettings: {
                color,
                position,
                welcomeText: welcomeText.trim().slice(0, 160),
              },
            }),
      });

      if (oldKey && oldKey !== newKey) {
        batch.delete(doc(db, 'publicWidgets', oldKey));
      }

      batch.set(
        doc(db, 'publicWidgets', newKey),
        buildPublicWidgetPayload(tenant, newKey, {
          widgetSettings: {
            color,
            position,
            welcomeText: welcomeText.trim().slice(0, 160),
          },
        }),
      );

      await batch.commit();
      setConfirmRegenerateOpen(false);
      showToast(oldKey ? 'নতুন উইজেট key তৈরি হয়েছে' : 'উইজেট চালু হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('উইজেট key তৈরি করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setGeneratingKey(false);
    }
  };

  const handleAddOrigin = async (e: React.FormEvent) => {
    e.preventDefault();
    setOriginError(null);
    setErrorBanner(null);

    if (!tenant?.tenantId) return;
    const raw = originInput.trim();
    if (!raw) {
      setOriginError('একটি https:// ওয়েবসাইট অরিজিন লিখুন।');
      return;
    }

    if (!raw.startsWith('https://')) {
      setOriginError('অবশ্যই https:// দিয়ে শুরু হতে হবে (যেমন: https://yourshop.com.bd)।');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      setOriginError('সঠিক https:// অরিজিন লিখুন (যেমন: https://yourshop.com.bd)।');
      return;
    }

    if (parsed.protocol !== 'https:' || !parsed.hostname || !parsed.hostname.includes('.')) {
      setOriginError('সঠিক ডোমেইনসহ https:// অরিজিন লিখুন।');
      return;
    }

    // Reject path, query string, or hash
    const hasPath = parsed.pathname !== '/' && parsed.pathname !== '';
    const hadTrailingSlashOnly = raw.endsWith('/') && !hasPath;
    if (hasPath || parsed.search || parsed.hash || hadTrailingSlashOnly) {
      setOriginError('শুধু মূল অরিজিন দিন, কোনো পাথ বা স্ল্যাশ নয় (যেমন: https://yourshop.com.bd)।');
      return;
    }

    const normalized = parsed.origin;
    if (savedOrigins.includes(normalized)) {
      setOriginError('এই ওয়েবসাইটটি আগেই তালিকায় আছে।');
      return;
    }

    if (savedOrigins.length >= 30) {
      setOriginError('সর্বোচ্চ ৩০টি ওয়েবসাইট যোগ করা যাবে।');
      return;
    }

    setSavingOrigin(true);
    try {
      const nextOrigins = [...savedOrigins, normalized];
      const websiteConnected = Boolean(savedWidgetKey && nextOrigins.length > 0);
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        allowedOrigins: nextOrigins,
        'setup.websiteConnected': websiteConnected,
      });
      setOriginInput('');
      showToast('ওয়েবসাইট যোগ হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setOriginError('ওয়েবসাইট সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingOrigin(false);
    }
  };

  const handleConfirmRemoveOrigin = async () => {
    if (!tenant?.tenantId || !originToRemove) return;
    setSavingOrigin(true);
    setErrorBanner(null);
    try {
      const nextOrigins = savedOrigins.filter((item) => item !== originToRemove);
      const websiteConnected = Boolean(savedWidgetKey && nextOrigins.length > 0);
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        allowedOrigins: nextOrigins,
        'setup.websiteConnected': websiteConnected,
      });
      setOriginToRemove(null);
      showToast('ওয়েবসাইট সরানো হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('ওয়েবসাইট সরানো যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingOrigin(false);
    }
  };

  const handleSaveAppearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant?.tenantId) return;
    setErrorBanner(null);
    setSavingAppearance(true);

    const nextSettings = {
      color,
      position,
      welcomeText: welcomeText.trim().slice(0, 160),
    };

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tenants', tenant.tenantId), {
        widgetSettings: nextSettings,
      });
      if (savedWidgetKey) {
        batch.set(
          doc(db, 'publicWidgets', savedWidgetKey),
          buildPublicWidgetPayload(tenant, savedWidgetKey, {
            widgetSettings: nextSettings,
          }),
        );
      }
      await batch.commit();
      showToast('উইজেট ডিজাইন সেভ হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('উইজেট সেটিংস সেভ করা যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingAppearance(false);
    }
  };

  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const embedCode = savedWidgetKey
    ? `<script src="${appOrigin}/widget.js" data-xona-key="${savedWidgetKey}" async></script>`
    : '';
  const widgetDirectUrl = savedWidgetKey ? `${appOrigin}/widget?key=${savedWidgetKey}` : '';

  const activeColorMeta =
    COLOR_OPTIONS.find((opt) => opt.id === color) ?? COLOR_OPTIONS[0];

  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;

  useEffect(() => {
    if (!checkUrlInput && savedOrigins.length > 0) {
      setCheckUrlInput(savedOrigins[0]);
    }
  }, [savedOrigins, checkUrlInput]);

  useEffect(() => {
    if (!widgetDirectUrl) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(widgetDirectUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#06231E', light: '#FAF6F0' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [widgetDirectUrl]);

  const cleanWaDigits = waPhoneInput.replace(/[^\d]/g, '');
  const normalizedWaPhone = cleanWaDigits.startsWith('880')
    ? cleanWaDigits
    : cleanWaDigits.startsWith('01')
      ? `88${cleanWaDigits}`
      : cleanWaDigits;
  const waShareUrl =
    normalizedWaPhone.length >= 10
      ? `https://wa.me/${normalizedWaPhone}${waGreetingInput.trim() ? `?text=${encodeURIComponent(waGreetingInput.trim())}` : ''}`
      : '';

  useEffect(() => {
    if (!waShareUrl) {
      setWaQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(waShareUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#06231E', light: '#FAF6F0' },
    })
      .then((url) => {
        if (active) setWaQrDataUrl(url);
      })
      .catch(() => {
        if (active) setWaQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [waShareUrl]);

  const handleRunInstallCheck = async (overrideUrl?: string, expectedOverride?: string) => {
    const rawTarget = (overrideUrl ?? checkUrlInput).trim();
    const expectedKey = (expectedOverride ?? savedWidgetKey).trim();
    const checkedAtLabel = new Intl.DateTimeFormat('bn-BD', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());

    if (!rawTarget) {
      setInstallCheckResult({
        ok: false,
        state: 'error',
        checkedAtLabel,
        error: 'যাচাই করতে আপনার ওয়েবসাইটের পূর্ণ https:// ঠিকানা দিন।',
      });
      return;
    }

    const isRelative = rawTarget.startsWith('/');
    if (!isRelative && !rawTarget.startsWith('https://') && !rawTarget.startsWith('http://')) {
      setInstallCheckResult({
        ok: false,
        state: 'error',
        checkedAtLabel,
        error: 'সঠিক URL লিখুন (যেমন: https://yourshop.com.bd)।',
      });
      return;
    }

    setCheckingInstall(true);
    setInstallCheckResult(null);

    const inspectHtml = (html: string, finalUrl: string, httpStatus: number, via: string) => {
      const hasWidgetScript = /widget\.js/i.test(html);
      const hasWidgetIframeLink = /\/widget\?key=/i.test(html);
      const keyMatches = new Set<string>();
      const attrRegex = /data-xona-key=["']([^"']+)["']/gi;
      let match: RegExpExecArray | null = attrRegex.exec(html);
      while (match) {
        if (match[1]?.trim()) keyMatches.add(match[1].trim());
        match = attrRegex.exec(html);
      }
      const queryRegex = /\/widget\?key=([a-zA-Z0-9_-]+)/gi;
      let qMatch: RegExpExecArray | null = queryRegex.exec(html);
      while (qMatch) {
        if (qMatch[1]?.trim()) keyMatches.add(qMatch[1].trim());
        qMatch = queryRegex.exec(html);
      }
      const foundKeys = Array.from(keyMatches);
      const detected = hasWidgetScript || hasWidgetIframeLink || foundKeys.length > 0;
      const keyMatchesExpected = expectedKey
        ? foundKeys.includes(expectedKey)
        : detected;

      if (detected && keyMatchesExpected) {
        setInstallCheckResult({
          ok: true,
          state: 'verified',
          detected: true,
          keyMatchesExpected: true,
          foundKeys,
          hasWidgetScript,
          hasWidgetIframeLink,
          finalUrl,
          httpStatus,
          checkedAtLabel,
          via,
          message: 'যাচাই সফল! আপনার ওয়েবসাইটে উইজেট স্ক্রিপ্ট ও সঠিক Key শনাক্ত হয়েছে।',
        });
      } else if (detected) {
        setInstallCheckResult({
          ok: true,
          state: 'key_mismatch',
          detected: true,
          keyMatchesExpected: false,
          foundKeys,
          hasWidgetScript,
          hasWidgetIframeLink,
          finalUrl,
          httpStatus,
          checkedAtLabel,
          via,
          message: 'উইজেট স্ক্রিপ্ট পাওয়া গেছে, তবে আপনার বর্তমান উইজেট Key-এর সাথে মেলেনি।',
        });
      } else {
        setInstallCheckResult({
          ok: true,
          state: 'not_found',
          detected: false,
          keyMatchesExpected: false,
          foundKeys: [],
          hasWidgetScript: false,
          hasWidgetIframeLink: false,
          finalUrl,
          httpStatus,
          checkedAtLabel,
          via,
          message: 'পেজটি পড়া গেছে, তবে Xona উইজেট স্ক্রিপ্ট বা লিংক এখনো বসানো হয়নি।',
        });
      }
    };

    try {
      // 1) Try Worker install checker if configured (works on static Firebase Hosting)
      const endpointsToTry: { url: string; via: string }[] = [];
      if (cleanWorkerUrl && !isRelative) {
        endpointsToTry.push({ url: `${cleanWorkerUrl}/check-widget`, via: 'এক্সটার্নাল স্ক্যানার' });
      }
      endpointsToTry.push({ url: '/api/check-widget', via: 'সার্ভার স্ক্যানার' });

      for (const ep of endpointsToTry) {
        try {
          const response = await fetch(ep.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: rawTarget,
              expectedWidgetKey: expectedKey,
            }),
          });
          const ct = response.headers.get('content-type') || '';
          if (response.ok && ct.includes('application/json')) {
            const data = (await response.json()) as {
              ok: boolean;
              detected?: boolean;
              keyMatchesExpected?: boolean;
              foundKeys?: string[];
              hasWidgetScript?: boolean;
              hasWidgetIframeLink?: boolean;
              finalUrl?: string;
              httpStatus?: number;
              message?: string;
              error?: string;
            };
            const state =
              data.ok && data.detected && data.keyMatchesExpected
                ? 'verified'
                : data.ok && data.detected
                  ? 'key_mismatch'
                  : data.ok
                    ? 'not_found'
                    : 'error';
            setInstallCheckResult({
              ...data,
              state,
              checkedAtLabel,
              via: ep.via,
            });
            return;
          }
        } catch {
          // Try next verification method
        }
      }

      // 2) Direct browser HTML fetch (works for same-origin /widget-test.html and CORS-enabled sites)
      try {
        const directRes = await fetch(rawTarget, { method: 'GET' });
        const html = await directRes.text();
        inspectHtml(html, directRes.url || rawTarget, directRes.status, 'সরাসরি পেজ স্ক্যান');
        return;
      } catch {
        // 3) Honest CORS / firewall state with manual verification instructions
        setInstallCheckResult({
          ok: false,
          state: 'cors_manual',
          finalUrl: rawTarget,
          checkedAtLabel,
          via: 'ব্রাউজার যাচাই',
          message:
            'টার্গেট ওয়েবসাইটের CORS বা ফায়ারওয়ালের কারণে ব্রাউজার থেকে সরাসরি HTML পড়া যায়নি।',
          error: expectedKey
            ? `ম্যানুয়াল যাচাই: আপনার ওয়েবসাইট খুলে View Source (Ctrl+U) চাপুন এবং “${expectedKey}” খুঁজুন, অথবা নিচে ডানে/বামে Xona কল বাটন দেখা যাচ্ছে কি না নিশ্চিত করুন।`
            : 'ম্যানুয়াল যাচাই: আপনার ওয়েবসাইট খুলে View Source-এ widget.js স্ক্রিপ্টটি আছে কি না দেখুন।',
        });
      }
    } finally {
      setCheckingInstall(false);
    }
  };

  const handleDownloadQrPng = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `xona-call-qr-${savedWidgetKey || 'widget'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('QR কোড ডাউনলোড হয়েছে');
  };

  const handleDownloadCounterCardPng = () => {
    if (!qrDataUrl) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 920;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#06231E';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.strokeStyle = '#E9A426';
      ctx.lineWidth = 6;
      ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

      ctx.fillStyle = '#E9A426';
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(siteName, canvas.width / 2, 98);

      ctx.fillStyle = '#FAF6F0';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText(businessName.slice(0, 30), canvas.width / 2, 162);

      ctx.fillStyle = '#FAF6F0';
      ctx.fillRect(160, 215, 400, 400);
      ctx.drawImage(img, 180, 235, 360, 360);

      ctx.fillStyle = '#FAF6F0';
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('স্ক্যান করে সরাসরি কথা বলুন', canvas.width / 2, 685);

      ctx.fillStyle = '#B9CFC9';
      ctx.font = '20px sans-serif';
      ctx.fillText('ফোনের ক্যামেরা দিয়ে QR স্ক্যান করলেই কল শুরু হবে', canvas.width / 2, 735);

      const cardUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = cardUrl;
      link.download = `xona-counter-card-${savedWidgetKey || 'qr'}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('কাউন্টার কার্ড PNG ডাউনলোড হয়েছে');
    };
    img.src = qrDataUrl;
  };

  /* VIEW 1: Three Channel Option Cards (উইজেট active + 096 IPTSP Studio + নিজের SIM Gateway Studio) */
  if (channelView === 'sip096') {
    return (
      <Sip096SetupStudio
        tenant={tenant}
        sipSettings={sipSettings}
        loadingSip={loadingSip}
        onBack={() => setChannelView('list')}
      />
    );
  }

  if (channelView === 'sim') {
    return (
      <SimGatewayStudio
        tenant={tenant}
        simGatewayPointer={simGatewayPointer}
        simGatewayLink={simGatewayLink}
        loadingSimGateway={loadingSimGateway}
        onBack={() => setChannelView('list')}
        onOpenSip096={() => setChannelView('sip096')}
      />
    );
  }

  if (channelView === 'whatsapp') {
    return (
      <div className="space-y-6">
        <div>
          <button
            type="button"
            onClick={() => setChannelView('list')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
            <span>সব চ্যানেল</span>
          </button>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            WhatsApp লিংক ও QR কোড
          </h1>
          <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
            কাস্টমার এক ক্লিকে আপনার WhatsApp-এ মেসেজ করতে পারবেন। এটি একটি ডাইরেক্ট লিংক ও QR টুল — স্বয়ংক্রিয় AI চ্যাট বট নয়।
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 xona-glass p-6 space-y-4">
            <div>
              <label
                htmlFor="wa-channel-phone"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                WhatsApp নম্বর *
              </label>
              <input
                id="wa-channel-phone"
                type="tel"
                value={waPhoneInput}
                onChange={(e) => setWaPhoneInput(e.target.value)}
                placeholder="যেমন: 017XXXXXXXX"
                className="xona-input font-mono text-sm placeholder:italic"
              />
              <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                বাংলাদেশি ১১ সংখ্যার নম্বর লিখলে স্বয়ংক্রিয়ভাবে ৮৮০ কোড যুক্ত হবে।
              </p>
            </div>

            <div>
              <label
                htmlFor="wa-channel-greeting"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                স্বাগতম বার্তা (ঐচ্ছিক)
              </label>
              <textarea
                id="wa-channel-greeting"
                rows={3}
                maxLength={240}
                value={waGreetingInput}
                onChange={(e) => setWaGreetingInput(e.target.value)}
                placeholder="যেমন: আসসালামু আলাইকুম, আমি একটি পণ্য সম্পর্কে জানতে চাই।"
                className="xona-input text-sm placeholder:italic"
              />
            </div>

            {waShareUrl ? (
              <div className="space-y-3 pt-2">
                <div className="rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/70 px-3.5 py-2.5 text-xs font-mono break-all text-[#06231E] dark:text-[#E9A426]">
                  {waShareUrl}
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(waShareUrl).then(() => {
                        setCopiedWaLink(true);
                        window.setTimeout(() => setCopiedWaLink(false), 2000);
                        showToast('WhatsApp লিংক কপি হয়েছে');
                      });
                    }}
                    className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
                  >
                    {copiedWaLink ? (
                      <>
                        <Check className="h-4 w-4" strokeWidth={2.4} />
                        <span>কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" strokeWidth={2} />
                        <span>লিংক কপি করুন</span>
                      </>
                    )}
                  </button>
                  {waQrDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        const a = document.createElement('a');
                        a.href = waQrDataUrl;
                        a.download = `whatsapp-qr-${normalizedWaPhone}.png`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        showToast('WhatsApp QR ডাউনলোড হয়েছে');
                      }}
                      className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
                    >
                      <Download className="h-4 w-4" strokeWidth={2} />
                      <span>QR PNG ডাউনলোড</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#9A650B] dark:text-[#F6CB73]">
                সঠিক WhatsApp নম্বর লিখলে লিংক ও QR কোড সাথে সাথে তৈরি হবে।
              </p>
            )}
          </section>

          <aside className="lg:col-span-5 xona-glass p-6 flex flex-col items-center text-center space-y-4">
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              QR প্রিভিউ
            </h2>
            <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] p-4">
              {waQrDataUrl ? (
                <img src={waQrDataUrl} alt="WhatsApp QR কোড" className="h-44 w-44 object-contain" />
              ) : (
                <div className="h-44 w-44 flex flex-col items-center justify-center gap-2 text-xs text-[#4C7169]">
                  <QrCode className="h-8 w-8 opacity-40" strokeWidth={1.6} />
                  <span>নম্বর দিলে QR দেখাবে</span>
                </div>
              )}
            </div>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              দোকানের কাউন্টার, ভিজিটিং কার্ড বা Facebook পেজে এই QR ও লিংক ব্যবহার করতে পারবেন।
            </p>
          </aside>
        </div>
      </div>
    );
  }

  if (channelView === 'list') {
    const websiteReady = Boolean(savedWidgetKey && savedOrigins.length > 0);
    const sipConfigured = Boolean(sipSettings?.sipNumber?.trim() && sipSettings?.wssUrl?.trim());
    const sipSavedWithoutWss = Boolean(sipSettings?.sipNumber?.trim() && !sipSettings?.wssUrl?.trim());
    const simStatus = evaluateSimGatewayStatus(simGatewayLink);
    const simPaired = Boolean(
      simGatewayPointer?.status === 'active' && simGatewayLink?.status === 'active',
    );

    return (
      <section className="space-y-8">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
            <Headphones className="h-4 w-4" strokeWidth={1.8} />
            <span className="text-xs font-semibold">কল চ্যানেল</span>
          </div>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            কল চ্যানেল সেটআপ
          </h1>
          <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
            ওয়েবসাইট কল উইজেট, 096 IPTSP নাম্বার, নিজের SIM গেটওয়ে এবং WhatsApp লিংক এখান থেকে পরিচালনা করুন।
          </p>
        </div>

        <SelfServiceSetupWizard
          tenant={tenant}
          sipSettings={sipSettings}
          simPaired={simPaired}
          onOpenWidget={() => setChannelView('widget')}
          onOpenSip096={() => setChannelView('sip096')}
          onOpenSim={() => setChannelView('sim')}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
          {/* Card 1: ওয়েবসাইট কল উইজেট (LIVE & INTERACTIVE) */}
          <button
            type="button"
            onClick={() => setChannelView('widget')}
            className="text-left xona-glass-elevated xona-card-lift p-6 sm:p-7 flex flex-col justify-between min-h-[260px] cursor-pointer group"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9A426] text-[#06231E] shadow-[0_10px_24px_-6px_rgba(233,164,38,0.65)]">
                  <Globe className="h-6 w-6" strokeWidth={1.9} />
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2FBF71]">
                  <span className="h-2 w-2 rounded-full bg-[#2FBF71]" />
                  <span>{websiteReady ? 'সংযুক্ত আছে' : 'চালু করুন'}</span>
                </span>
              </div>

              <h2 className="mt-6 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ওয়েবসাইট কল উইজেট
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                এক লাইনের কোড বসিয়ে আপনার ওয়েবসাইটের ভিজিটরদের জন্য সরাসরি ব্রাউজার AI কল চালু করুন।
              </p>
            </div>

            <div className="mt-6 pt-4 border-t border-[#E9A426]/25 flex items-center justify-between text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <span>{savedWidgetKey ? 'উইজেট স্টুডিও খুলুন' : 'উইজেট সেটআপ করুন'}</span>
              <ArrowUpRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                strokeWidth={2.2}
              />
            </div>
          </button>

          {/* Card 2: 096 IPTSP নাম্বার স্টুডিও (LIVE & INTERACTIVE) */}
          <button
            type="button"
            onClick={() => setChannelView('sip096')}
            className="text-left xona-glass-elevated xona-card-lift p-6 sm:p-7 flex flex-col justify-between min-h-[260px] cursor-pointer group"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] shadow-[0_10px_24px_-6px_rgba(14,107,92,0.65)]">
                  <Phone className="h-5 w-5" strokeWidth={1.9} />
                </div>

                {sipConfigured ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2FBF71]">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        sipSettings?.lastTestOk === false
                          ? 'bg-[#E4572E]'
                          : sipSettings?.lastTestOk === true
                            ? 'bg-[#2FBF71]'
                            : 'bg-[#E9A426]'
                      }`}
                    />
                    <span className="font-mono">{sipSettings?.sipNumber}</span>
                  </span>
                ) : sipSavedWithoutWss ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E9A426]">
                    <span className="h-2 w-2 rounded-full bg-[#E9A426]" />
                    <span>WSS বাকি</span>
                  </span>
                ) : (
                  <span className="font-wordmark text-lg font-extrabold tracking-tight text-[#0E6B5C] dark:text-[#E9A426]">
                    096
                  </span>
                )}
              </div>
              <h2 className="mt-6 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                096 IPTSP নাম্বার
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                আপনার NID বা ট্রেড লাইসেন্সে নেওয়া 096 নাম্বারের SIP ও WebSocket তথ্য যুক্ত করে প্যানেল থেকে কল করুন।
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#E9A426]/25 flex items-center justify-between text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <span>{sipSettings ? '096 স্টুডিও খুলুন' : '096 নাম্বার সেটআপ করুন'}</span>
              <ArrowUpRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                strokeWidth={2.2}
              />
            </div>
          </button>

          {/* Card 3: নিজের SIM গেটওয়ে (LIVE & INTERACTIVE) */}
          <button
            type="button"
            onClick={() => setChannelView('sim')}
            className="text-left xona-glass-elevated xona-card-lift p-6 sm:p-7 flex flex-col justify-between min-h-[260px] cursor-pointer group"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C]/14 text-[#0E6B5C] dark:bg-[#0E6B5C]/40 dark:text-[#E9A426]">
                  <Smartphone className="h-5 w-5" strokeWidth={1.9} />
                </div>
                {simPaired ? (
                  <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${simStatus.textClass}`}>
                    <span className={`h-2 w-2 rounded-full ${simStatus.dotClass}`} />
                    <span>{simStatus.label}</span>
                  </span>
                ) : (
                  <span className="font-wordmark text-lg font-extrabold tracking-tight text-[#0E6B5C] dark:text-[#E9A426]">
                    SIM
                  </span>
                )}
              </div>
              <h2 className="mt-6 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নিজের SIM
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                {simPaired
                  ? `${simGatewayLink?.deviceModel || 'Android ফোন'}${simGatewayLink?.simNumber ? ` · ${simGatewayLink.simNumber}` : ''} — প্যানেল থেকে অটো-ডায়াল ও মিসড কল সিঙ্ক।`
                  : 'নিজের Android ফোনের SIM যুক্ত করে প্যানেল থেকে ক্লিক-টু-কল ও মিসড কল কলব্যাক টিকেট চালু করুন (মানুষ ফোনে কথা বলবে)।'}
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#E9A426]/25 flex items-center justify-between text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <span>{simPaired ? 'SIM গেটওয়ে দেখুন' : 'ফোন পেয়ার করুন'}</span>
              <ArrowUpRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                strokeWidth={2.2}
              />
            </div>
          </button>

          {/* Card 4: WhatsApp লিংক ও QR */}
          <button
            type="button"
            onClick={() => setChannelView('whatsapp')}
            className="text-left xona-glass-elevated xona-card-lift p-6 sm:p-7 flex flex-col justify-between min-h-[260px] cursor-pointer group"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#25D366]/18 text-[#15803D] dark:text-[#6EE7A8]">
                  <MessageCircle className="h-5 w-5" strokeWidth={1.9} />
                </div>
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  লিংক ও QR
                </span>
              </div>
              <h2 className="mt-6 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                WhatsApp চ্যানেল
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                কাস্টমারদের জন্য স্বাগতম বার্তাসহ ডাইরেক্ট WhatsApp লিংক ও প্রিন্টযোগ্য QR কোড তৈরি করুন।
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-[#E9A426]/25 flex items-center justify-between text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <span>লিংক ও QR তৈরি করুন</span>
              <ArrowUpRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                strokeWidth={2.2}
              />
            </div>
          </button>
        </div>
      </section>
    );
  }

  /* VIEW 2: WIDGET SETUP STUDIO WITH LIVE PHONE PREVIEW */
  return (
    <div className="space-y-6">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => setChannelView('list')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
            <span>সব চ্যানেল</span>
          </button>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            ওয়েবসাইট কল উইজেট স্টুডিও
          </h1>
          <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
            উইজেট key তৈরি করুন, অনুমোদিত ওয়েবসাইট যোগ করুন এবং লাইভ প্রিভিউতে টেস্ট করুন।
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold">
          {tenant?.setup?.websiteConnected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2FBF71]/35 bg-[#2FBF71]/12 px-3.5 py-1.5 text-[#1D884F] dark:text-[#7CE8AB]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
              <span>ওয়েবসাইট সংযুক্ত</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9A426]/40 bg-[#E9A426]/12 px-3.5 py-1.5 text-[#9A650B] dark:text-[#E9A426]">
              <span>key ও ওয়েবসাইট যোগ করুন</span>
            </span>
          )}
        </div>
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="বন্ধ করুন"
            className="shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* 2-Column Studio Grid: Controls Left (7 cols) + Sticky Live Phone Preview Right (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          {/* BLOCK 1: WIDGET KEY */}
          <section className="xona-glass p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <KeyRound className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  উইজেট Key
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  এই key দিয়ে আপনার ওয়েবসাইটের কলগুলো চেনা হবে।
                </p>
              </div>
            </div>

            {!savedWidgetKey ? (
              <div className="pt-2">
                <button
                  type="button"
                  disabled={generatingKey}
                  onClick={() => void handleGenerateOrRegenerateKey()}
                  className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
                >
                  {generatingKey ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>চালু হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" strokeWidth={2} />
                      <span>উইজেট চালু করুন</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/70 px-4 py-3">
                  <span className="font-mono text-sm font-semibold tracking-wide text-[#06231E] dark:text-[#E9A426]">
                    {maskWidgetKey(savedWidgetKey)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(savedWidgetKey, 'key')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 px-3.5 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
                  >
                    {copiedKey ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.3} />
                        <span>কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                        <span>কপি করুন</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={generatingKey}
                    onClick={() => setConfirmRegenerateOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#E4572E] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>নতুন key বানান</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* BLOCK 2: ALLOWED ORIGINS */}
          <section className="xona-glass p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অনুমোদিত ওয়েবসাইট
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  শুধু এই ওয়েবসাইটগুলো থেকেই কল আসতে পারবে।
                </p>
              </div>
            </div>

            <form onSubmit={handleAddOrigin} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="url"
                value={originInput}
                onChange={(e) => {
                  setOriginInput(e.target.value);
                  if (originError) setOriginError(null);
                }}
                placeholder="যেমন: https://yourshop.com.bd"
                className="xona-input font-mono text-sm flex-1 placeholder:italic"
              />
              <button
                type="submit"
                disabled={savingOrigin}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer shrink-0"
              >
                {savingOrigin ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                ) : (
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                )}
                <span>যোগ করুন</span>
              </button>
            </form>

            {originError && (
              <p className="text-xs sm:text-sm text-[#E4572E]" role="alert">
                {originError}
              </p>
            )}

            {savedOrigins.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/14 px-4 py-4 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                এখনো কোনো ওয়েবসাইট যোগ করা হয়নি। অন্তত একটি ওয়েবসাইট যোগ করলে সেটআপ ধাপ সম্পন্ন হবে।
              </div>
            ) : (
              <ul className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 overflow-hidden">
                {savedOrigins.map((origin) => (
                  <li
                    key={origin}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="font-mono text-xs sm:text-sm text-[#06231E] dark:text-[#FAF6F0] break-all">
                      {origin}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOriginToRemove(origin)}
                      aria-label={`${origin} সরান`}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#4C7169] dark:text-[#B9CFC9] hover:bg-[#E4572E]/12 hover:text-[#E4572E] transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* BLOCK 3: APPEARANCE */}
          <section className="xona-glass p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <Palette className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  উইজেট ডিজাইন ও অবস্থান
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  আপনার ওয়েবসাইটের রঙের সাথে মিলিয়ে কল বাটন সাজান।
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveAppearance} className="space-y-5">
              {/* Colour Swatches */}
              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
                  বাটনের রঙ
                </span>
                <div className="grid grid-cols-3 gap-3">
                  {COLOR_OPTIONS.map((opt) => {
                    const selected = color === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setColor(opt.id)}
                        aria-pressed={selected}
                        className={`rounded-2xl border p-3 text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                          selected
                            ? 'border-[#E9A426] bg-[#E9A426]/12 shadow-[0_8px_22px_-12px_rgba(233,164,38,0.6)]'
                            : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 hover:border-[#0E6B5C]/40'
                        }`}
                      >
                        <span
                          className={`h-6 w-6 rounded-full shrink-0 border border-[#FAF6F0]/30 ${opt.swatchBg}`}
                        />
                        <span className="text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Position */}
              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
                  স্ক্রিনে অবস্থান
                </span>
                <div className="grid grid-cols-2 gap-3">
                  {POSITION_OPTIONS.map((opt) => {
                    const selected = position === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPosition(opt.id)}
                        aria-pressed={selected}
                        className={`rounded-2xl border px-4 py-3 text-sm font-semibold transition-all cursor-pointer ${
                          selected
                            ? 'border-[#E9A426] bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0]'
                            : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Welcome text */}
              <div>
                <label
                  htmlFor="widget-welcome-text"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  স্বাগতম বার্তা
                </label>
                <input
                  id="widget-welcome-text"
                  type="text"
                  maxLength={160}
                  value={welcomeText}
                  onChange={(e) => setWelcomeText(e.target.value)}
                  placeholder="যেমন: কল করে কথা বলুন"
                  className="xona-input placeholder:italic"
                />
              </div>

              <button
                type="submit"
                disabled={savingAppearance}
                className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
              >
                {savingAppearance ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সেভ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>ডিজাইন সেভ করুন</span>
                  </>
                )}
              </button>
            </form>
          </section>

          {/* BLOCK 4: EMBED CODE */}
          <section className="xona-glass p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <Code2 className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ওয়েবসাইট এম্বেড কোড
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  আপনার ওয়েবসাইটের <span className="font-mono">&lt;/body&gt;</span> ট্যাগের ঠিক আগে বসিয়ে দিন।
                </p>
              </div>
            </div>

            {settingsLoaded && !cleanWorkerUrl ? (
              <div
                role="status"
                className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-4 flex items-start gap-3 text-sm text-[#8F5F09] dark:text-[#F6CB73]"
              >
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" strokeWidth={1.9} />
                <p className="font-medium">
                  কল সার্ভিস সংযোগ এখনো সক্রিয় করা হয়নি — অনুগ্রহ করে সাপোর্টে যোগাযোগ করুন।
                </p>
              </div>
            ) : !savedWidgetKey ? (
              <div className="rounded-2xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/14 px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                <span>কল সার্ভিস সক্রিয় আছে — এম্বেড কোড পেতে এক ক্লিকে উইজেট Key চালু করুন।</span>
                <button
                  type="button"
                  disabled={generatingKey}
                  onClick={() => void handleGenerateOrRegenerateKey()}
                  className="xona-btn-primary px-4 py-2 text-xs shrink-0 cursor-pointer"
                >
                  {generatingKey ? 'চালু হচ্ছে...' : 'উইজেট চালু করুন'}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <pre className="rounded-2xl border border-[#FAF6F0]/12 bg-[#06231E] text-[#FAF6F0] p-4 text-xs font-mono overflow-x-auto leading-relaxed select-all whitespace-pre-wrap break-all">
                  <code>{embedCode}</code>
                </pre>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(embedCode, 'embed')}
                    className="xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer"
                  >
                    {copiedEmbed ? (
                      <>
                        <Check className="h-4 w-4 text-[#2FBF71]" strokeWidth={2.3} />
                        <span>কোড কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" strokeWidth={1.9} />
                        <span>এম্বেড কোড কপি করুন</span>
                      </>
                    )}
                  </button>
                  {cleanWorkerUrl && (
                    <span className="text-[11px] font-semibold text-[#2FBF71]">
                      কল সার্ভিস সংযুক্ত · এম্বেডের জন্য প্রস্তুত
                    </span>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* BLOCK 5: WORDPRESS / SHOPIFY / CUSTOM SITE INSTALL GUIDES */}
          {savedWidgetKey && (
            <section className="xona-glass p-6 space-y-4">
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  প্ল্যাটফর্ম অনুযায়ী ইনস্টল নির্দেশিকা
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  আপনার ওয়েবসাইট যে প্রযুক্তিতে তৈরি, সেটি বেছে নিয়ে নির্দেশিকা অনুসরণ করুন।
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { id: 'html' as const, label: 'Custom HTML' },
                  { id: 'wordpress' as const, label: 'WordPress' },
                  { id: 'shopify' as const, label: 'Shopify' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInstallPlatform(tab.id)}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      installPlatform === tab.id
                        ? 'bg-[#E9A426] text-[#06231E]'
                        : 'border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {installPlatform === 'html' && (
                <div className="space-y-2.5 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                  <ol className="list-decimal list-inside space-y-1.5">
                    <li>আপনার ওয়েবসাইটের মূল টেমপ্লেট বা HTML ফাইলের <code className="font-mono">&lt;/body&gt;</code> ট্যাগের ঠিক আগে উপরের কোডটি বসান।</li>
                    <li>সেভ ও পাবলিশ করার পর নিচের “ইনস্টল চেকার” দিয়ে যাচাই করুন।</li>
                  </ol>
                </div>
              )}

              {installPlatform === 'wordpress' && (
                <div className="space-y-3 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                  <ol className="list-decimal list-inside space-y-1.5">
                    <li>WordPress Admin থেকে <strong>Plugins → Add New</strong>-এ গিয়ে <strong>WPCode (Insert Headers and Footers)</strong> ইনস্টল করুন।</li>
                    <li><strong>Code Snippets → Header &amp; Footer → Footer</strong> বক্সে নিচের কোডটি পেস্ট করে <strong>Save Changes</strong> দিন।</li>
                    <li>যদি WooCommerce ক্যাশ প্লাগইন থাকে, একবার Cache Clear করে নিচের চেকার দিয়ে যাচাই করুন।</li>
                  </ol>
                  <pre className="rounded-xl border border-[#FAF6F0]/12 bg-[#06231E] text-[#FAF6F0] p-3 text-xs font-mono overflow-x-auto select-all whitespace-pre-wrap break-all">
                    <code>{embedCode}</code>
                  </pre>
                  <button
                    type="button"
                    onClick={() => void copyText(embedCode, 'embed')}
                    className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>WordPress Footer কোড কপি করুন</span>
                  </button>
                </div>
              )}

              {installPlatform === 'shopify' && (
                <div className="space-y-3 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                  <ol className="list-decimal list-inside space-y-1.5">
                    <li>Shopify Admin থেকে <strong>Online Store → Themes → ... → Edit code</strong> খুলুন।</li>
                    <li>বাম তালিকা থেকে <strong>layout/theme.liquid</strong> ফাইল খুলুন এবং <code className="font-mono">&lt;/body&gt;</code> ট্যাগের ঠিক উপরে কোডটি বসিয়ে <strong>Save</strong> করুন।</li>
                  </ol>
                  <pre className="rounded-xl border border-[#FAF6F0]/12 bg-[#06231E] text-[#FAF6F0] p-3 text-xs font-mono overflow-x-auto select-all whitespace-pre-wrap break-all">
                    <code>{embedCode}</code>
                  </pre>
                  <button
                    type="button"
                    onClick={() => void copyText(embedCode, 'embed')}
                    className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>Shopify theme.liquid কোড কপি করুন</span>
                  </button>
                </div>
              )}
            </section>
          )}

          {/* BLOCK 6: LIVE WEBSITE INSTALL CHECKER */}
          <section className="xona-glass p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <SearchCheck className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ওয়েবসাইট ইনস্টল চেকার
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  আপনার ওয়েবসাইটের URL দিলে সার্ভার সরাসরি পেজটি পড়ে উইজেট স্ক্রিপ্ট শনাক্ত করবে।
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunInstallCheck();
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <input
                type="text"
                value={checkUrlInput}
                onChange={(e) => setCheckUrlInput(e.target.value)}
                placeholder="যেমন: https://yourshop.com.bd"
                className="xona-input font-mono text-sm flex-1 placeholder:italic"
              />
              <button
                type="submit"
                disabled={checkingInstall}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer shrink-0"
              >
                {checkingInstall ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>যাচাই হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <SearchCheck className="h-4 w-4" strokeWidth={2} />
                    <span>যাচাই করুন</span>
                  </>
                )}
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                disabled={checkingInstall}
                onClick={() => {
                  setCheckUrlInput('/widget-test.html');
                  void handleRunInstallCheck('/widget-test.html', 'xona_demo_install_test_key_01');
                }}
                className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                লোকাল টেস্ট পেজ (/widget-test.html) দিয়ে চেকার পরীক্ষা করুন
              </button>
            </div>

            {installCheckResult && (
              <div
                role="status"
                className={`rounded-2xl border p-4 text-xs sm:text-sm space-y-1.5 ${
                  installCheckResult.state === 'verified'
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#177442] dark:text-[#7CE8AB]'
                    : installCheckResult.state === 'key_mismatch' ||
                        installCheckResult.state === 'cors_manual'
                      ? 'border-[#E9A426]/45 bg-[#E9A426]/12 text-[#704A03] dark:text-[#FBE2A8]'
                      : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    {installCheckResult.message ||
                      installCheckResult.error ||
                      'এই পেজে এখনো Xona উইজেট স্ক্রিপ্ট বা লিংক শনাক্ত করা যায়নি।'}
                  </p>
                  {(installCheckResult.via || installCheckResult.checkedAtLabel) && (
                    <span className="text-[11px] font-semibold opacity-80 xona-digits">
                      {[installCheckResult.via, installCheckResult.checkedAtLabel]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </div>

                {installCheckResult.state === 'cors_manual' && installCheckResult.error && (
                  <p className="text-xs opacity-95 leading-relaxed">{installCheckResult.error}</p>
                )}

                {installCheckResult.state === 'not_found' && (
                  <p className="opacity-90 text-xs">
                    নিশ্চিত করুন কোডটি &lt;/body&gt;-এর আগে বসানো হয়েছে এবং ক্যাশ পরিষ্কার করে আবার চেষ্টা করুন।
                  </p>
                )}

                {Array.isArray(installCheckResult.foundKeys) && installCheckResult.foundKeys.length > 0 && (
                  <p className="font-mono text-xs opacity-90 break-all">
                    শনাক্তকৃত Key: {installCheckResult.foundKeys.join(', ')}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* BLOCK 7: FACEBOOK / COUNTER QR CODE CARD */}
          {savedWidgetKey && (
            <section className="xona-glass p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#E9A426]/16 text-[#9B660A] dark:text-[#E9A426]">
                  <QrCode className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <div>
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    Facebook পেজ লিংক ও QR কোড
                  </h2>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    ওয়েবসাইট না থাকলেও Facebook পেজে এই লিংক দিন বা দোকানের কাউন্টারে QR বসান।
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-5">
                <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] p-3 shrink-0">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`${businessName} কল QR কোড`}
                      className="h-36 w-36 object-contain"
                    />
                  ) : (
                    <div className="h-36 w-36 flex items-center justify-center text-xs text-[#4C7169]">
                      QR তৈরি হচ্ছে...
                    </div>
                  )}
                </div>

                <div className="flex-1 w-full space-y-3">
                  <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/70 px-3.5 py-2.5 text-xs font-mono break-all text-[#06231E] dark:text-[#E9A426]">
                    {widgetDirectUrl}
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      onClick={() => void copyText(widgetDirectUrl, 'key')}
                      className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>ডাইরেক্ট লিংক কপি</span>
                    </button>

                    <button
                      type="button"
                      disabled={!qrDataUrl}
                      onClick={handleDownloadQrPng}
                      className="xona-btn-primary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>QR PNG ডাউনলোড</span>
                    </button>

                    <button
                      type="button"
                      disabled={!qrDataUrl}
                      onClick={handleDownloadCounterCardPng}
                      className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>কাউন্টার পোস্টার কার্ড</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* RIGHT COLUMN: LIVE PHONE PREVIEW STUDIO */}
        <aside className="lg:col-span-5 lg:sticky lg:top-24">
          <div className="xona-glass p-5 sm:p-6 flex flex-col items-center">
            <div className="w-full flex items-center justify-between gap-2 mb-4">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  লাইভ প্রিভিউ
                </p>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  কাস্টমারের ফোনে যেমন দেখাবে
                </h2>
              </div>
            </div>

            {/* Phone Frame */}
            <div className="relative w-full max-w-[300px] aspect-[9/16] rounded-[38px] border-[7px] border-[#06231E] dark:border-[#12453C] bg-[#FAF6F0] shadow-[0_28px_70px_-20px_rgba(6,35,30,0.65)] overflow-hidden flex flex-col">
              {/* Notch */}
              <div
                aria-hidden="true"
                className="mx-auto mt-2.5 h-4 w-24 rounded-full bg-[#06231E]/90 shrink-0"
              />

              {/* Shop Page Silhouette (No fake numbers/copy — architectural skeleton) */}
              <div className="flex-1 px-4 pt-4 pb-6 flex flex-col gap-3.5" aria-hidden="true">
                <div className="flex items-center justify-between">
                  <div className="h-3 w-20 rounded-full bg-[#06231E]/18" />
                  <div className="flex gap-1.5">
                    <div className="h-3 w-3 rounded-full bg-[#06231E]/14" />
                    <div className="h-3 w-3 rounded-full bg-[#06231E]/14" />
                  </div>
                </div>

                {/* Hero Banner Silhouette */}
                <div className="h-28 rounded-2xl bg-gradient-to-br from-[#0E6B5C]/18 to-[#E9A426]/16 p-3.5 flex flex-col justify-end gap-1.5">
                  <div className="h-2.5 w-2/3 rounded-full bg-[#06231E]/22" />
                  <div className="h-2 w-1/2 rounded-full bg-[#06231E]/14" />
                </div>

                {/* Product Grid Silhouettes */}
                <div className="grid grid-cols-2 gap-2.5">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-[#06231E]/10 bg-white/85 p-2 space-y-2"
                    >
                      <div className="h-14 rounded-lg bg-[#0E6B5C]/10" />
                      <div className="h-2 w-4/5 rounded-full bg-[#06231E]/16" />
                      <div className="h-2 w-1/2 rounded-full bg-[#E9A426]/35" />
                    </div>
                  ))}
                </div>
              </div>

              {/* REAL FLOATING CALL BUTTON IN CHOSEN COLOUR + POSITION */}
              <div
                className={`absolute bottom-5 z-10 flex flex-col gap-2 ${
                  position === 'bottom-left'
                    ? 'left-4 items-start'
                    : 'right-4 items-end'
                }`}
              >
                {welcomeText.trim() && (
                  <div className="max-w-[185px] rounded-2xl border border-[#06231E]/10 bg-[#06231E] text-[#FAF6F0] px-3 py-1.5 text-[11px] font-medium shadow-lg leading-snug">
                    {welcomeText.trim()}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (!savedWidgetKey) {
                      setErrorBanner('টেস্ট কল করতে আগে “উইজেট চালু করুন” বাটনে চাপুন।');
                      return;
                    }
                    setPreviewCallOpen(true);
                  }}
                  aria-label="প্রিভিউ কল টেস্ট করুন"
                  className={`relative flex h-14 w-14 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95 cursor-pointer ${activeColorMeta.buttonClasses}`}
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full border-2 border-current opacity-40 animate-xona-ring-1"
                  />
                  <Phone className="h-6 w-6 relative z-10" strokeWidth={2.1} />
                </button>
              </div>
            </div>

            <p className="mt-4 text-center text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              {savedWidgetKey
                ? 'ফোনের কল বাটনে ট্যাপ করে রিয়েল টেস্ট কল করে দেখুন (মিনিট কাটবে)।'
                : 'আগে উইজেট key তৈরি করলে এখান থেকেই সরাসরি টেস্ট কল করা যাবে।'}
            </p>
          </div>
        </aside>
      </div>

      {/* CONFIRM REGENERATE KEY MODAL */}
      <AnimatePresence>
        {confirmRegenerateOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !generatingKey && setConfirmRegenerateOpen(false)}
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
                    নতুন উইজেট key বানাবেন?
                  </h3>
                  <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                    নতুন key বানালে আগের এম্বেড কোড কাজ করা বন্ধ করে দেবে। আপনার ওয়েবসাইটে নতুন কোড বসাতে হবে।
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={generatingKey}
                  onClick={() => setConfirmRegenerateOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={generatingKey}
                  onClick={() => void handleGenerateOrRegenerateKey()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-sm font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-55"
                >
                  {generatingKey && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>হ্যাঁ, নতুন key বানান</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* CONFIRM REMOVE ORIGIN MODAL */}
      <AnimatePresence>
        {originToRemove && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !savingOrigin && setOriginToRemove(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[22px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ওয়েবসাইট সরিয়ে ফেলবেন?
              </h3>
              <p className="text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                <span className="font-mono font-semibold text-[#06231E] dark:text-[#E9A426] break-all">
                  {originToRemove}
                </span>{' '}
                মুছে ফেললে এই ওয়েবসাইট থেকে আর কল আসতে পারবে না।
              </p>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingOrigin}
                  onClick={() => setOriginToRemove(null)}
                  className="xona-btn-secondary px-4 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={savingOrigin}
                  onClick={() => void handleConfirmRemoveOrigin()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-sm font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-55"
                >
                  {savingOrigin && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>মুছে ফেলুন</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* REAL CALL STAGE PREVIEW TEST MODAL */}
      <AnimatePresence>
        {previewCallOpen && savedWidgetKey && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/85 backdrop-blur-md p-2 sm:p-5"
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="w-full max-w-md"
            >
              <CallStage
                widgetKey={savedWidgetKey}
                workerUrl={workerUrl}
                businessName={businessName}
                botName={botName}
                welcomeText={welcomeText}
                mode="tenant-test"
                maxCapSeconds={resolveEffectiveDurationCapSeconds(
                  tenant?.abuseSettings?.maxCallDurationMinutes,
                )}
                disabledReason={
                  (tenant?.minutesBalance ?? 0) <= 0
                    ? 'মিনিট ব্যালান্স ০ — টেস্ট কল করতে বিলিং থেকে মিনিট যোগ করুন।'
                    : null
                }
                onClose={() => setPreviewCallOpen(false)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Bangla Save Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
