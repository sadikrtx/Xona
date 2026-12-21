import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Cpu,
  Loader2,
  Lock,
  Pencil,
  Save,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import {
  ACTIVE_FIREBASE_PROJECT_ID,
  IS_TEST,
  isProductionWorkerUrl,
} from '../../lib/environment';
import { adminDb } from '../../lib/firebase';

type HealthStatus =
  | { state: 'ok'; message: string; rawDetail: string; timeLabel: string }
  | { state: 'missing_secrets'; message: string; secrets: string[]; rawDetail: string; timeLabel: string }
  | { state: 'error'; message: string; rawDetail?: string; timeLabel: string };

function maskWorkerUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname;
    const parts = host.split('.');
    if (parts.length >= 2) {
      const first = parts[0];
      const prefix = first.slice(0, Math.min(4, first.length));
      const maskedHost = `${prefix}••••••••.${parts.slice(1).join('.')}`;
      return `${parsed.protocol}//${maskedHost}`;
    }
    return `${parsed.protocol}//${host.slice(0, 4)}••••••••`;
  } catch {
    return `${trimmed.slice(0, 14)}••••••••`;
  }
}

export function BrainWorkerCard({ id = 'settings-worker' }: { id?: string }) {
  const { adminUser } = useAuth();
  const { workerUrl, settingsLoaded, updateWorkerUrl } = useSiteSettings();

  const [editing, setEditing] = useState(false);
  const [draftUrl, setDraftUrl] = useState(workerUrl);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [healthResult, setHealthResult] = useState<HealthStatus | null>(null);

  // Sync draftUrl from Firestore without clobbering active edits; lock when saved value exists
  useEffect(() => {
    if (!settingsLoaded) return;
    if (!editing) {
      setDraftUrl(workerUrl);
    }
  }, [workerUrl, settingsLoaded, editing]);

  const showEditForm = !workerUrl || editing;

  const handleOpenEdit = () => {
    setDraftUrl(workerUrl);
    setErrorMsg(null);
    setSavedNotice(false);
    setEditing(true);
  };

  const handleCancel = () => {
    setDraftUrl(workerUrl);
    setErrorMsg(null);
    setEditing(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedNotice(false);
    setHealthResult(null);

    const trimmed = draftUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
      setErrorMsg('Worker-এর https:// ঠিকানা লিখুন।');
      return;
    }
    if (!trimmed.startsWith('https://')) {
      setErrorMsg('Worker URL অবশ্যই https:// দিয়ে শুরু হতে হবে।');
      return;
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || !parsed.hostname) {
        setErrorMsg('সঠিক https:// Worker URL লিখুন।');
        return;
      }
    } catch {
      setErrorMsg('সঠিক https:// Worker URL লিখুন।');
      return;
    }

    if (IS_TEST && isProductionWorkerUrl(trimmed)) {
      setErrorMsg(
        'TEST পরিবেশে প্রোডাকশন Worker URL (xona.muktasadik8.workers.dev) ব্যবহার করা যাবে না — আলাদা TEST Worker URL দিন।',
      );
      return;
    }

    setSaving(true);
    try {
      const prevMasked = workerUrl ? maskWorkerUrl(workerUrl) : 'সেট নেই';
      await updateWorkerUrl(trimmed);
      if (adminUser?.email) {
        void logAdminAudit(adminDb, {
          action: 'update_worker_url',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'Brain Worker URL',
          details: `${prevMasked} → ${maskWorkerUrl(trimmed)}`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      setDraftUrl(trimmed);
      setEditing(false);
      setSavedNotice(true);
    } catch (err) {
      const msg =
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Worker URL সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।';
      setErrorMsg(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleHealthTest = async () => {
    const targetBase = workerUrl.trim().replace(/\/+$/, '');
    if (!targetBase) return;

    setTesting(true);
    setHealthResult(null);
    setErrorMsg(null);

    const timeLabel = new Intl.DateTimeFormat('bn-BD', {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 10000);

    try {
      const res = await fetch(`${targetBase}/health`, {
        method: 'GET',
        signal: controller.signal,
      });

      const rawText = await res.text();
      let payload: Record<string, unknown> | null = null;
      try {
        payload = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
      } catch {
        payload = null;
      }
      const rawDetail = `HTTP ${res.status} · ${rawText.trim().slice(0, 300) || '(empty body)'}`;

      const missingSecrets = Array.isArray(payload?.missingSecrets)
        ? payload.missingSecrets.filter((s): s is string => typeof s === 'string' && s.length > 0)
        : [];

      if (missingSecrets.length > 0) {
        setHealthResult({
          state: 'missing_secrets',
          message: 'Worker সাড়া দিয়েছে, তবে কিছু সিক্রেট কনফিগার করা হয়নি:',
          secrets: missingSecrets,
          rawDetail,
          timeLabel,
        });
      } else if (res.ok && payload && payload.ok === true) {
        const version =
          typeof payload.version === 'string' && payload.version.trim()
            ? ` (v${payload.version.trim()})`
            : '';

        // Probe POST /v1/session with a non-existent key to verify Firestore Admin access
        // without minting a Gemini token or consuming any tenant minutes.
        let sessionDetail = '';
        let sessionCrash = false;
        try {
          const probeRes = await fetch(`${targetBase}/v1/session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ widgetKey: '__xona_health_probe__' }),
            signal: controller.signal,
          });
          const probeText = await probeRes.text();
          let probePayload: Record<string, unknown> | null = null;
          try {
            probePayload = probeText ? (JSON.parse(probeText) as Record<string, unknown>) : null;
          } catch {
            probePayload = null;
          }
          const probeCode =
            typeof probePayload?.code === 'string' ? probePayload.code : '';
          sessionDetail = ` · /v1/session HTTP ${probeRes.status}${probeCode ? ` (${probeCode})` : ''}`;
          if (probeRes.status >= 500 || probeCode === 'server_error') {
            sessionCrash = true;
          }
        } catch (probeErr) {
          sessionCrash = true;
          sessionDetail = ` · /v1/session প্রোব ব্যর্থ (${probeErr instanceof Error ? probeErr.message : 'network'})`;
        }

        if (sessionCrash) {
          setHealthResult({
            state: 'error',
            message: `Worker /health সচল${version}, কিন্তু /v1/session HTTP 500 ত্রুটি দিচ্ছে — Cloudflare Worker-এ ${ACTIVE_FIREBASE_PROJECT_ID} প্রোজেক্টের Firebase Service Account সিক্রেট ও GEMINI_API_KEY আপডেট করে পুনরায় ডিপ্লয় করুন।`,
            rawDetail: `${rawDetail}${sessionDetail}`,
            timeLabel,
          });
        } else {
          setHealthResult({
            state: 'ok',
            message: `সংযোগ ঠিক আছে — Brain Worker ও Firestore সেশন প্রোব সচল${version}`,
            rawDetail: `${rawDetail}${sessionDetail}`,
            timeLabel,
          });
        }
      } else if (res.ok && payload && payload.ok === false) {
        const detail =
          typeof payload.message === 'string' && payload.message.trim()
            ? payload.message.trim()
            : 'Worker প্রস্তুত নয়';
        setHealthResult({
          state: 'error',
          message: detail,
          rawDetail,
          timeLabel,
        });
      } else if (res.ok) {
        setHealthResult({
          state: 'error',
          message: 'সার্ভার সাড়া দিয়েছে, তবে সঠিক health ডেটা মেলেনি',
          rawDetail,
          timeLabel,
        });
      } else {
        setHealthResult({
          state: 'error',
          message: `Worker সাড়া দেয়নি (HTTP ${res.status})`,
          rawDetail,
          timeLabel,
        });
      }
    } catch (err) {
      setHealthResult({
        state: 'error',
        message: 'Worker-এ পৌঁছানো যায়নি — URL বা নেটওয়ার্ক যাচাই করুন',
        rawDetail: err instanceof Error ? err.message : undefined,
        timeLabel,
      });
    } finally {
      window.clearTimeout(timeoutId);
      setTesting(false);
    }
  };

  const statusBadge = !workerUrl.trim()
    ? {
        label: 'সংযোগ হয়নি',
        tone: 'bg-[#0E6B5C]/10 text-[#4C7169] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]',
      }
    : healthResult && healthResult.state !== 'ok'
      ? { label: 'বন্ধ', tone: 'bg-[#E4572E]/15 text-[#B53714] dark:text-[#FFB09A]' }
      : { label: 'চালু', tone: 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]' };

  return (
    <section
      id={id}
      className="scroll-mt-28 xona-glass p-6 sm:p-7 flex flex-col justify-between space-y-5"
    >
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Cpu className="h-4 w-4" strokeWidth={1.8} />
              <span>কানেকশন</span>
            </p>
            <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              Brain Worker
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap ${statusBadge.tone}`}>
              {statusBadge.label}
            </span>
            {!showEditForm && (
              <button
                type="button"
                onClick={handleOpenEdit}
                className="xona-btn-secondary px-3.5 py-1.5 text-xs cursor-pointer whitespace-nowrap"
              >
                <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>এডিট</span>
              </button>
            )}
          </div>
        </div>

        <p className="mt-3 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          Cloudflare-এ চলা <span className="font-mono text-xs">xona-brain</span> Worker-এর বেস URL। সব লাইভ কল সেশন ও মিনিট হিসাব এই Worker-এর মাধ্যমে চলে।
        </p>

        {!settingsLoaded ? (
          <div className="mt-6 h-12 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 animate-pulse" />
        ) : !showEditForm ? (
          /* Locked Saved View */
          <div className="mt-6 space-y-5">
            <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 px-4 py-3.5">
              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1">
                <Lock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
                <span>Worker Base URL · সংরক্ষিত ও লক করা (মাস্ক করা)</span>
              </p>
              <p className="font-mono text-xs sm:text-sm text-[#0E6B5C] dark:text-[#E9A426] break-all">
                {maskWorkerUrl(workerUrl)}
              </p>
            </div>

            {savedNotice && (
              <p className="inline-flex items-center gap-1.5 text-sm text-[#2FBF71]">
                <Check className="h-4 w-4" strokeWidth={2.2} />
                <span>Worker URL সংরক্ষিত হয়েছে।</span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleHealthTest()}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                {testing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>টেস্ট হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Activity className="h-4 w-4" strokeWidth={2} />
                    <span>Worker টেস্ট করুন</span>
                  </>
                )}
              </button>
            </div>

            {healthResult && (
              <div
                role="status"
                className={`rounded-2xl border px-4 py-3 text-sm space-y-1.5 ${
                  healthResult.state === 'ok'
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#197B47] dark:text-[#7CE8AB]'
                    : healthResult.state === 'missing_secrets'
                      ? 'border-[#E9A426]/50 bg-[#E9A426]/12 text-[#8F5F09] dark:text-[#F6CB73]'
                      : 'border-[#E4572E]/45 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
                }`}
              >
                <div className="flex items-start gap-2 font-semibold">
                  {healthResult.state === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                  ) : healthResult.state === 'missing_secrets' ? (
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                  )}
                  <span>
                    {healthResult.message} ({healthResult.timeLabel})
                  </span>
                </div>
                {healthResult.state === 'missing_secrets' && (
                  <p className="font-mono text-xs pl-6 break-all">
                    {healthResult.secrets.join(', ')}
                  </p>
                )}
                {healthResult.rawDetail && (
                  <p className="font-mono text-[11px] pl-6 opacity-85 break-all">
                    {healthResult.rawDetail}
                  </p>
                )}
              </div>
            )}

            <p className="flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
              <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
              <span>URL সুরক্ষিত আছে — বদলাতে উপরের “এডিট” বাটনে চাপুন।</span>
            </p>
          </div>
        ) : (
          /* Edit / Initial Setup Form */
          <form onSubmit={handleSave} className="mt-6 space-y-4">
            <div>
              <div className="flex items-center gap-2 mb-1.5">
                <label
                  htmlFor="admin-worker-url"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
                >
                  Worker Base URL (workerUrl)
                </label>
                {!draftUrl.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                id="admin-worker-url"
                type="url"
                maxLength={500}
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder={
                  IS_TEST
                    ? 'যেমন: https://xona-test.muktasadik8.workers.dev'
                    : 'যেমন: https://xona.muktasadik8.workers.dev'
                }
                className="xona-input font-mono text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>

            {errorMsg && (
              <p className="text-sm text-[#E4572E]" role="alert">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={saving}
                className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>সংরক্ষণ করুন</span>
                  </>
                )}
              </button>

              {workerUrl && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleCancel}
                  className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
