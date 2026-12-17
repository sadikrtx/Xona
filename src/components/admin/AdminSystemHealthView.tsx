import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  CreditCard,
  Database,
  ExternalLink,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  logAdminAudit,
  resolveDemoStatusMeta,
  resolvePayVerifyStatusMeta,
  SYSTEM_HEALTH_SCOPE_LABELS,
} from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { ACTIVE_FIREBASE_PROJECT_ID } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
import { evaluatePublicDemoAvailability } from '../../lib/launchDefaults';
import { parseDateValue } from '../../lib/callHistoryUtils';
import {
  formatBanglaDateTime,
  type SystemIncidentRecord,
  type SystemIncidentSeverity,
  type SystemIncidentStatus,
} from '../../types/xona';

const COMPONENT_LABELS: Record<SystemIncidentRecord['component'], string> = {
  worker: 'Brain Worker (ভয়েস)',
  firestore: 'Firestore ডাটাবেস',
  billing: 'পেমেন্ট / PayVerify',
  widget: 'ওয়েবসাইট উইজেট',
  telephony: '096 / SIP টেলিফোনি',
  platform: 'প্ল্যাটফর্ম ওয়েব',
};

const STATUS_LABELS: Record<SystemIncidentStatus, string> = {
  investigating: 'তদন্ত চলছে',
  identified: 'কারণ শনাক্ত',
  monitoring: 'পর্যবেক্ষণে',
  resolved: 'সমাধান হয়েছে',
};

const SEVERITY_LABELS: Record<SystemIncidentSeverity, string> = {
  minor: 'সাধারণ',
  major: 'গুরুতর',
  critical: 'জরুরি',
};

export function AdminSystemHealthView() {
  const { adminUser, adminTotpEnabled } = useAuth();
  const { workerUrl, launchSettings, demoUsage, lastBackupAt, platformSecurity } = useSiteSettings();

  const [checking, setChecking] = useState(false);
  const [workerProbe, setWorkerProbe] = useState<{
    ok: boolean;
    latencyMs: number;
    detail: string;
  } | null>(null);
  const [firestoreProbe, setFirestoreProbe] = useState<{
    ok: boolean;
    latencyMs: number;
    detail: string;
  } | null>(null);
  const [widgetProbe, setWidgetProbe] = useState<{
    ok: boolean;
    detail: string;
  } | null>(null);
  const [privatePayverify, setPrivatePayverify] = useState<Record<string, unknown> | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  const [incidents, setIncidents] = useState<SystemIncidentRecord[]>([]);
  const [loadingIncidents, setLoadingIncidents] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [component, setComponent] = useState<SystemIncidentRecord['component']>('worker');
  const [severity, setSeverity] = useState<SystemIncidentSeverity>('minor');
  const [details, setDetails] = useState('');
  const [savingIncident, setSavingIncident] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const demoAvailability = evaluatePublicDemoAvailability({
    launchSettings,
    workerUrl,
    demoUsage,
  });
  const demoStatusMeta = resolveDemoStatusMeta(demoAvailability.available);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'privatePayverify'),
      (snap) => {
        setPrivatePayverify(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
      },
      () => setPrivatePayverify(null),
    );
    return () => unsub();
  }, []);

  const payVerifyStatusMeta = resolvePayVerifyStatusMeta({
    enabled: privatePayverify?.enabled === true,
    storeId: typeof privatePayverify?.storeId === 'string' ? privatePayverify.storeId : '',
    storeKey: typeof privatePayverify?.storeKey === 'string' ? privatePayverify.storeKey : '',
    webhookSecret:
      typeof privatePayverify?.webhookSecret === 'string' ? privatePayverify.webhookSecret : '',
  });

  const runLiveProbes = useCallback(async () => {
    setChecking(true);
    const fsStart = performance.now();
    try {
      await getDoc(doc(db, 'settings', 'site'));
      const fsLatency = Math.max(1, Math.round(performance.now() - fsStart));
      setFirestoreProbe({
        ok: true,
        latencyMs: fsLatency,
        detail: `Firestore (${ACTIVE_FIREBASE_PROJECT_ID}) সফল · ${formatBnNumber(fsLatency)} ms`,
      });
    } catch (err) {
      setFirestoreProbe({
        ok: false,
        latencyMs: Math.round(performance.now() - fsStart),
        detail: err instanceof Error ? err.message : 'Firestore পড়া যায়নি',
      });
    }

    try {
      const widgetSnap = await getDocs(query(collection(db, 'publicWidgets'), limit(5)));
      setWidgetProbe({
        ok: widgetSnap.size > 0,
        detail:
          widgetSnap.size > 0
            ? `${formatBnNumber(widgetSnap.size)}+টি পাবলিক উইজেট সক্রিয়`
            : 'কোনো পাবলিক উইজেট পাওয়া যায়নি',
      });
    } catch (err) {
      setWidgetProbe({
        ok: false,
        detail: err instanceof Error ? err.message : 'উইজেট তালিকা পড়া যায়নি',
      });
    }

    const cleanWorker = workerUrl.trim().replace(/\/+$/, '');
    if (!cleanWorker) {
      setWorkerProbe({
        ok: false,
        latencyMs: 0,
        detail: 'Worker URL সেট করা নেই',
      });
    } else {
      const wStart = performance.now();
      try {
        const res = await fetch(`${cleanWorker}/health`, { method: 'GET' });
        const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        const wLatency = Math.max(1, Math.round(performance.now() - wStart));
        const ok = Boolean(res.ok && data?.ok !== false);
        setWorkerProbe({
          ok,
          latencyMs: wLatency,
          detail: ok
            ? `HTTP ${res.status} · ${formatBnNumber(wLatency)} ms`
            : `HTTP ${res.status} — অকার্যকর সাড়া`,
        });
      } catch {
        setWorkerProbe({
          ok: false,
          latencyMs: Math.round(performance.now() - wStart),
          detail: 'Worker /health সংযোগ ব্যর্থ',
        });
      }
    }

    setLastCheckedAt(
      new Intl.DateTimeFormat('bn-BD', {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date()),
    );
    setChecking(false);
  }, [workerUrl]);

  useEffect(() => {
    void runLiveProbes();
  }, [runLiveProbes]);

  useEffect(() => {
    const q = query(collection(db, 'systemIncidents'), orderBy('createdAt', 'desc'), limit(40));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setIncidents(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SystemIncidentRecord, 'id'>),
          })),
        );
        setLoadingIncidents(false);
      },
      () => {
        setIncidents([]);
        setLoadingIncidents(false);
      },
    );
    return () => unsub();
  }, []);

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser?.email || title.trim().length < 2 || details.trim().length < 2) return;
    setSavingIncident(true);
    setFeedback(null);
    try {
      const ref = doc(collection(db, 'systemIncidents'));
      await setDoc(ref, {
        title: title.trim().slice(0, 180),
        component,
        severity,
        status: 'investigating',
        details: details.trim().slice(0, 1500),
        resolutionNote: null,
        actorEmail: adminUser.email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        resolvedAt: null,
      });
      void logAdminAudit(db, {
        action: 'incident_create',
        category: 'incident',
        targetType: 'incident',
        targetId: ref.id,
        targetLabel: title.trim(),
        details: `${COMPONENT_LABELS[component]} (${SEVERITY_LABELS[severity]}) — ${details.trim().slice(0, 200)}`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setTitle('');
      setDetails('');
      setShowCreateForm(false);
      setFeedback('নতুন ইনসিডেন্ট লগ যুক্ত হয়েছে।');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'ইনসিডেন্ট সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingIncident(false);
    }
  };

  const handleAdvanceStatus = async (
    inc: SystemIncidentRecord,
    nextStatus: SystemIncidentStatus,
  ) => {
    if (!adminUser?.email) return;
    setUpdatingId(inc.id);
    try {
      await updateDoc(doc(db, 'systemIncidents', inc.id), {
        status: nextStatus,
        actorEmail: adminUser.email,
        updatedAt: serverTimestamp(),
        resolvedAt: nextStatus === 'resolved' ? serverTimestamp() : null,
      });
      void logAdminAudit(db, {
        action: `incident_${nextStatus}`,
        category: 'incident',
        targetType: 'incident',
        targetId: inc.id,
        targetLabel: inc.title,
        details: `স্ট্যাটাস পরিবর্তন: ${STATUS_LABELS[inc.status]} → ${STATUS_LABELS[nextStatus]}`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const openIncidentsCount = incidents.filter((i) => i.status !== 'resolved').length;
  const lastBackupDate = parseDateValue(lastBackupAt);
  const backupAgeDays = lastBackupDate
    ? Math.floor((Date.now() - lastBackupDate.getTime()) / (24 * 60 * 60 * 1000))
    : null;
  const backupOk = Boolean(lastBackupDate && backupAgeDays !== null && backupAgeDays <= 30);
  const has2fa = Boolean(adminTotpEnabled || platformSecurity.adminTotpEnabled);
  const payverifyOk = payVerifyStatusMeta.state === 'active';
  const scopeStatuses = [
    Boolean(workerProbe?.ok),
    Boolean(firestoreProbe?.ok),
    payverifyOk,
    Boolean(widgetProbe?.ok),
    backupOk,
    has2fa,
  ];
  const healthyCount = scopeStatuses.filter(Boolean).length;
  const allNormal =
    workerProbe !== null &&
    firestoreProbe !== null &&
    widgetProbe !== null &&
    healthyCount === scopeStatuses.length &&
    openIncidentsCount === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
            সক্রিয় ইনসিডেন্ট: {formatBnNumber(openIncidentsCount)}টি{lastCheckedAt ? ` · সর্বশেষ চেক: ${lastCheckedAt}` : ''}
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সিস্টেম হেলথ ও ইনসিডেন্ট ম্যানেজমেন্ট
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={checking}
            onClick={() => void runLiveProbes()}
            className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>আবার পরীক্ষা করুন</span>
          </button>
          <Link to="/status" className="xona-btn-secondary px-4 py-2 text-xs">
            <ExternalLink className="h-3.5 w-3.5" />
            <span>পাবলিক স্ট্যাটাস পেজ</span>
          </Link>
        </div>
      </div>

      {/* Overall System Health Scope Banner (never claims সব স্বাভাবিক unless all 6 pass + 0 open incidents) */}
      <div
        className={`xona-glass p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
          allNormal
            ? 'border-[#2FBF71]/35 bg-[#2FBF71]/[0.06]'
            : 'border-[#E9A426]/40 bg-[#E9A426]/[0.06]'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {allNormal ? (
            <CheckCircle2 className="h-5 w-5 text-[#2FBF71] shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-[#E9A426] shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {workerProbe === null || firestoreProbe === null || widgetProbe === null
                ? 'সিস্টেম স্বাস্থ্য যাচাই হচ্ছে...'
                : allNormal
                  ? 'সব স্বাভাবিক — পর্যবেক্ষণাধীন ৬টি সেবাই সচল'
                  : `মনোযোগ প্রয়োজন (${formatBnNumber(healthyCount)}/${formatBnNumber(scopeStatuses.length)}টি স্বাভাবিক${openIncidentsCount > 0 ? ` · ${formatBnNumber(openIncidentsCount)}টি খোলা ইনসিডেন্ট` : ''})`}
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
              পর্যবেক্ষণ পরিসর: {SYSTEM_HEALTH_SCOPE_LABELS.join(' · ')}
            </p>
          </div>
        </div>
        <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] shrink-0">
          পাবলিক ডেমো: {demoStatusMeta.labelBn}
        </span>
      </div>

      {/* Live Infrastructure Probe Strip (All 6 Scoped Components) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <Server className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>Brain Worker (/health)</span>
            </span>
            {workerProbe?.ok ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#E4572E]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {workerProbe === null ? 'যাচাই হচ্ছে...' : workerProbe.ok ? 'সচল' : 'সমস্যা শনাক্ত'}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {workerProbe?.detail || workerUrl || '—'}
          </p>
        </div>

        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <Database className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>Firestore ({ACTIVE_FIREBASE_PROJECT_ID})</span>
            </span>
            {firestoreProbe?.ok ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#E4572E]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {firestoreProbe === null ? 'যাচাই হচ্ছে...' : firestoreProbe.ok ? 'সচল' : 'সমস্যা শনাক্ত'}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {firestoreProbe?.detail || '—'}
          </p>
        </div>

        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <CreditCard className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>PayVerify ওয়েবহুক</span>
            </span>
            {payverifyOk ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#E9A426]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {payVerifyStatusMeta.labelBn}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            {payverifyOk
              ? 'স্বয়ংক্রিয় গেটওয়ে ও ওয়েবহুক সক্রিয়'
              : payVerifyStatusMeta.state === 'configured'
                ? 'ক্রেডেনশিয়াল সেট করা আছে, তবে চালু করা হয়নি'
                : 'পেমেন্ট সেটিংস থেকে PayVerify কনফিগার করুন'}
          </p>
        </div>

        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <Layers className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>উইজেট (Widget)</span>
            </span>
            {widgetProbe?.ok ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#E9A426]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {widgetProbe === null ? 'যাচাই হচ্ছে...' : widgetProbe.ok ? 'সচল' : 'উইজেট অনুপস্থিত'}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {widgetProbe?.detail || '—'} · পাবলিক ডেমো: {demoStatusMeta.labelBn} (বাজেট বাকি: {formatBnNumber(Math.round(demoAvailability.budgetRemainingMinutes))} মিনিট)
          </p>
        </div>

        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <Archive className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>প্ল্যাটফর্ম ব্যাকআপ</span>
            </span>
            {backupOk ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#E9A426]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {backupOk ? 'সুরক্ষিত' : lastBackupDate ? 'পুরনো ব্যাকআপ' : 'ব্যাকআপ বাকি'}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {lastBackupDate
              ? `সর্বশেষ: ${formatBanglaDateTime(lastBackupAt)}`
              : 'সেটিংস থেকে প্রথম JSON ব্যাকআপ ডাউনলোড করুন'}
          </p>
        </div>

        <div className="xona-glass p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <KeyRound className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>সুপার অ্যাডমিন 2FA</span>
            </span>
            {has2fa ? (
              <CheckCircle2 className="h-4 w-4 text-[#2FBF71]" />
            ) : (
              <Activity className="h-4 w-4 text-[#E9A426]" />
            )}
          </div>
          <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {has2fa ? 'চালু' : 'বন্ধ'}
          </p>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            {has2fa
              ? 'অথেনটিকেটর TOTP সুরক্ষা সক্রিয় আছে'
              : 'সুপার অ্যাডমিন সুরক্ষায় 2FA চালু করা সুপারিশকৃত'}
          </p>
        </div>
      </div>

      {/* Incidents Section */}
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ইনসিডেন্ট ও সার্ভিস লগ
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{showCreateForm ? 'ফর্ম বন্ধ করুন' : 'নতুন ইনসিডেন্ট লগ'}</span>
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-3.5 py-2.5 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB]">
            {feedback}
          </div>
        )}

        {showCreateForm && (
          <form
            onSubmit={handleCreateIncident}
            className="rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-1">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  কম্পোনেন্ট
                </label>
                <select
                  value={component}
                  onChange={(e) => setComponent(e.target.value as SystemIncidentRecord['component'])}
                  className="xona-input text-xs"
                >
                  {Object.entries(COMPONENT_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  গুরুত্ব
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as SystemIncidentSeverity)}
                  className="xona-input text-xs"
                >
                  <option value="minor">সাধারণ (Minor)</option>
                  <option value="major">গুরুতর (Major)</option>
                  <option value="critical">জরুরি (Critical)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  শিরোনাম
                </label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="যেমন: Worker ভয়েস কল লেটেন্সি বৃদ্ধি"
                  className="xona-input text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                বিস্তারিত বিবরণ ও প্রভাব
              </label>
              <textarea
                rows={2}
                required
                maxLength={1500}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="কোন সার্ভিসে কী সমস্যা হচ্ছে এবং সমাধানের পদক্ষেপ কী..."
                className="xona-input text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={savingIncident}
                className="xona-btn-primary px-5 py-2 text-xs cursor-pointer disabled:opacity-50"
              >
                {savingIncident && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>ইনসিডেন্ট যুক্ত করুন</span>
              </button>
            </div>
          </form>
        )}

        {loadingIncidents ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>ইনসিডেন্ট তালিকা লোড হচ্ছে...</span>
          </div>
        ) : incidents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#2FBF71]/35 bg-[#2FBF71]/6 p-6 text-center space-y-1">
            <CheckCircle2 className="h-7 w-7 mx-auto text-[#2FBF71]" />
            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কোনো সক্রিয় বা অতীত ইনসিডেন্ট নেই
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              সব সিস্টেম স্বাভাবিকভাবে চলছে। কোনো সমস্যা হলে উপর থেকে নতুন ইনসিডেন্ট লগ করতে পারবেন।
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {incidents.map((inc) => (
              <div
                key={inc.id}
                className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`font-bold ${
                        inc.status === 'resolved'
                          ? 'text-[#2FBF71]'
                          : inc.severity === 'critical'
                            ? 'text-[#E4572E]'
                            : 'text-[#E9A426]'
                      }`}
                    >
                      {STATUS_LABELS[inc.status]}
                    </span>
                    <span className="text-[#4C7169] dark:text-[#B9CFC9]">·</span>
                    <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      {COMPONENT_LABELS[inc.component]}
                    </span>
                    <span className="text-[#4C7169] dark:text-[#B9CFC9]">·</span>
                    <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {formatBanglaDateTime(inc.createdAt)}
                    </span>
                  </div>
                  <p className="font-semibold text-sm text-[#06231E] dark:text-[#FAF6F0]">
                    {inc.title}
                  </p>
                  <p className="text-xs text-[#355952] dark:text-[#B9CFC9]">{inc.details}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {inc.status !== 'monitoring' && inc.status !== 'resolved' && (
                    <button
                      type="button"
                      disabled={updatingId === inc.id}
                      onClick={() => void handleAdvanceStatus(inc, 'monitoring')}
                      className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                    >
                      পর্যবেক্ষণে নিন
                    </button>
                  )}
                  {inc.status !== 'resolved' ? (
                    <button
                      type="button"
                      disabled={updatingId === inc.id}
                      onClick={() => void handleAdvanceStatus(inc, 'resolved')}
                      className="xona-btn-primary px-3.5 py-1.5 text-xs cursor-pointer"
                    >
                      সমাধান চিহ্নিত করুন
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={updatingId === inc.id}
                      onClick={() => void handleAdvanceStatus(inc, 'investigating')}
                      className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                    >
                      পুনরায় খুলুন
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
