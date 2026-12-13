import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plug,
  RefreshCw,
  Save,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { isSafeIntegrationHttpsUrl } from '../../lib/integrationsUtils';
import {
  formatFreshnessBangla,
  generateRotatedApiKey,
} from '../../lib/knowledgeMatchUtils';
import {
  LIVE_DATA_TYPE_OPTIONS,
  toBanglaNumber,
  type LiveDataTypeKey,
  type TenantRecord,
} from '../../types/xona';

interface LiveDataCardProps {
  tenant: TenantRecord | null;
  onSavedToast: (msg: string) => void;
}

function maskApiKey(rawKey?: string): string {
  if (!rawKey || rawKey.trim().length === 0) return '';
  const trimmed = rawKey.trim();
  const tail = trimmed.length >= 4 ? trimmed.slice(-4) : '';
  return `••••••••${tail}`;
}

interface LiveTestFeedback {
  ok: boolean;
  via: 'worker' | 'direct';
  statusCode: number | null;
  latencyMs: number | null;
  message: string;
  detail?: string;
  timeLabel: string;
}

export function LiveDataCard({ tenant, onSavedToast }: LiveDataCardProps) {
  const { workerUrl } = useSiteSettings();
  const cleanWorkerUrl = (workerUrl || '').trim().replace(/\/+$/, '');
  const saved = tenant?.liveData;
  const hasSavedConfig = Boolean(saved?.endpointUrl || saved?.apiKey);

  const [editing, setEditing] = useState(!hasSavedConfig);
  const [showSavedKey, setShowSavedKey] = useState(false);
  const [showInputKey, setShowInputKey] = useState(false);

  // Dedicated Key Rotation state (while keeping URL/settings locked)
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotateKeyInput, setRotateKeyInput] = useState('');
  const [showRotateKey, setShowRotateKey] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const [enabled, setEnabled] = useState<boolean>(saved?.enabled ?? false);
  const [endpointUrl, setEndpointUrl] = useState<string>(saved?.endpointUrl ?? '');
  const [newApiKey, setNewApiKey] = useState<string>('');
  const [dataTypes, setDataTypes] = useState<LiveDataTypeKey[]>(
    saved?.dataTypes ?? ['products_price', 'stock', 'order_status'],
  );

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<LiveTestFeedback | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const savedEnabled = saved?.enabled ?? false;
  const savedUrl = saved?.endpointUrl ?? '';
  const savedHasKey = Boolean(saved?.apiKey && saved.apiKey.trim().length > 0);
  const savedMaskedKey = maskApiKey(saved?.apiKey);
  const savedDataTypesKey = JSON.stringify(saved?.dataTypes ?? null);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (hasSavedConfig) {
      setEditing(false);
    }
  }, [hasSavedConfig]);

  useEffect(() => {
    if (!editing) {
      setEnabled(savedEnabled);
      setEndpointUrl(savedUrl);
      setNewApiKey('');
      if (savedDataTypesKey !== 'null') {
        try {
          const parsed = JSON.parse(savedDataTypesKey);
          if (Array.isArray(parsed)) setDataTypes(parsed as LiveDataTypeKey[]);
        } catch {
          // ignore
        }
      }
    }
  }, [editing, savedEnabled, savedUrl, savedDataTypesKey]);

  const toggleDataType = (key: LiveDataTypeKey) => {
    setDataTypes((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const handleUnlockEdit = () => {
    setErrorMsg(null);
    setTestFeedback(null);
    setRotateOpen(false);
    setEnabled(savedEnabled);
    setEndpointUrl(savedUrl);
    setNewApiKey('');
    setShowSavedKey(false);
    setShowInputKey(false);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setErrorMsg(null);
    setNewApiKey('');
    setShowSavedKey(false);
    setShowInputKey(false);
    setEditing(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setTestFeedback(null);

    if (!tenant?.tenantId) {
      setErrorMsg('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }

    const cleanUrl = endpointUrl.trim().slice(0, 500);
    if (cleanUrl && !cleanUrl.startsWith('https://')) {
      setErrorMsg('এন্ডপয়েন্ট ঠিকানা অবশ্যই https:// দিয়ে শুরু হতে হবে।');
      return;
    }

    if (cleanUrl) {
      try {
        const parsed = new URL(cleanUrl);
        if (parsed.protocol !== 'https:') {
          setErrorMsg('এন্ডপয়েন্ট ঠিকানা অবশ্যই https:// দিয়ে শুরু হতে হবে।');
          return;
        }
      } catch {
        setErrorMsg('সঠিক https:// ঠিকানা লিখুন।');
        return;
      }
    }

    if (enabled && !cleanUrl) {
      setErrorMsg('লাইভ ডেটা চালু রাখতে একটি https:// এন্ডপয়েন্ট ঠিকানা দিন।');
      return;
    }

    const cleanNewKey = newApiKey.trim().slice(0, 300);
    const finalApiKey = cleanNewKey.length > 0 ? cleanNewKey : (saved?.apiKey ?? '');

    setSaving(true);
    try {
      try {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          liveData: {
            enabled,
            endpointUrl: cleanUrl,
            apiKey: finalApiKey,
            dataTypes: dataTypes.slice(0, 5),
            lastTestAt: saved?.lastTestAt ?? null,
            lastTestOk: saved?.lastTestOk ?? null,
            lastTestStatus: saved?.lastTestStatus ?? null,
            lastTestLatencyMs: saved?.lastTestLatencyMs ?? null,
            lastTestSummary: saved?.lastTestSummary ?? null,
            lastTestVia: saved?.lastTestVia ?? null,
            keyRotatedAt: cleanNewKey.length > 0 ? serverTimestamp() : (saved?.keyRotatedAt ?? null),
          },
        });
      } catch {
        // Fallback to core fields if remote firestore.rules have not been redeployed yet
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          liveData: {
            enabled,
            endpointUrl: cleanUrl,
            apiKey: finalApiKey,
            dataTypes: dataTypes.slice(0, 5),
            lastTestAt: saved?.lastTestAt ?? null,
            lastTestOk: saved?.lastTestOk ?? null,
          },
        });
      }
      setNewApiKey('');
      setEditing(false);
      onSavedToast('লাইভ ডেটা সেটিংস সেভ হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorMsg('লাইভ ডেটা সেটিংস সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRotateKeySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!tenant?.tenantId) return;

    const cleanKey = rotateKeyInput.trim().slice(0, 300);
    if (cleanKey.length < 8) {
      setErrorMsg('নতুন API key কমপক্ষে ৮ অক্ষরের হতে হবে।');
      return;
    }

    setRotatingKey(true);
    try {
      try {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          'liveData.apiKey': cleanKey,
          'liveData.keyRotatedAt': serverTimestamp(),
        });
      } catch {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          'liveData.apiKey': cleanKey,
        });
      }
      setRotateKeyInput('');
      setRotateOpen(false);
      setShowSavedKey(false);
      setShowRotateKey(false);
      onSavedToast('API key সফলভাবে ঘোরানো হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorMsg('API key আপডেট করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setRotatingKey(false);
    }
  };

  const handleCopyRotatedKey = async () => {
    if (!rotateKeyInput.trim()) return;
    try {
      await navigator.clipboard.writeText(rotateKeyInput.trim());
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleTestConnection = async () => {
    setErrorMsg(null);
    setTestFeedback(null);

    if (!tenant?.tenantId) return;
    const targetUrl = (editing ? endpointUrl : (saved?.endpointUrl ?? endpointUrl)).trim();
    const targetKey = (
      editing ? newApiKey.trim() || saved?.apiKey || '' : saved?.apiKey || ''
    ).trim();

    const nowFormatted = new Intl.DateTimeFormat('bn-BD', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());

    if (!isSafeIntegrationHttpsUrl(targetUrl)) {
      setTestFeedback({
        ok: false,
        via: cleanWorkerUrl ? 'worker' : 'direct',
        statusCode: null,
        latencyMs: null,
        message: 'ঠিকানা ভুল — আগে একটি বৈধ পাবলিক https:// এন্ডপয়েন্ট URL লিখুন।',
        detail: 'লোকালহোস্ট বা প্রাইভেট IP ঠিকানা অনুমোদিত নয়।',
        timeLabel: nowFormatted,
      });
      return;
    }

    setTesting(true);
    let ok = false;
    let via: 'worker' | 'direct' = cleanWorkerUrl ? 'worker' : 'direct';
    let statusCode: number | null = null;
    let latencyMs: number | null = null;
    let reasonMessage = 'সার্ভার সাড়া দেয়নি';
    let detailMessage = '';

    const runDirectFetch = async (workerNote?: string) => {
      const directController = new AbortController();
      const directTimer = window.setTimeout(() => directController.abort(), 10000);
      const t0 = performance.now();
      try {
        const headers: Record<string, string> = {};
        if (targetKey) {
          headers.Authorization = `Bearer ${targetKey}`;
        }
        const response = await fetch(targetUrl, {
          method: 'GET',
          headers,
          signal: directController.signal,
        });
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        statusCode = response.status;
        let snippet = '';
        try {
          const rawText = await response.text();
          snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
        } catch {
          snippet = '';
        }

        if (response.ok) {
          ok = true;
          reasonMessage = `সংযোগ ঠিক আছে (HTTP ${toBanglaNumber(response.status)})`;
          detailMessage = [workerNote, snippet ? `উত্তর: ${snippet}` : '']
            .filter(Boolean)
            .join(' · ');
        } else if (response.status === 401 || response.status === 403) {
          ok = false;
          reasonMessage = `অনুমতি মেলেনি (HTTP ${toBanglaNumber(response.status)})`;
          detailMessage = workerNote || 'API Key সঠিক আছে কি না যাচাই করুন।';
        } else if (response.status === 400 || response.status === 404) {
          ok = false;
          reasonMessage = `এন্ডপয়েন্ট পাওয়া যায়নি (HTTP ${toBanglaNumber(response.status)})`;
          detailMessage = workerNote || 'URL ঠিকানা যাচাই করুন।';
        } else {
          ok = false;
          reasonMessage = `সার্ভার ত্রুটি (HTTP ${toBanglaNumber(response.status)})`;
          detailMessage = workerNote || snippet;
        }
      } catch (err) {
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        ok = false;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        reasonMessage = isAbort
          ? 'সময়সীমা শেষ (১০ সেকেন্ডে সাড়া মেলেনি)'
          : 'ব্রাউজার থেকে সরাসরি সংযোগ ব্যর্থ (CORS বা নেটওয়ার্ক ব্লক)';
        detailMessage =
          workerNote ||
          'আপনার সার্ভারে CORS হেডার অথবা Worker প্রক্সি রুট (/live-data/test) সক্রিয় আছে কি না দেখুন।';
      } finally {
        window.clearTimeout(directTimer);
      }
    };

    if (cleanWorkerUrl) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12000);
      const t0 = performance.now();
      try {
        const workerRes = await fetch(`${cleanWorkerUrl}/live-data/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId: tenant.tenantId,
            endpointUrl: targetUrl,
            apiKey: targetKey || undefined,
            dataTypes: saved?.dataTypes ?? dataTypes,
          }),
          signal: controller.signal,
        });
        const elapsed = Math.max(1, Math.round(performance.now() - t0));

        if (workerRes.status === 404 || workerRes.status === 405) {
          // Worker live-data proxy route not deployed yet — verify Worker /health honestly and fall back to direct fetch
          via = 'direct';
          let workerHealthNote = 'Worker সক্রিয়, তবে /live-data/test রুট নেই — সরাসরি যাচাই করা হয়েছে';
          try {
            const hRes = await fetch(`${cleanWorkerUrl}/health`, { method: 'GET' });
            workerHealthNote = hRes.ok
              ? `Worker /health সক্রিয় (HTTP ${toBanglaNumber(hRes.status)}) · এন্ডপয়েন্ট সরাসরি যাচাই করা হয়েছে`
              : `Worker /health স্ট্যাটাস ${toBanglaNumber(hRes.status)} · সরাসরি যাচাই করা হয়েছে`;
          } catch {
            workerHealthNote = 'Worker /health সাড়া দেয়নি · সরাসরি যাচাই করা হয়েছে';
          }
          window.clearTimeout(timer);
          await runDirectFetch(workerHealthNote);
        } else {
          via = 'worker';
          latencyMs = elapsed;
          const payload = (await workerRes.json().catch(() => null)) as
            | {
                ok?: boolean;
                status?: number;
                latencyMs?: number;
                summary?: string;
                sample?: string;
                error?: string;
              }
            | null;

          statusCode = typeof payload?.status === 'number' ? payload.status : workerRes.status;
          if (typeof payload?.latencyMs === 'number') {
            latencyMs = Math.max(1, Math.round(payload.latencyMs));
          }

          if (workerRes.ok && (payload?.ok ?? true)) {
            ok = true;
            reasonMessage = `Worker যাচাই সফল (HTTP ${toBanglaNumber(statusCode)})`;
            detailMessage = payload?.summary || payload?.sample || 'এন্ডপয়েন্ট সঠিকভাবে ডেটা পাঠিয়েছে।';
          } else {
            ok = false;
            reasonMessage = `Worker যাচাই ব্যর্থ (HTTP ${toBanglaNumber(statusCode)})`;
            detailMessage =
              payload?.error ||
              payload?.summary ||
              'আপনার এন্ডপয়েন্ট Worker থেকে সঠিক উত্তর পাঠায়নি।';
          }
        }
      } catch {
        via = 'direct';
        await runDirectFetch('Worker প্রক্সি রুট পৌঁছানো যায়নি — সরাসরি যাচাই চেষ্টা করা হয়েছে');
      } finally {
        window.clearTimeout(timer);
      }
    } else {
      via = 'direct';
      await runDirectFetch('Worker URL সেট করা নেই — সরাসরি ব্রাউজার থেকে যাচাই করা হয়েছে');
    }

    const summaryToSave = [reasonMessage, detailMessage].filter(Boolean).join(' — ').slice(0, 280);

    setTestFeedback({
      ok,
      via,
      statusCode,
      latencyMs,
      message: reasonMessage,
      detail: detailMessage || undefined,
      timeLabel: nowFormatted,
    });

    try {
      try {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          'liveData.lastTestAt': serverTimestamp(),
          'liveData.lastTestOk': ok,
          'liveData.lastTestStatus': statusCode,
          'liveData.lastTestLatencyMs': latencyMs,
          'liveData.lastTestSummary': summaryToSave,
          'liveData.lastTestVia': via,
        });
      } catch {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          'liveData.lastTestAt': serverTimestamp(),
          'liveData.lastTestOk': ok,
        });
      }
    } catch (error) {
      console.warn('Could not persist liveData test status:', error);
    } finally {
      setTesting(false);
    }
  };

  const freshness = formatFreshnessBangla(saved?.lastTestAt, nowTick);
  const rotatedInfo = saved?.keyRotatedAt
    ? formatFreshnessBangla(saved.keyRotatedAt, nowTick)
    : null;

  const statusDotColor =
    saved?.lastTestOk === true
      ? 'bg-[#2FBF71]'
      : saved?.lastTestOk === false
        ? 'bg-[#E4572E]'
        : 'bg-[#7A948D]';

  const statusDotLabel =
    saved?.lastTestOk === true
      ? 'সংযোগ সক্রিয়'
      : saved?.lastTestOk === false
        ? 'সর্বশেষ টেস্ট ব্যর্থ'
        : 'এখনো টেস্ট হয়নি';

  return (
    <section className="xona-glass p-5 sm:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
            <Plug className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                লাইভ ডেটা সংযোগ
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                <span className={`h-2.5 w-2.5 rounded-full ${statusDotColor}`} />
                <span>{statusDotLabel}</span>
              </span>
            </div>
            <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9]">
              দাম, স্টক আর অর্ডারের অবস্থা AI সরাসরি আপনার এন্ডপয়েন্ট থেকে যাচাই করে বলবে, বানিয়ে বলবে না।
            </p>
          </div>
        </div>

        {!editing && hasSavedConfig && (
          <button
            type="button"
            onClick={handleUnlockEdit}
            className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer shrink-0"
          >
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>সেটিংস পরিবর্তন</span>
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

      {!editing && hasSavedConfig ? (
        /* Locked Saved Connection View */
        <div className="mt-6 space-y-5">
          {/* Source Freshness Strip */}
          <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/60 dark:bg-[#06231E]/55 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Clock
                className={`h-4 w-4 shrink-0 mt-0.5 ${
                  saved?.lastTestOk === true && !freshness.stale
                    ? 'text-[#2FBF71]'
                    : 'text-[#E9A426]'
                }`}
                strokeWidth={2}
              />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  উৎস সতেজতা:{' '}
                  <span className="xona-digits text-[#0E6B5C] dark:text-[#E9A426]">
                    {freshness.relative}
                  </span>
                </p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits mt-0.5">
                  {saved?.lastTestAt
                    ? `যাচাইয়ের সময়: ${freshness.exact}${
                        saved.lastTestStatus
                          ? ` · HTTP ${toBanglaNumber(saved.lastTestStatus)}`
                          : ''
                      }${
                        saved.lastTestLatencyMs
                          ? ` · ${toBanglaNumber(saved.lastTestLatencyMs)} মি.সে.`
                          : ''
                      }`
                    : 'এখনো কোনো লাইভ ফেচ টেস্ট চালানো হয়নি।'}
                </p>
                {saved?.lastTestSummary && !testFeedback && (
                  <p className="text-[11px] text-[#355952] dark:text-[#B9CFC9]/90 mt-1 break-words">
                    সর্বশেষ ফলাফল: {saved.lastTestSummary}
                  </p>
                )}
              </div>
            </div>

            <span className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9] shrink-0">
              {cleanWorkerUrl ? 'Worker প্রক্সি প্রস্তুত' : 'Worker URL অনুপস্থিত'}
            </span>
          </div>

          <dl className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 text-sm">
            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <dt className="text-[#4C7169] dark:text-[#B9CFC9]">সংযোগের অবস্থা</dt>
              <dd className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                {savedEnabled ? (
                  <span className="text-[#2FBF71]">চালু আছে</span>
                ) : (
                  <span className="text-[#4C7169] dark:text-[#B9CFC9]">বন্ধ আছে</span>
                )}
              </dd>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <dt className="text-[#4C7169] dark:text-[#B9CFC9]">এন্ডপয়েন্ট URL</dt>
              <dd className="font-mono text-xs sm:text-sm text-[#0E6B5C] dark:text-[#E9A426] break-all sm:text-right">
                {savedUrl || '—'}
              </dd>
            </div>

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5 text-[#4C7169] dark:text-[#B9CFC9]">
                <KeyRound className="h-4 w-4 opacity-75" strokeWidth={1.8} />
                <span>API Key (লক করা)</span>
              </dt>
              <dd className="flex flex-wrap items-center gap-2 sm:justify-end">
                {savedHasKey ? (
                  <>
                    <span className="font-mono text-xs sm:text-sm tracking-wider text-[#06231E] dark:text-[#FAF6F0] break-all rounded-lg bg-[#0E6B5C]/8 dark:bg-[#FAF6F0]/8 px-2.5 py-1">
                      {showSavedKey ? saved?.apiKey : savedMaskedKey}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSavedKey((prev) => !prev)}
                      aria-label={showSavedKey ? 'API Key লুকান' : 'API Key দেখুন'}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 px-2.5 py-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                    >
                      {showSavedKey ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>লুকান</span>
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>দেখুন</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setRotateOpen((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E9A426]/45 bg-[#E9A426]/12 px-2.5 py-1 text-xs font-semibold text-[#8A5A06] dark:text-[#F4C466] cursor-pointer hover:bg-[#E9A426]/20"
                    >
                      <RefreshCw className="h-3 w-3" strokeWidth={2.2} />
                      <span>কী ঘোরান</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setRotateOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>API Key যোগ করুন</span>
                  </button>
                )}
              </dd>
            </div>

            {rotatedInfo && (
              <div className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <dt className="text-[#4C7169] dark:text-[#B9CFC9]">সর্বশেষ কী পরিবর্তন</dt>
                <dd className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits sm:text-right">
                  {rotatedInfo.relative} ({rotatedInfo.exact})
                </dd>
              </div>
            )}

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <dt className="text-[#4C7169] dark:text-[#B9CFC9]">তথ্যের ধরন</dt>
              <dd className="text-xs sm:text-sm font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right">
                {saved?.dataTypes && saved.dataTypes.length > 0
                  ? LIVE_DATA_TYPE_OPTIONS.filter((o) => saved.dataTypes?.includes(o.key))
                      .map((o) => o.label)
                      .join(' · ')
                  : 'কিছু নির্বাচন করা হয়নি'}
              </dd>
            </div>
          </dl>

          {/* Inline Rotate API Key Drawer */}
          {rotateOpen && (
            <form
              onSubmit={handleRotateKeySubmit}
              className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/8 dark:bg-[#E9A426]/10 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  নতুন API Key সেট / ঘোরান (Rotate)
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setRotateKeyInput(generateRotatedApiKey());
                    setShowRotateKey(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/20 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>নতুন কী তৈরি করুন</span>
                </button>
              </div>

              <p className="text-xs text-[#355952] dark:text-[#B9CFC9]">
                আগের কী লুকানোই থাকবে। নতুন কী আপনার সার্ভারেও আপডেট করে এখানে সেভ করুন।
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type={showRotateKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={300}
                    value={rotateKeyInput}
                    onChange={(e) => setRotateKeyInput(e.target.value)}
                    placeholder="নতুন API key পেস্ট বা তৈরি করুন"
                    className="xona-input font-mono text-xs sm:text-sm pr-16"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                    {rotateKeyInput.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleCopyRotatedKey()}
                        aria-label="নতুন কী কপি করুন"
                        className="p-1 text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                      >
                        {copiedKey ? (
                          <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.4} />
                        ) : (
                          <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowRotateKey((prev) => !prev)}
                      aria-label={showRotateKey ? 'লুকান' : 'দেখুন'}
                      className="p-1 text-[#4C7169] dark:text-[#B9CFC9] cursor-pointer"
                    >
                      {showRotateKey ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={rotatingKey || rotateKeyInput.trim().length < 8}
                    className="xona-btn-primary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
                  >
                    {rotatingKey ? 'আপডেট হচ্ছে...' : 'নতুন কী সেভ করুন'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRotateOpen(false);
                      setRotateKeyInput('');
                    }}
                    className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
                  >
                    বাতিল
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Real Worker Fetch Test Action & Exact Result */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={testing || !savedUrl}
                onClick={() => void handleTestConnection()}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer disabled:opacity-50"
              >
                {testing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংযোগ টেস্ট হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Activity className="h-4 w-4" strokeWidth={2} />
                    <span>সংযোগ টেস্ট করুন</span>
                  </>
                )}
              </button>

              {!savedUrl && (
                <span className="text-xs text-[#E4572E] font-medium">
                  টেস্ট করতে আগে একটি https:// এন্ডপয়েন্ট সেভ করুন।
                </span>
              )}
            </div>

            {testFeedback && (
              <div
                role="status"
                className={`rounded-2xl border p-4 text-xs sm:text-sm space-y-1.5 ${
                  testFeedback.ok
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#135C35] dark:text-[#9AF0BE]'
                    : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#8F2407] dark:text-[#FFB09A]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                  <span className="inline-flex items-center gap-2">
                    {testFeedback.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                    )}
                    <span className="xona-digits">{testFeedback.message}</span>
                  </span>
                  <span className="text-[11px] font-semibold opacity-85 xona-digits">
                    {testFeedback.via === 'worker' ? 'মাধ্যম: Worker' : 'মাধ্যম: সরাসরি'}
                    {testFeedback.latencyMs
                      ? ` · ${toBanglaNumber(testFeedback.latencyMs)} মি.সে.`
                      : ''}
                    {` · ${testFeedback.timeLabel}`}
                  </span>
                </div>
                {testFeedback.detail && (
                  <p className="text-xs opacity-90 break-words leading-relaxed">
                    {testFeedback.detail}
                  </p>
                )}
              </div>
            )}
          </div>

          <p className="flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            <span>API key নিরাপদে লক ও মাস্ক করা আছে। প্রয়োজনে যেকোনো সময় কী ঘোরাতে পারবেন।</span>
          </p>
        </div>
      ) : (
        /* Edit / Initial Setup Form */
        <form onSubmit={handleSave} className="mt-6 space-y-5">
          {/* Enable Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                লাইভ ডেটা সংযোগ চালু করুন
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                চালু থাকলে AI কল চলাকালীন আপনার সার্ভার থেকে দাম ও স্টক যাচাই করবে।
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled((prev) => !prev)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                enabled ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                  enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Endpoint URL */}
          <div>
            <label
              htmlFor="live-data-url"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              এন্ডপয়েন্ট URL
            </label>
            <input
              id="live-data-url"
              type="url"
              maxLength={500}
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://api.yourshop.com.bd/xona/live"
              className="xona-input font-mono text-sm"
            />
          </div>

          {/* API Key */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="live-data-api-key"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
              >
                API Key
              </label>
              {savedHasKey && (
                <span className="text-xs text-[#2FBF71] font-medium">
                  আগের key সেভ করা আছে ({savedMaskedKey}) — নতুন key লিখলে বদলে যাবে
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="live-data-api-key"
                type={showInputKey ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={300}
                value={newApiKey}
                onChange={(e) => setNewApiKey(e.target.value)}
                placeholder={savedHasKey ? 'নতুন API key লিখুন (ঐচ্ছিক)' : 'আপনার API key লিখুন'}
                className="xona-input font-mono text-sm pr-10"
              />
              <button
                type="button"
                onClick={() => setShowInputKey((prev) => !prev)}
                aria-label={showInputKey ? 'API Key লুকান' : 'API Key দেখুন'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] cursor-pointer"
              >
                {showInputKey ? (
                  <EyeOff className="h-4 w-4" strokeWidth={2} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={2} />
                )}
              </button>
            </div>
          </div>

          {/* Data-type checkboxes */}
          <div>
            <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
              কোন তথ্য লাইভ থেকে আসবে
            </span>
            <div className="flex flex-wrap gap-2.5">
              {LIVE_DATA_TYPE_OPTIONS.map((opt) => {
                const checked = dataTypes.includes(opt.key);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => toggleDataType(opt.key)}
                    aria-pressed={checked}
                    className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-sm font-medium transition-all cursor-pointer ${
                      checked
                        ? 'border-[#E9A426] bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0] font-semibold'
                        : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded border ${
                        checked
                          ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E]'
                          : 'border-[#0E6B5C]/35 dark:border-[#FAF6F0]/30'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" strokeWidth={2.8} />}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1 flex flex-wrap items-center gap-3">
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
              disabled={testing || !endpointUrl.trim()}
              onClick={() => void handleTestConnection()}
              className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer disabled:opacity-50"
            >
              {testing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>সংযোগ টেস্ট হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Activity className="h-4 w-4" strokeWidth={2} />
                  <span>সংযোগ টেস্ট করুন</span>
                </>
              )}
            </button>

            {hasSavedConfig && (
              <button
                type="button"
                disabled={saving}
                onClick={handleCancelEdit}
                className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
              >
                বাতিল
              </button>
            )}
          </div>

          {/* Freshness & Exact Bangla Test Result while in form view */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
            <span className="xona-digits">
              উৎস সতেজতা: {freshness.relative}
              {freshness.exact ? ` (${freshness.exact})` : ''}
            </span>
          </div>

          {testFeedback && (
            <div
              role="status"
              className={`rounded-2xl border p-4 text-xs sm:text-sm space-y-1.5 ${
                testFeedback.ok
                  ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#135C35] dark:text-[#9AF0BE]'
                  : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#8F2407] dark:text-[#FFB09A]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <span className="inline-flex items-center gap-2">
                  {testFeedback.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                  )}
                  <span className="xona-digits">{testFeedback.message}</span>
                </span>
                <span className="text-[11px] font-semibold opacity-85 xona-digits">
                  {testFeedback.via === 'worker' ? 'মাধ্যম: Worker' : 'মাধ্যম: সরাসরি'}
                  {testFeedback.latencyMs
                    ? ` · ${toBanglaNumber(testFeedback.latencyMs)} মি.সে.`
                    : ''}
                  {` · ${testFeedback.timeLabel}`}
                </span>
              </div>
              {testFeedback.detail && (
                <p className="text-xs opacity-90 break-words leading-relaxed">
                  {testFeedback.detail}
                </p>
              )}
            </div>
          )}
        </form>
      )}

      {/* Honest Worker Status Footer */}
      <p className="mt-6 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9] break-all">
        {cleanWorkerUrl
          ? `Worker সংযুক্ত (${cleanWorkerUrl}) — সক্রিয় থাকলে AI লাইভ কলের সময় এই এন্ডপয়েন্ট থেকে তথ্য নেবে।`
          : 'সুপার অ্যাডমিন সেটিংসে Worker URL যুক্ত হলে এই এন্ডপয়েন্ট Worker-এর মাধ্যমে লাইভ কলে যুক্ত হবে।'}
      </p>
    </section>
  );
}
