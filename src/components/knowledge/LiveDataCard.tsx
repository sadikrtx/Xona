import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plug,
  Save,
  XCircle,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  formatBanglaDateTime,
  LIVE_DATA_TYPE_OPTIONS,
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
  return `••••${tail}`;
}

export function LiveDataCard({ tenant, onSavedToast }: LiveDataCardProps) {
  const saved = tenant?.liveData;
  const hasSavedConfig = Boolean(saved?.endpointUrl || saved?.apiKey);

  const [editing, setEditing] = useState(!hasSavedConfig);
  const [enabled, setEnabled] = useState<boolean>(saved?.enabled ?? false);
  const [endpointUrl, setEndpointUrl] = useState<string>(saved?.endpointUrl ?? '');
  const [newApiKey, setNewApiKey] = useState<string>('');
  const [dataTypes, setDataTypes] = useState<LiveDataTypeKey[]>(
    saved?.dataTypes ?? ['products_price', 'stock', 'order_status'],
  );

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<{
    ok: boolean;
    message: string;
    timeLabel?: string;
  } | null>(null);

  const savedEnabled = saved?.enabled ?? false;
  const savedUrl = saved?.endpointUrl ?? '';
  const savedHasKey = Boolean(saved?.apiKey && saved.apiKey.trim().length > 0);
  const savedMaskedKey = maskApiKey(saved?.apiKey);
  const savedDataTypesKey = JSON.stringify(saved?.dataTypes ?? null);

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
    setEnabled(savedEnabled);
    setEndpointUrl(savedUrl);
    // Always open a fresh empty key field so the full key is never exposed
    setNewApiKey('');
    setEditing(true);
  };

  const handleCancelEdit = () => {
    setErrorMsg(null);
    setNewApiKey('');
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
    // Replace old key if a new key was entered; preserve existing saved key if left blank during URL/checkbox edit
    const finalApiKey = cleanNewKey.length > 0 ? cleanNewKey : (saved?.apiKey ?? '');

    setSaving(true);
    try {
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
      setNewApiKey('');
      setEditing(false);
      onSavedToast('সেভ হয়েছে');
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

  const handleTestConnection = async () => {
    setErrorMsg(null);
    setTestFeedback(null);

    if (!tenant?.tenantId) return;
    const targetUrl = (saved?.endpointUrl ?? '').trim();
    const targetKey = (saved?.apiKey ?? '').trim();

    if (!targetUrl || !targetUrl.startsWith('https://')) {
      setTestFeedback({
        ok: false,
        message: 'ঠিকানা ভুল — আগে একটি বৈধ https:// এন্ডপয়েন্ট সেভ করুন।',
      });
      return;
    }

    setTesting(true);
    let ok = false;
    let reasonMessage = 'সার্ভার সাড়া দেয়নি';

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);

    try {
      const headers: Record<string, string> = {};
      if (targetKey) {
        headers['Authorization'] = `Bearer ${targetKey}`;
      }
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (response.status === 200) {
        ok = true;
        reasonMessage = 'সংযোগ ঠিক আছে';
      } else if (response.status === 401 || response.status === 403) {
        ok = false;
        reasonMessage = 'অনুমতি মেলেনি';
      } else if (response.status === 400 || response.status === 404) {
        ok = false;
        reasonMessage = 'ঠিকানা ভুল';
      } else {
        ok = false;
        reasonMessage = 'সার্ভার সাড়া দেয়নি';
      }
    } catch {
      ok = false;
      reasonMessage = 'সার্ভার সাড়া দেয়নি';
    } finally {
      window.clearTimeout(timer);
    }

    const nowFormatted = new Intl.DateTimeFormat('bn-BD', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());

    setTestFeedback({
      ok,
      message: reasonMessage,
      timeLabel: nowFormatted,
    });

    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        'liveData.lastTestAt': serverTimestamp(),
        'liveData.lastTestOk': ok,
      });
    } catch (error) {
      console.warn('Could not persist liveData test status:', error);
    } finally {
      setTesting(false);
    }
  };

  // Status dot reflects real lastTestOk (grey = never tested, green = true, red = false)
  const statusDotColor =
    saved?.lastTestOk === true
      ? 'bg-[#2FBF71]'
      : saved?.lastTestOk === false
        ? 'bg-[#E4572E]'
        : 'bg-[#7A948D]';

  const statusDotLabel =
    saved?.lastTestOk === true
      ? 'সংযোগ ঠিক আছে'
      : saved?.lastTestOk === false
        ? 'সর্বশেষ টেস্ট ব্যর্থ'
        : 'এখনো টেস্ট হয়নি';

  return (
    <section className="xona-glass p-6 sm:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        <div className="flex items-start gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
            <Plug className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                লাইভ ডেটা সংযোগ
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                <span className={`h-2.5 w-2.5 rounded-full ${statusDotColor}`} />
                <span>{statusDotLabel}</span>
              </span>
            </div>
            <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9]">
              দাম, স্টক আর অর্ডারের অবস্থা AI সবসময় লাইভ ডেটা থেকে বলবে, বানিয়ে বলবে না।
            </p>
          </div>
        </div>

        {!editing && hasSavedConfig && (
          <button
            type="button"
            onClick={handleUnlockEdit}
            className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>পরিবর্তন করুন</span>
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

            <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <dt className="flex items-center gap-1.5 text-[#4C7169] dark:text-[#B9CFC9]">
                <KeyRound className="h-4 w-4 opacity-75" strokeWidth={1.8} />
                <span>API Key</span>
              </dt>
              <dd className="flex items-center gap-2.5 sm:justify-end">
                {savedHasKey ? (
                  <>
                    <span className="font-mono text-sm tracking-wider text-[#06231E] dark:text-[#FAF6F0]">
                      {savedMaskedKey}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2FBF71]">
                      <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                      <span>সেভ করা আছে</span>
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]/70">
                    কোনো key দেওয়া হয়নি
                  </span>
                )}
              </dd>
            </div>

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

            {saved?.lastTestAt && (
              <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <dt className="text-[#4C7169] dark:text-[#B9CFC9]">সর্বশেষ টেস্ট</dt>
                <dd className="text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums sm:text-right">
                  {formatBanglaDateTime(saved.lastTestAt)}
                </dd>
              </div>
            )}
          </dl>

          {/* Real Connection Test Action & Honest Result */}
          <div className="flex flex-wrap items-center gap-3.5 pt-1">
            <button
              type="button"
              disabled={testing || !savedUrl}
              onClick={() => void handleTestConnection()}
              className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
            >
              {testing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>টেস্ট করা হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Activity className="h-4 w-4" strokeWidth={2} />
                  <span>সংযোগ টেস্ট করুন</span>
                </>
              )}
            </button>

            {testFeedback && (
              <div
                role="status"
                className={`inline-flex items-center gap-2 text-sm font-semibold ${
                  testFeedback.ok ? 'text-[#2FBF71]' : 'text-[#E4572E]'
                }`}
              >
                {testFeedback.ok ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
                )}
                <span>
                  {testFeedback.message}
                  {testFeedback.timeLabel ? ` (${testFeedback.timeLabel})` : ''}
                </span>
              </div>
            )}
          </div>

          <p className="flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            <span>API key নিরাপদে লুকানো আছে। নতুন key বসাতে “পরিবর্তন করুন” বাটনে চাপুন।</span>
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

          {/* API Key (Always fresh empty input when editing) */}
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
                  আগের key সেভ করা আছে ({savedMaskedKey}) — নতুন key লিখলে সেটি বদলে যাবে
                </span>
              )}
            </div>
            <input
              id="live-data-api-key"
              type="password"
              autoComplete="new-password"
              maxLength={300}
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder={savedHasKey ? 'নতুন API key লিখুন (ঐচ্ছিক)' : 'আপনার API key লিখুন'}
              className="xona-input font-mono text-sm"
            />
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
        </form>
      )}

      {/* Honest Worker Note */}
      <p className="mt-6 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
        এই সংযোগ পরের ধাপে Worker দিয়ে চালু হবে; এখন সেটিং সেভ করে রাখুন।
      </p>
    </section>
  );
}
