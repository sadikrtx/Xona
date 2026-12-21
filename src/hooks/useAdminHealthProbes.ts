import { useCallback, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { resolveDemoStatusMeta, resolvePayVerifyStatusMeta } from '../lib/adminOpsUtils';
import { formatBnNumber } from '../lib/billingUtils';
import { parseDateValue } from '../lib/callHistoryUtils';
import { ACTIVE_FIREBASE_PROJECT_ID } from '../lib/environment';
import { adminDb as db } from '../lib/firebase';
import { evaluatePublicDemoAvailability } from '../lib/launchDefaults';

export interface ProbeStatus {
  ok: boolean;
  latencyMs: number;
  detail: string;
}

export interface AdminHealthSnapshot {
  checking: boolean;
  isPending: boolean;
  workerProbe: ProbeStatus | null;
  firestoreProbe: ProbeStatus | null;
  widgetProbe: { ok: boolean; detail: string } | null;
  payVerifyLoaded: boolean;
  payVerifyStatusMeta: ReturnType<typeof resolvePayVerifyStatusMeta>;
  demoAvailability: ReturnType<typeof evaluatePublicDemoAvailability>;
  demoStatusMeta: ReturnType<typeof resolveDemoStatusMeta>;
  lastBackupDate: Date | null;
  backupOk: boolean;
  has2fa: boolean;
  healthyCount: number;
  totalCount: number;
  lastCheckedAt: string | null;
  runLiveProbes: () => Promise<void>;
}

/**
 * Single source of truth for Super Admin platform health probes.
 * Shared by both the Control Center Dashboard and System Health view so counts
 * and verdicts never diverge.
 */
export function useAdminHealthProbes(enabled = true): AdminHealthSnapshot {
  const { adminTotpEnabled } = useAuth();
  const { workerUrl, launchSettings, demoUsage, lastBackupAt, platformSecurity } = useSiteSettings();

  const [checking, setChecking] = useState(false);
  const [workerProbe, setWorkerProbe] = useState<ProbeStatus | null>(null);
  const [firestoreProbe, setFirestoreProbe] = useState<ProbeStatus | null>(null);
  const [widgetProbe, setWidgetProbe] = useState<{ ok: boolean; detail: string } | null>(null);
  const [privatePayverify, setPrivatePayverify] = useState<Record<string, unknown> | null>(null);
  const [payVerifyLoaded, setPayVerifyLoaded] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const unsub = onSnapshot(
      doc(db, 'settings', 'privatePayverify'),
      (snap) => {
        setPrivatePayverify(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
        setPayVerifyLoaded(true);
      },
      () => {
        setPrivatePayverify(null);
        setPayVerifyLoaded(true);
      },
    );
    return () => unsub();
  }, [enabled]);

  const demoAvailability = evaluatePublicDemoAvailability({
    launchSettings,
    workerUrl,
    demoUsage,
  });
  const demoStatusMeta = resolveDemoStatusMeta(demoAvailability.available);

  const payVerifyStatusMeta = resolvePayVerifyStatusMeta({
    enabled: privatePayverify?.enabled === true,
    apiBaseUrl: typeof privatePayverify?.apiBaseUrl === 'string' ? privatePayverify.apiBaseUrl : '',
    webUrl: typeof privatePayverify?.webUrl === 'string' ? privatePayverify.webUrl : '',
    storeId: typeof privatePayverify?.storeId === 'string' ? privatePayverify.storeId : '',
    storeKey: typeof privatePayverify?.storeKey === 'string' ? privatePayverify.storeKey : '',
    webhookSecret:
      typeof privatePayverify?.webhookSecret === 'string' ? privatePayverify.webhookSecret : '',
  });

  const runLiveProbes = useCallback(async () => {
    if (!enabled) return;
    setChecking(true);

    const fsStart = performance.now();
    try {
      await getDoc(doc(db, 'settings', 'site'));
      const fsLatency = Math.max(1, Math.round(performance.now() - fsStart));
      setFirestoreProbe({
        ok: true,
        latencyMs: fsLatency,
        detail: `Firestore (${ACTIVE_FIREBASE_PROJECT_ID}) সফল · ${formatBnNumber(fsLatency)} মি.সে.`,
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
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      const wStart = performance.now();
      try {
        const res = await fetch(`${cleanWorker}/health`, {
          method: 'GET',
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        const wLatency = Math.max(1, Math.round(performance.now() - wStart));
        const ok = Boolean(res.ok && data?.ok !== false);
        setWorkerProbe({
          ok,
          latencyMs: wLatency,
          detail: ok
            ? `HTTP ${formatBnNumber(res.status)} · ${formatBnNumber(wLatency)} মি.সে.`
            : `HTTP ${formatBnNumber(res.status)} — অকার্যকর সাড়া`,
        });
      } catch {
        setWorkerProbe({
          ok: false,
          latencyMs: Math.round(performance.now() - wStart),
          detail: 'সংযোগ ব্যর্থ বা টাইমআউট',
        });
      } finally {
        window.clearTimeout(timer);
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
  }, [enabled, workerUrl]);

  useEffect(() => {
    if (!enabled) return;
    void runLiveProbes();
  }, [enabled, runLiveProbes]);

  const lastBackupDate = parseDateValue(lastBackupAt);
  const backupAgeDays = lastBackupDate
    ? Math.floor((Date.now() - lastBackupDate.getTime()) / (24 * 60 * 60 * 1000))
    : null;
  const backupOk = Boolean(lastBackupDate && backupAgeDays !== null && backupAgeDays <= 30);
  const has2fa = Boolean(adminTotpEnabled || platformSecurity.adminTotpEnabled);
  const payverifyOk = payVerifyStatusMeta.state === 'active';

  const isPending =
    workerProbe === null || firestoreProbe === null || widgetProbe === null || !payVerifyLoaded;

  const scopeStatuses = [
    Boolean(workerProbe?.ok),
    Boolean(firestoreProbe?.ok),
    payverifyOk,
    Boolean(widgetProbe?.ok),
    backupOk,
    has2fa,
  ];
  const healthyCount = scopeStatuses.filter(Boolean).length;

  return {
    checking,
    isPending,
    workerProbe,
    firestoreProbe,
    widgetProbe,
    payVerifyLoaded,
    payVerifyStatusMeta,
    demoAvailability,
    demoStatusMeta,
    lastBackupDate,
    backupOk,
    has2fa,
    healthyCount,
    totalCount: scopeStatuses.length,
    lastCheckedAt,
    runLiveProbes,
  };
}
