import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Webhook,
  XCircle,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { db } from '../../lib/firebase';
import {
  buildWebhookTestPayload,
  generateIntegrationDocId,
  generateOneTimeApiKey,
  getEventLabel,
  getProviderLabel,
  hashIntegrationSecret,
  INTEGRATION_CATEGORY_TABS,
  INTEGRATION_EVENT_OPTIONS,
  INTEGRATION_PROVIDERS,
  isSafeIntegrationHttpsUrl,
  maskIntegrationSecret,
  type IntegrationCategory,
  type IntegrationProviderMeta,
} from '../../lib/integrationsUtils';
import { formatFreshnessBangla } from '../../lib/knowledgeMatchUtils';
import { maskWidgetKey } from '../../lib/publicWidgetSync';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type IntegrationEventKey,
  type IntegrationProviderId,
  type TenantApiKeyRecord,
  type TenantIntegrationRecord,
  type TenantRecord,
  type TenantWebhookLogRecord,
} from '../../types/xona';
import { IntegrationBrandLogo } from './IntegrationBrandLogo';

export type IntegrationsSubTab = 'connectors' | 'keys' | 'webhooks';

interface TenantIntegrationsTabProps {
  tenant: TenantRecord | null;
  currentUid: string;
  initialSubTab?: string;
  onSubTabChange: (sub: IntegrationsSubTab) => void;
  onSavedToast: (message: string) => void;
}

interface ProviderDraft {
  enabled: boolean;
  endpointUrl: string;
  storeDomain: string;
  events: IntegrationEventKey[];
}

interface OneTimeRevealBanner {
  title: string;
  subtitle: string;
  rawSecret: string;
  maskedLabel: string;
}

const API_SCOPE_OPTIONS = [
  { key: 'calls:read', label: 'কল ও সারাংশ পড়া' },
  { key: 'orders:sync', label: 'অর্ডার সিঙ্ক' },
  { key: 'webhooks:write', label: 'ওয়েববুক ইভেন্ট' },
  { key: 'knowledge:read', label: 'নলেজ বেস যাচাই' },
];

function getScopeLabel(scopeKey: string): string {
  return API_SCOPE_OPTIONS.find((s) => s.key === scopeKey)?.label ?? scopeKey;
}

function translateIntegrationFirestoreError(err: unknown, actionLabel: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: string }).code).toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message : '';
  if (code === 'permission-denied' || msg.toLowerCase().includes('permission-denied')) {
    return `${actionLabel} সম্ভব হয়নি (permission-denied)। আপনার প্রোজেক্টে আপডেটেড firestore.rules ডিপ্লয় করা আছে কিনা এবং আপনি ব্যবসার মালিক হিসেবে লগইন আছেন কিনা যাচাই করুন।`;
  }
  if (code === 'unavailable' || msg.toLowerCase().includes('unavailable')) {
    return `${actionLabel} সম্ভব হয়নি — ইন্টারনেট বা Firestore সংযোগ বিচ্ছিন্ন।`;
  }
  return msg
    ? `${actionLabel} ব্যর্থ হয়েছে: ${msg}`
    : `${actionLabel} ব্যর্থ হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।`;
}

export function TenantIntegrationsTab({
  tenant,
  currentUid,
  initialSubTab,
  onSubTabChange,
  onSavedToast,
}: TenantIntegrationsTabProps) {
  const { workerUrl } = useSiteSettings();
  const cleanWorkerUrl = workerUrl.trim().replace(/\/+$/, '');
  const tenantId = tenant?.tenantId ?? null;

  const activeSubTab: IntegrationsSubTab =
    initialSubTab === 'keys' || initialSubTab === 'webhooks' ? initialSubTab : 'connectors';

  const [categoryFilter, setCategoryFilter] = useState<'all' | IntegrationCategory>('all');
  const [integrationsMap, setIntegrationsMap] = useState<
    Partial<Record<IntegrationProviderId, TenantIntegrationRecord>>
  >({});
  const [apiKeys, setApiKeys] = useState<TenantApiKeyRecord[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<TenantWebhookLogRecord[]>([]);

  const [loadingIntegrations, setLoadingIntegrations] = useState(true);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Per-provider editable drafts
  const [drafts, setDrafts] = useState<Record<IntegrationProviderId, ProviderDraft>>(() => {
    const initial = {} as Record<IntegrationProviderId, ProviderDraft>;
    for (const meta of INTEGRATION_PROVIDERS) {
      initial[meta.id] = {
        enabled: false,
        endpointUrl: '',
        storeDomain: '',
        events: [...meta.defaultEvents],
      };
    }
    return initial;
  });
  const [expandedProvider, setExpandedProvider] = useState<IntegrationProviderId | null>(null);
  const [savingProvider, setSavingProvider] = useState<IntegrationProviderId | null>(null);
  const [rotatingSecretFor, setRotatingSecretFor] = useState<IntegrationProviderId | null>(null);
  const [testingProvider, setTestingProvider] = useState<IntegrationProviderId | null>(null);
  const [copiedEmbedFor, setCopiedEmbedFor] = useState<string | null>(null);
  const [providerErrors, setProviderErrors] = useState<
    Partial<Record<IntegrationProviderId, string>>
  >({});

  // One-time reveal banner (for newly created API key or rotated webhook signing secret)
  const [oneTimeReveal, setOneTimeReveal] = useState<OneTimeRevealBanner | null>(null);
  const [copiedReveal, setCopiedReveal] = useState(false);

  // API Key creation form state
  const [keyLabel, setKeyLabel] = useState('');
  const [keyProvider, setKeyProvider] = useState<IntegrationProviderId | 'general'>('general');
  const [keyScopes, setKeyScopes] = useState<string[]>(['calls:read', 'orders:sync']);
  const [creatingKey, setCreatingKey] = useState(false);
  const [keyFormError, setKeyFormError] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);

  // Webhook log filters & expansion
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'ok' | 'fail'>('all');
  const [logProviderFilter, setLogProviderFilter] = useState<IntegrationProviderId | 'all'>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const appOrigin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://xonacall.web.app';
  const rawWidgetKey = tenant?.widgetKey?.trim() || '';
  const maskedWidgetKey = rawWidgetKey ? maskWidgetKey(rawWidgetKey) : '';
  const fullEmbedCode = rawWidgetKey
    ? `<script src="${appOrigin}/widget.js" data-xona-key="${rawWidgetKey}" async></script>`
    : '';
  const maskedEmbedCode = maskedWidgetKey
    ? `<script src="${appOrigin}/widget.js" data-xona-key="${maskedWidgetKey}" async></script>`
    : '';

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to tenants/{tenantId}/integrations
  useEffect(() => {
    if (!tenantId) {
      setIntegrationsMap({});
      setLoadingIntegrations(false);
      return;
    }
    setLoadingIntegrations(true);
    const unsub = onSnapshot(
      query(collection(db, 'tenants', tenantId, 'integrations'), limit(20)),
      (snap) => {
        const nextMap: Partial<Record<IntegrationProviderId, TenantIntegrationRecord>> = {};
        snap.docs.forEach((d) => {
          const rec = {
            id: d.id as IntegrationProviderId,
            ...(d.data() as Omit<TenantIntegrationRecord, 'id'>),
          };
          nextMap[rec.id] = rec;
        });
        setIntegrationsMap(nextMap);
        setDrafts((prev) => {
          const updated = { ...prev };
          for (const meta of INTEGRATION_PROVIDERS) {
            const saved = nextMap[meta.id];
            if (saved) {
              updated[meta.id] = {
                enabled: Boolean(saved.enabled),
                endpointUrl: saved.endpointUrl || '',
                storeDomain: saved.storeDomain || '',
                events:
                  Array.isArray(saved.events) && saved.events.length > 0
                    ? saved.events
                    : [...meta.defaultEvents],
              };
            }
          }
          return updated;
        });
        setLoadError(null);
        setLoadingIntegrations(false);
      },
      (err) => {
        console.warn('Integrations listener error:', err);
        setLoadError(translateIntegrationFirestoreError(err, 'ইন্টিগ্রেশন তালিকা লোড'));
        setLoadingIntegrations(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // Subscribe to tenants/{tenantId}/apiKeys
  useEffect(() => {
    if (!tenantId) {
      setApiKeys([]);
      setLoadingKeys(false);
      return;
    }
    setLoadingKeys(true);
    const unsub = onSnapshot(
      query(collection(db, 'tenants', tenantId, 'apiKeys'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setApiKeys(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantApiKeyRecord, 'id'>),
          })),
        );
        setLoadingKeys(false);
      },
      (err) => {
        console.warn('API keys listener error:', err);
        setApiKeys([]);
        setLoadingKeys(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // Subscribe to tenants/{tenantId}/webhookLogs
  useEffect(() => {
    if (!tenantId) {
      setWebhookLogs([]);
      setLoadingLogs(false);
      return;
    }
    setLoadingLogs(true);
    const unsub = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'webhookLogs'),
        orderBy('createdAt', 'desc'),
        limit(50),
      ),
      (snap) => {
        setWebhookLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<TenantWebhookLogRecord, 'id'>),
          })),
        );
        setLoadingLogs(false);
      },
      (err) => {
        console.warn('Webhook logs listener error:', err);
        setWebhookLogs([]);
        setLoadingLogs(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const activeConnectorsCount = useMemo(
    () =>
      INTEGRATION_PROVIDERS.filter((meta) => {
        const rec = integrationsMap[meta.id];
        if (meta.id === 'website' && rawWidgetKey) return true;
        return Boolean(rec?.enabled && rec?.endpointUrl);
      }).length,
    [integrationsMap, rawWidgetKey],
  );

  const activeApiKeysCount = useMemo(
    () => apiKeys.filter((k) => k.active).length,
    [apiKeys],
  );

  const webhookSuccessRate = useMemo(() => {
    if (webhookLogs.length === 0) return null;
    const okCount = webhookLogs.filter((l) => l.ok).length;
    return Math.round((okCount / webhookLogs.length) * 100);
  }, [webhookLogs]);

  const visibleProviders = useMemo(() => {
    if (categoryFilter === 'all') return INTEGRATION_PROVIDERS;
    return INTEGRATION_PROVIDERS.filter((p) => p.category === categoryFilter);
  }, [categoryFilter]);

  const filteredLogs = useMemo(() => {
    return webhookLogs.filter((log) => {
      if (logStatusFilter === 'ok' && !log.ok) return false;
      if (logStatusFilter === 'fail' && log.ok) return false;
      if (logProviderFilter !== 'all' && log.providerId !== logProviderFilter) return false;
      return true;
    });
  }, [webhookLogs, logStatusFilter, logProviderFilter]);

  const findActiveApiKeyForProvider = (providerId: IntegrationProviderId): TenantApiKeyRecord | null => {
    const exact = apiKeys.find((k) => k.active && k.provider === providerId);
    if (exact) return exact;
    return apiKeys.find((k) => k.active && k.provider === 'general') ?? null;
  };

  const handleCopyEmbedCode = async (tagId: string) => {
    if (!fullEmbedCode) return;
    try {
      await navigator.clipboard.writeText(fullEmbedCode);
      setCopiedEmbedFor(tagId);
      onSavedToast('এমবেড কোড কপি হয়েছে — আপনার ওয়েবসাইটের </body>-এর আগে পেস্ট করুন');
      window.setTimeout(() => {
        setCopiedEmbedFor((curr) => (curr === tagId ? null : curr));
      }, 2400);
    } catch {
      onSavedToast('ব্রাউজার কপি ব্লক করেছে — কোডটি সিলেক্ট করে কপি করুন');
    }
  };

  const updateProviderDraft = (
    providerId: IntegrationProviderId,
    patch: Partial<ProviderDraft>,
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [providerId]: {
        ...prev[providerId],
        ...patch,
      },
    }));
  };

  const toggleProviderEvent = (
    providerId: IntegrationProviderId,
    eventKey: IntegrationEventKey,
  ) => {
    setDrafts((prev) => {
      const current = prev[providerId].events;
      const next = current.includes(eventKey)
        ? current.filter((e) => e !== eventKey)
        : [...current, eventKey];
      return {
        ...prev,
        [providerId]: {
          ...prev[providerId],
          events: next,
        },
      };
    });
  };

  const handleSaveConnector = async (meta: IntegrationProviderMeta) => {
    if (!tenantId) return;
    const draft = drafts[meta.id];
    const cleanUrl = draft.endpointUrl.trim().slice(0, 500);
    const cleanDomain = draft.storeDomain.trim().slice(0, 200);

    setProviderErrors((prev) => ({ ...prev, [meta.id]: undefined }));

    if (draft.enabled && !cleanUrl) {
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]: 'ইন্টিগ্রেশন চালু রাখতে একটি বৈধ https:// ওয়েববুক URL দিন।',
      }));
      return;
    }
    if (cleanUrl && !isSafeIntegrationHttpsUrl(cleanUrl)) {
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]:
          'কেবল পাবলিক https:// ঠিকানা অনুমোদিত (লোকালহোস্ট বা প্রাইভেট IP অনুমোদিত নয়)।',
      }));
      return;
    }

    setSavingProvider(meta.id);
    try {
      const existing = integrationsMap[meta.id];
      let secretHash = existing?.secretHash ?? null;
      let secretPrefix = existing?.secretPrefix ?? null;
      let secretLast4 = existing?.secretLast4 ?? null;
      let hasSecret = Boolean(existing?.hasSecret && existing?.secretHash);
      let newlyGeneratedRaw: string | null = null;

      if (draft.enabled && !hasSecret) {
        const gen = generateOneTimeApiKey('xona_wh_');
        secretHash = await hashIntegrationSecret(gen.rawKey);
        secretPrefix = gen.keyPrefix;
        secretLast4 = gen.last4;
        hasSecret = true;
        newlyGeneratedRaw = gen.rawKey;
      }

      await setDoc(doc(db, 'tenants', tenantId, 'integrations', meta.id), {
        providerId: meta.id,
        enabled: draft.enabled,
        endpointUrl: cleanUrl || null,
        storeDomain: cleanDomain || null,
        events: draft.events.length > 0 ? draft.events : [...meta.defaultEvents],
        hasSecret,
        secretPrefix,
        secretLast4,
        secretHash,
        lastTestedAt: existing?.lastTestedAt ?? null,
        lastTestOk: existing?.lastTestOk ?? null,
        lastTestStatus: existing?.lastTestStatus ?? null,
        lastTestLatencyMs: existing?.lastTestLatencyMs ?? null,
        lastTestMessage: existing?.lastTestMessage ?? null,
        updatedAt: serverTimestamp(),
      });

      if (newlyGeneratedRaw && secretPrefix && secretLast4) {
        setOneTimeReveal({
          title: `${meta.name} ওয়েববুক সাইনিং সিক্রেট তৈরি হয়েছে`,
          subtitle:
            'এই সিক্রেট শুধু একবারই দেখানো হচ্ছে। আপনার সার্ভারে X-Xona-Signature যাচাই করতে এখনই কপি করে রাখুন।',
          rawSecret: newlyGeneratedRaw,
          maskedLabel: maskIntegrationSecret(secretPrefix, secretLast4),
        });
      }

      onSavedToast(`${meta.name} ইন্টিগ্রেশন সংরক্ষণ হয়েছে`);
    } catch (err) {
      console.error('Failed to save integration:', err);
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]: translateIntegrationFirestoreError(err, `${meta.name} সংরক্ষণ`),
      }));
    } finally {
      setSavingProvider(null);
    }
  };

  const handleRotateWebhookSecret = async (meta: IntegrationProviderMeta) => {
    if (!tenantId) return;
    setProviderErrors((prev) => ({ ...prev, [meta.id]: undefined }));
    setRotatingSecretFor(meta.id);
    try {
      const existing = integrationsMap[meta.id];
      const draft = drafts[meta.id];
      const cleanUrl = (draft.endpointUrl || existing?.endpointUrl || '').trim();
      if (cleanUrl && !isSafeIntegrationHttpsUrl(cleanUrl)) {
        setProviderErrors((prev) => ({
          ...prev,
          [meta.id]: 'সিক্রেট ঘোরানোর আগে একটি বৈধ পাবলিক https:// URL দিন।',
        }));
        return;
      }

      const gen = generateOneTimeApiKey('xona_wh_');
      const secretHash = await hashIntegrationSecret(gen.rawKey);

      await setDoc(doc(db, 'tenants', tenantId, 'integrations', meta.id), {
        providerId: meta.id,
        enabled: existing?.enabled ?? draft.enabled,
        endpointUrl: cleanUrl || null,
        storeDomain: (draft.storeDomain || existing?.storeDomain || '').trim() || null,
        events:
          draft.events.length > 0
            ? draft.events
            : existing?.events?.length
              ? existing.events
              : [...meta.defaultEvents],
        hasSecret: true,
        secretPrefix: gen.keyPrefix,
        secretLast4: gen.last4,
        secretHash,
        lastTestedAt: existing?.lastTestedAt ?? null,
        lastTestOk: existing?.lastTestOk ?? null,
        lastTestStatus: existing?.lastTestStatus ?? null,
        lastTestLatencyMs: existing?.lastTestLatencyMs ?? null,
        lastTestMessage: existing?.lastTestMessage ?? null,
        updatedAt: serverTimestamp(),
      });

      setOneTimeReveal({
        title: `${meta.name} নতুন সাইনিং সিক্রেট (একবার দেখানো হচ্ছে)`,
        subtitle:
          'পুরনো সিক্রেট বাতিল হয়েছে। এই নতুন সিক্রেট বন্ধ করলে আর দেখা যাবে না — এখনই কপি করুন।',
        rawSecret: gen.rawKey,
        maskedLabel: maskIntegrationSecret(gen.keyPrefix, gen.last4),
      });
      onSavedToast(`${meta.name} সাইনিং সিক্রেট রোটেশন সম্পন্ন হয়েছে`);
    } catch (err) {
      console.error('Failed to rotate webhook secret:', err);
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]: translateIntegrationFirestoreError(err, 'সিক্রেট রোটেশন'),
      }));
    } finally {
      setRotatingSecretFor(null);
    }
  };

  const handleTestWebhookPing = async (meta: IntegrationProviderMeta) => {
    if (!tenantId || !tenant) return;
    const draft = drafts[meta.id];
    const targetUrl = (draft.endpointUrl || integrationsMap[meta.id]?.endpointUrl || '').trim();
    setProviderErrors((prev) => ({ ...prev, [meta.id]: undefined }));

    if (!isSafeIntegrationHttpsUrl(targetUrl)) {
      setExpandedProvider(meta.id);
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]: 'টেস্ট পিং পাঠাতে আগে একটি বৈধ পাবলিক https:// URL দিন।',
      }));
      return;
    }

    setTestingProvider(meta.id);
    const { body: testPayload, preview } = buildWebhookTestPayload({
      tenantId,
      businessName: tenant.businessName || 'আপনার ব্যবসা',
      providerId: meta.id,
    });

    let ok = false;
    let statusCode: number | null = null;
    let latencyMs: number | null = null;
    let via: 'worker' | 'direct' = cleanWorkerUrl ? 'worker' : 'direct';
    let resultMessage = 'সার্ভার সাড়া দেয়নি';

    const runDirectPost = async (prefixNote?: string) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 10000);
      const t0 = performance.now();
      try {
        const res = await fetch(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(testPayload),
          signal: controller.signal,
        });
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        statusCode = res.status;
        if (res.ok) {
          ok = true;
          resultMessage = `টেস্ট পিং সফল (HTTP ${toBanglaNumber(res.status)})`;
        } else {
          ok = false;
          resultMessage = `এন্ডপয়েন্ট ত্রুটি (HTTP ${toBanglaNumber(res.status)})`;
        }
        if (prefixNote) {
          resultMessage = `${resultMessage} · ${prefixNote}`;
        }
      } catch (err) {
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        ok = false;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        resultMessage = isAbort
          ? 'সময়সীমা শেষ (১০ সেকেন্ডে সাড়া মেলেনি)'
          : 'সরাসরি সংযোগ ব্যর্থ (CORS বা নেটওয়ার্ক ব্লক)';
        if (prefixNote) {
          resultMessage = `${resultMessage} · ${prefixNote}`;
        }
      } finally {
        window.clearTimeout(timer);
      }
    };

    if (cleanWorkerUrl) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12000);
      const t0 = performance.now();
      try {
        const workerRes = await fetch(`${cleanWorkerUrl}/webhooks/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId,
            providerId: meta.id,
            targetUrl,
            payload: testPayload,
          }),
          signal: controller.signal,
        });
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        if (workerRes.status === 404 || workerRes.status === 405) {
          via = 'direct';
          window.clearTimeout(timer);
          await runDirectPost('সরাসরি যাচাই');
        } else {
          via = 'worker';
          latencyMs = elapsed;
          const json = (await workerRes.json().catch(() => null)) as
            | { ok?: boolean; status?: number; latencyMs?: number; error?: string; message?: string }
            | null;
          statusCode = typeof json?.status === 'number' ? json.status : workerRes.status;
          if (typeof json?.latencyMs === 'number') {
            latencyMs = Math.max(1, Math.round(json.latencyMs));
          }
          if (workerRes.ok && (json?.ok ?? true)) {
            ok = true;
            resultMessage = `টেস্ট পিং সফল (HTTP ${toBanglaNumber(statusCode)})`;
          } else {
            ok = false;
            resultMessage =
              json?.error ||
              json?.message ||
              `টেস্ট পিং ব্যর্থ (HTTP ${toBanglaNumber(statusCode)})`;
          }
        }
      } catch {
        via = 'direct';
        await runDirectPost('সরাসরি যাচাই');
      } finally {
        window.clearTimeout(timer);
      }
    } else {
      via = 'direct';
      await runDirectPost('সরাসরি যাচাই');
    }

    const cleanMessage = resultMessage.slice(0, 290);
    const logId = generateIntegrationDocId('whlog');

    try {
      await setDoc(doc(db, 'tenants', tenantId, 'webhookLogs', logId), {
        logId,
        providerId: meta.id,
        event: 'test.ping',
        targetUrl,
        ok,
        statusCode,
        latencyMs,
        via,
        message: cleanMessage,
        payloadPreview: preview,
        createdAt: serverTimestamp(),
      });

      const existing = integrationsMap[meta.id];
      await setDoc(doc(db, 'tenants', tenantId, 'integrations', meta.id), {
        providerId: meta.id,
        enabled: existing?.enabled ?? draft.enabled,
        endpointUrl: targetUrl,
        storeDomain: (draft.storeDomain || existing?.storeDomain || '').trim() || null,
        events:
          draft.events.length > 0
            ? draft.events
            : existing?.events?.length
              ? existing.events
              : [...meta.defaultEvents],
        hasSecret: Boolean(existing?.hasSecret && existing?.secretHash),
        secretPrefix: existing?.secretPrefix ?? null,
        secretLast4: existing?.secretLast4 ?? null,
        secretHash: existing?.secretHash ?? null,
        lastTestedAt: serverTimestamp(),
        lastTestOk: ok,
        lastTestStatus: statusCode,
        lastTestLatencyMs: latencyMs,
        lastTestMessage: cleanMessage,
        updatedAt: serverTimestamp(),
      });

      onSavedToast(
        ok
          ? `${meta.name} টেস্ট পিং সফল ও লগে সংরক্ষিত হয়েছে`
          : `${meta.name} টেস্ট পিং ব্যর্থ — বিস্তারিত ওয়েববুক লগে দেখুন`,
      );
    } catch (err) {
      console.error('Failed to persist webhook test log:', err);
      setProviderErrors((prev) => ({
        ...prev,
        [meta.id]: translateIntegrationFirestoreError(err, 'টেস্ট লগ সংরক্ষণ'),
      }));
    } finally {
      setTestingProvider(null);
    }
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || !currentUid) return;
    setKeyFormError(null);

    const cleanLabel = keyLabel.trim().slice(0, 80);
    if (!cleanLabel) {
      setKeyFormError('API কী-এর একটি পরিচিতিমূলক নাম লিখুন (যেমন: আমার ওয়েবসাইট প্রোডাকশন)।');
      return;
    }

    setCreatingKey(true);
    try {
      const keyId = generateIntegrationDocId('key');
      const gen = generateOneTimeApiKey('xona_live_');
      const keyHash = await hashIntegrationSecret(gen.rawKey);

      await setDoc(doc(db, 'tenants', tenantId, 'apiKeys', keyId), {
        keyId,
        label: cleanLabel,
        provider: keyProvider,
        keyPrefix: gen.keyPrefix,
        last4: gen.last4,
        keyHash,
        scopes: keyScopes.length > 0 ? keyScopes : ['calls:read'],
        active: true,
        createdByUid: currentUid,
        createdAt: serverTimestamp(),
        lastUsedAt: null,
        revokedAt: null,
      });

      setOneTimeReveal({
        title: `নতুন API কী তৈরি হয়েছে — ${cleanLabel}`,
        subtitle:
          'নিরাপত্তার জন্য এই কী কেবল একবারই দেখানো হচ্ছে। বন্ধ করার পর আর সম্পূর্ণ কী দেখা যাবে না — কেবল শেষ ৪ অক্ষর মাস্ক অবস্থায় থাকবে।',
        rawSecret: gen.rawKey,
        maskedLabel: maskIntegrationSecret(gen.keyPrefix, gen.last4),
      });
      setKeyLabel('');
      onSavedToast(`নতুন API কী "${cleanLabel}" তৈরি হয়েছে`);
    } catch (err) {
      console.error('Failed to create API key:', err);
      setKeyFormError(translateIntegrationFirestoreError(err, 'API কী তৈরি'));
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (keyRec: TenantApiKeyRecord) => {
    if (!tenantId) return;
    setBusyKeyId(keyRec.id);
    setKeyFormError(null);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'apiKeys', keyRec.id), {
        active: false,
        revokedAt: serverTimestamp(),
      });
      setConfirmRevokeId(null);
      onSavedToast(`"${keyRec.label}" কী বাতিল করা হয়েছে`);
    } catch (err) {
      console.error('Failed to revoke API key:', err);
      setKeyFormError(translateIntegrationFirestoreError(err, 'API কী বাতিল'));
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleRotateApiKey = async (keyRec: TenantApiKeyRecord) => {
    if (!tenantId || !currentUid) return;
    setBusyKeyId(keyRec.id);
    setKeyFormError(null);
    try {
      const newKeyId = generateIntegrationDocId('key');
      const gen = generateOneTimeApiKey('xona_live_');
      const keyHash = await hashIntegrationSecret(gen.rawKey);

      await setDoc(doc(db, 'tenants', tenantId, 'apiKeys', newKeyId), {
        keyId: newKeyId,
        label: keyRec.label,
        provider: keyRec.provider,
        keyPrefix: gen.keyPrefix,
        last4: gen.last4,
        keyHash,
        scopes: keyRec.scopes?.length ? keyRec.scopes : ['calls:read'],
        active: true,
        createdByUid: currentUid,
        createdAt: serverTimestamp(),
        lastUsedAt: null,
        revokedAt: null,
      });

      await updateDoc(doc(db, 'tenants', tenantId, 'apiKeys', keyRec.id), {
        active: false,
        revokedAt: serverTimestamp(),
      });

      setOneTimeReveal({
        title: `API কী রোটেশন সম্পন্ন — ${keyRec.label}`,
        subtitle:
          'পুরনো কী বাতিল হয়েছে। এই নতুন কী কেবল একবারই দেখানো হচ্ছে — এখনই কপি করে আপনার সার্ভারে বসান।',
        rawSecret: gen.rawKey,
        maskedLabel: maskIntegrationSecret(gen.keyPrefix, gen.last4),
      });
      onSavedToast(`"${keyRec.label}" কী রোটেশন সম্পন্ন হয়েছে`);
    } catch (err) {
      console.error('Failed to rotate API key:', err);
      setKeyFormError(translateIntegrationFirestoreError(err, 'API কী রোটেশন'));
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleRetryWebhookLog = async (log: TenantWebhookLogRecord) => {
    if (!tenantId || !tenant) return;
    if (!isSafeIntegrationHttpsUrl(log.targetUrl)) {
      onSavedToast('এই লগের URL পুনরায় পাঠানোর জন্য বৈধ HTTPS নয়।');
      return;
    }
    setRetryingLogId(log.id);
    const { body: testPayload, preview } = buildWebhookTestPayload({
      tenantId,
      businessName: tenant.businessName || 'আপনার ব্যবসা',
      providerId: log.providerId,
    });
    const retryPayload = { ...testPayload, event: log.event, retriedFromLogId: log.logId };

    let ok = false;
    let statusCode: number | null = null;
    let latencyMs: number | null = null;
    let via: 'worker' | 'direct' = cleanWorkerUrl ? 'worker' : 'direct';
    let resultMessage = 'পুনরায় পাঠানোর সময় সার্ভার সাড়া দেয়নি';

    const tryDirect = async (note?: string) => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 10000);
      const t0 = performance.now();
      try {
        const res = await fetch(log.targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(retryPayload),
          signal: controller.signal,
        });
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        statusCode = res.status;
        ok = res.ok;
        resultMessage = ok
          ? `পুনরায় পাঠানো সফল (HTTP ${toBanglaNumber(res.status)})`
          : `পুনরায় পাঠানো ব্যর্থ (HTTP ${toBanglaNumber(res.status)})`;
        if (note) resultMessage = `${resultMessage} · ${note}`;
      } catch (err) {
        latencyMs = Math.max(1, Math.round(performance.now() - t0));
        ok = false;
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        resultMessage = isAbort
          ? 'সময়সীমা শেষ (১০ সেকেন্ডে সাড়া মেলেনি)'
          : 'সরাসরি সংযোগ ব্যর্থ (CORS বা নেটওয়ার্ক ব্লক)';
        if (note) resultMessage = `${resultMessage} · ${note}`;
      } finally {
        window.clearTimeout(timer);
      }
    };

    if (cleanWorkerUrl) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 12000);
      const t0 = performance.now();
      try {
        const workerRes = await fetch(`${cleanWorkerUrl}/webhooks/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tenantId,
            providerId: log.providerId,
            targetUrl: log.targetUrl,
            payload: retryPayload,
          }),
          signal: controller.signal,
        });
        const elapsed = Math.max(1, Math.round(performance.now() - t0));
        if (workerRes.status === 404 || workerRes.status === 405) {
          via = 'direct';
          window.clearTimeout(timer);
          await tryDirect('সরাসরি রিট্রাই');
        } else {
          via = 'worker';
          latencyMs = elapsed;
          const json = (await workerRes.json().catch(() => null)) as
            | { ok?: boolean; status?: number; latencyMs?: number; error?: string; message?: string }
            | null;
          statusCode = typeof json?.status === 'number' ? json.status : workerRes.status;
          if (typeof json?.latencyMs === 'number') {
            latencyMs = Math.max(1, Math.round(json.latencyMs));
          }
          ok = workerRes.ok && (json?.ok ?? true);
          resultMessage = ok
            ? `পুনরায় ডেলিভারি সফল (HTTP ${toBanglaNumber(statusCode)})`
            : json?.error ||
              json?.message ||
              `পুনরায় ডেলিভারি ব্যর্থ (HTTP ${toBanglaNumber(statusCode)})`;
        }
      } catch {
        via = 'direct';
        await tryDirect('সরাসরি রিট্রাই');
      } finally {
        window.clearTimeout(timer);
      }
    } else {
      via = 'direct';
      await tryDirect('সরাসরি রিট্রাই');
    }

    try {
      const newLogId = generateIntegrationDocId('whlog');
      await setDoc(doc(db, 'tenants', tenantId, 'webhookLogs', newLogId), {
        logId: newLogId,
        providerId: log.providerId,
        event: log.event,
        targetUrl: log.targetUrl,
        ok,
        statusCode,
        latencyMs,
        via,
        message: resultMessage.slice(0, 290),
        payloadPreview: preview,
        createdAt: serverTimestamp(),
      });
      onSavedToast(
        ok ? 'ওয়েববুক পুনরায় পাঠানো সফল হয়েছে' : 'পুনরায় পাঠানো ব্যর্থ — লগে ফলাফল দেখুন',
      );
    } catch (err) {
      console.error('Failed to log webhook retry:', err);
      onSavedToast(translateIntegrationFirestoreError(err, 'রিট্রাই লগ সংরক্ষণ'));
    } finally {
      setRetryingLogId(null);
    }
  };

  const handleDeleteApiKey = async (keyRec: TenantApiKeyRecord) => {
    if (!tenantId) return;
    setBusyKeyId(keyRec.id);
    setKeyFormError(null);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'apiKeys', keyRec.id));
      onSavedToast(`"${keyRec.label}" কী মুছে ফেলা হয়েছে`);
    } catch (err) {
      console.error('Failed to delete API key:', err);
      setKeyFormError(translateIntegrationFirestoreError(err, 'API কী মুছে ফেলা'));
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleCopyOneTimeSecret = async () => {
    if (!oneTimeReveal) return;
    try {
      await navigator.clipboard.writeText(oneTimeReveal.rawSecret);
      setCopiedReveal(true);
      window.setTimeout(() => setCopiedReveal(false), 2500);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const toggleScope = (scopeKey: string) => {
    setKeyScopes((prev) =>
      prev.includes(scopeKey) ? prev.filter((s) => s !== scopeKey) : [...prev, scopeKey],
    );
  };

  const renderExpandedConfigPanel = (meta: IntegrationProviderMeta) => {
    const saved = integrationsMap[meta.id];
    const draft = drafts[meta.id];
    const isSaving = savingProvider === meta.id;
    const isTesting = testingProvider === meta.id;
    const isRotating = rotatingSecretFor === meta.id;
    const errText = providerErrors[meta.id];
    const freshness = formatFreshnessBangla(saved?.lastTestedAt, nowTick);

    return (
      <div className="px-4 pb-5 sm:px-6 sm:pb-6 pt-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/55 dark:bg-[#06231E]/45 space-y-5">
        {/* Step-by-Step Bangla Setup Guide */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-2.5">
            <p className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              সংযোগ সেটআপ ধাপ ({meta.name})
            </p>
            <ol className="space-y-2">
              {meta.setupSteps.map((stepText, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 text-xs sm:text-sm text-[#274640] dark:text-[#D4E6E1] leading-relaxed"
                >
                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#0E6B5C]/12 dark:bg-[#E9A426]/18 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                    {toBanglaNumber(idx + 1)}
                  </span>
                  <span>{stepText}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Embed Snippet Box (for Website / WordPress / Shopify / Wix) OR API Vault Shortcut */}
          <div className="lg:col-span-5 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0] dark:bg-[#06231E]/85 p-3.5 space-y-2.5">
            {meta.supportsEmbed ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    <Code2 className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>এমবেড কোড (কী মাস্কড)</span>
                  </p>
                  {rawWidgetKey ? (
                    <button
                      type="button"
                      onClick={() => void handleCopyEmbedCode(`expanded_${meta.id}`)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                    >
                      {copiedEmbedFor === `expanded_${meta.id}` ? (
                        <>
                          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                          <span>কপি হয়েছে</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>কোড কপি</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <Link
                      to="/app/numbers/widget"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline"
                    >
                      <span>উইজেট কী তৈরি</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </div>
                {rawWidgetKey ? (
                  <code className="block rounded-xl bg-[#06231E] text-[#D7EFE8] px-3 py-2.5 font-mono text-[11px] break-all leading-relaxed">
                    {maskedEmbedCode}
                  </code>
                ) : (
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                    এখনো ওয়েবসাইট উইজেট কী তৈরি হয়নি। চ্যানেল সেকশন থেকে ১ ক্লিকে কী তৈরি করুন।
                  </p>
                )}
                {meta.embedWhereHint && (
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                    {meta.embedWhereHint}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    <KeyRound className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>API কী অ্যাক্সেস</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setKeyProvider(meta.id);
                      onSubTabChange('keys');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    <span>API ভল্ট খুলুন</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                {(() => {
                  const matchedKey = findActiveApiKeyForProvider(meta.id);
                  return matchedKey ? (
                    <div className="space-y-1">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        সক্রিয় কী ({matchedKey.label}):
                      </p>
                      <code className="block rounded-xl bg-[#06231E] text-[#E9A426] px-3 py-2 font-mono text-[11px] break-all">
                        {maskIntegrationSecret(matchedKey.keyPrefix, matchedKey.last4)}
                      </code>
                    </div>
                  ) : (
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                      এই প্ল্যাটফর্মের জন্য আলাদা Bearer API কী তৈরি করতে উপরের “API ভল্ট খুলুন”
                      বাটনে ক্লিক করুন।
                    </p>
                  );
                })()}
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                  {meta.docsHint}
                </p>
              </>
            )}
          </div>
        </div>

        {errText && (
          <div
            role="alert"
            className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs sm:text-sm text-[#8F2407] dark:text-[#FFB09A]"
          >
            {errText}
          </div>
        )}

        {/* Enable Switch */}
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/60 px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
              {meta.name} ইভেন্ট সিঙ্ক চালু করুন
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              চালু করলে নির্বাচিত কল, কলব্যাক ও অর্ডার ইভেন্ট আপনার HTTPS এন্ডপয়েন্টে যাবে।
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.enabled}
            onClick={() => updateProviderDraft(meta.id, { enabled: !draft.enabled })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              draft.enabled ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                draft.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Helper notice when disabled */}
        {!draft.enabled && (
          <p className="text-xs font-medium text-[#9A650B] dark:text-[#F6CB73]">
            সংযোগ চালু করলে এই ঘরগুলো সক্রিয় হবে
          </p>
        )}

        {/* Endpoint + Optional Store Domain */}
        <div
          className={`grid grid-cols-1 md:grid-cols-2 gap-4 transition-opacity ${
            !draft.enabled ? 'opacity-55' : ''
          }`}
        >
          <div className={meta.storeDomainLabel ? '' : 'md:col-span-2'}>
            <label
              htmlFor={`int-url-${meta.id}`}
              className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              {meta.endpointLabel}
            </label>
            <input
              id={`int-url-${meta.id}`}
              type="url"
              maxLength={500}
              disabled={!draft.enabled}
              value={draft.endpointUrl}
              onChange={(e) => updateProviderDraft(meta.id, { endpointUrl: e.target.value })}
              placeholder={meta.endpointPlaceholder}
              className="xona-input font-mono text-xs sm:text-sm placeholder:italic disabled:cursor-not-allowed"
            />
          </div>

          {meta.storeDomainLabel && (
            <div>
              <label
                htmlFor={`int-domain-${meta.id}`}
                className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                {meta.storeDomainLabel}
              </label>
              <input
                id={`int-domain-${meta.id}`}
                type="text"
                maxLength={200}
                disabled={!draft.enabled}
                value={draft.storeDomain}
                onChange={(e) => updateProviderDraft(meta.id, { storeDomain: e.target.value })}
                placeholder={meta.storeDomainPlaceholder}
                className="xona-input font-mono text-xs sm:text-sm placeholder:italic disabled:cursor-not-allowed"
              />
            </div>
          )}
        </div>

        {/* Events Subscription Checkboxes */}
        <div className={`transition-opacity ${!draft.enabled ? 'opacity-55' : ''}`}>
          <span className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2">
            কোন ইভেন্টগুলো পাঠাতে চান
          </span>
          <div className="flex flex-wrap gap-2">
            {INTEGRATION_EVENT_OPTIONS.map((ev) => {
              const checked = draft.events.includes(ev.key);
              return (
                <button
                  key={ev.key}
                  type="button"
                  disabled={!draft.enabled}
                  aria-pressed={checked}
                  onClick={() => toggleProviderEvent(meta.id, ev.key)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-all ${
                    !draft.enabled ? 'cursor-not-allowed' : 'cursor-pointer'
                  } ${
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
                  <span>{ev.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Signing Secret Masked Row (Shown Once Policy) */}
        <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
              <Lock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>ওয়েববুক সাইনিং সিক্রেট (মাস্কড)</span>
            </p>
            <p className="font-mono text-xs text-[#355952] dark:text-[#B9CFC9] break-all">
              {saved?.hasSecret
                ? maskIntegrationSecret(saved.secretPrefix, saved.secretLast4)
                : 'এখনো তৈরি হয়নি — চালু করে সেভ বা জেনারেট করুন'}
            </p>
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">{meta.docsHint}</p>
          </div>

          <button
            type="button"
            disabled={isRotating}
            onClick={() => void handleRotateWebhookSecret(meta)}
            className="xona-btn-secondary px-3.5 py-2 text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isRotating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>তৈরি হচ্ছে...</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{saved?.hasSecret ? 'নতুন সিক্রেট ঘোরান' : 'সিক্রেট তৈরি করুন'}</span>
              </>
            )}
          </button>
        </div>

        {/* Last Test Summary if available */}
        {saved?.lastTestMessage && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
              saved.lastTestOk
                ? 'border-[#2FBF71]/35 bg-[#2FBF71]/10 text-[#135C35] dark:text-[#9AF0BE]'
                : 'border-[#E4572E]/35 bg-[#E4572E]/10 text-[#8F2407] dark:text-[#FFB09A]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-semibold xona-digits">
              {saved.lastTestOk ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{saved.lastTestMessage}</span>
            </span>
            <span className="opacity-85 xona-digits">
              {saved.lastTestLatencyMs ? `${toBanglaNumber(saved.lastTestLatencyMs)} মি.সে. · ` : ''}
              {freshness.relative}
            </span>
          </div>
        )}

        {/* Action Bar */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSaveConnector(meta)}
            className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>সংরক্ষণ হচ্ছে...</span>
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
            disabled={isTesting || !draft.endpointUrl.trim()}
            onClick={() => void handleTestWebhookPing(meta)}
            className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
          >
            {isTesting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>পিং পাঠানো হচ্ছে...</span>
              </>
            ) : (
              <>
                <Send className="h-4 w-4" strokeWidth={2} />
                <span>টেস্ট পিং পাঠান</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSubTabChange('webhooks')}
            className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline ml-auto cursor-pointer"
          >
            ওয়েববুক লগ দেখুন →
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Editorial Deep Teal + Marigold Command Header */}
      <section className="rounded-[26px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/12 bg-gradient-to-br from-[#06231E] via-[#0B3B33] to-[#0E6B5C] text-[#FAF6F0] p-5 sm:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <p className="inline-flex items-center gap-2 text-xs font-semibold text-[#E9A426]">
              <Plug className="h-3.5 w-3.5" strokeWidth={2.2} />
              <span>ওয়েবসাইট, CMS ও API কানেক্টর</span>
            </p>
            <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold tracking-tight">
              ইন্টিগ্রেশন ও ওয়েববুক হাব
            </h1>
            <p className="text-xs sm:text-sm text-[#D6EAE5] leading-relaxed">
              যেকোনো ওয়েবসাইট, WordPress, Shopify, Wix, নিজস্ব REST API, Webhook, Zapier/Make এবং
              কাস্টমার বই সংযুক্ত করুন। সব এমবেড কী ও API সিক্রেট নিরাপদ মাস্কড অবস্থায় সংরক্ষিত থাকে।
            </p>
          </div>

          {/* Compact Inline Telemetry Strip */}
          <div className="grid grid-cols-3 divide-x divide-[#FAF6F0]/15 rounded-2xl bg-[#06231E]/45 border border-[#FAF6F0]/12 px-3 py-3 sm:px-5 sm:py-3.5 shrink-0">
            <div className="pr-3 sm:pr-5">
              <p className="text-[11px] text-[#B9CFC9]">সক্রিয় সংযোগ</p>
              <p className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#E9A426] xona-digits tabular-nums">
                {toBanglaNumber(activeConnectorsCount)}/{toBanglaNumber(INTEGRATION_PROVIDERS.length)}
              </p>
            </div>
            <div className="px-3 sm:px-5">
              <p className="text-[11px] text-[#B9CFC9]">সক্রিয় API কী</p>
              <p className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0] xona-digits tabular-nums">
                {toBanglaNumber(activeApiKeysCount)}টি
              </p>
            </div>
            <div className="pl-3 sm:pl-5">
              <p className="text-[11px] text-[#B9CFC9]">ওয়েববুক সাফল্য</p>
              <p className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#7CE8AB] xona-digits tabular-nums">
                {webhookSuccessRate !== null ? `${toBanglaNumber(webhookSuccessRate)}%` : '—'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* URL-backed Sub-Tab Bar */}
      <nav
        aria-label="ইন্টিগ্রেশন সেকশন"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12"
      >
        {(
          [
            {
              id: 'connectors' as const,
              label: 'প্ল্যাটফর্ম কানেক্টর',
              count: INTEGRATION_PROVIDERS.length,
              icon: Plug,
            },
            {
              id: 'keys' as const,
              label: 'API কী ভল্ট',
              count: activeApiKeysCount,
              icon: KeyRound,
            },
            {
              id: 'webhooks' as const,
              label: 'ওয়েববুক লগ',
              count: webhookLogs.length,
              icon: Activity,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSubTabChange(tab.id)}
              className={`inline-flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#0E6B5C] dark:border-[#E9A426] text-[#0E6B5C] dark:text-[#E9A426]'
                  : 'border-transparent text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>{tab.label}</span>
              <span className="xona-digits text-[11px] opacity-75">
                ({toBanglaNumber(tab.count)})
              </span>
            </button>
          );
        })}
      </nav>

      {/* Load Error Alert */}
      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
          <p>{loadError}</p>
        </div>
      )}

      {/* ONE-TIME REVEAL VAULT BANNER (shown once on key creation or secret rotation) */}
      {oneTimeReveal && (
        <div
          role="alert"
          className="rounded-[22px] border-2 border-[#E9A426] bg-[#E9A426]/12 dark:bg-[#E9A426]/15 p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <AlertTriangle
                className="h-5 w-5 text-[#B87B0E] dark:text-[#E9A426] shrink-0 mt-0.5"
                strokeWidth={2.2}
              />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {oneTimeReveal.title}
                </p>
                <p className="text-xs text-[#355952] dark:text-[#D4E6E1] leading-relaxed">
                  {oneTimeReveal.subtitle}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <code className="flex-1 min-w-0 break-all rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/20 bg-[#FAF6F0] dark:bg-[#06231E] px-3.5 py-2.5 font-mono text-xs sm:text-sm text-[#06231E] dark:text-[#E9A426] select-all">
              {oneTimeReveal.rawSecret}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyOneTimeSecret()}
              className="xona-btn-primary px-4 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
            >
              {copiedReveal ? (
                <>
                  <Check className="h-4 w-4" strokeWidth={2.4} />
                  <span>কপি হয়েছে</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" strokeWidth={2} />
                  <span>এখনই কপি করুন</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            <span className="text-[#4C7169] dark:text-[#B9CFC9] font-mono">
              পরবর্তীতে মাস্কড রূপ: {oneTimeReveal.maskedLabel}
            </span>
            <button
              type="button"
              onClick={() => {
                setOneTimeReveal(null);
                setCopiedReveal(false);
              }}
              className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
            >
              আমি নিরাপদে সংরক্ষণ করেছি — লুকান
            </button>
          </div>
        </div>
      )}

      {/* SUB-TAB 1: 8 UNIVERSAL PLATFORM CARDS */}
      {activeSubTab === 'connectors' && (
        <section className="space-y-5">
          {/* Category Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {INTEGRATION_CATEGORY_TABS.map((cat) => {
                const active = categoryFilter === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategoryFilter(cat.id)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                        : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/40 dark:hover:border-[#FAF6F0]/30'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              মোট {toBanglaNumber(visibleProviders.length)}টি প্ল্যাটফর্ম দেখানো হচ্ছে
            </p>
          </div>

          {loadingIntegrations ? (
            <div className="xona-glass p-8 flex items-center justify-center gap-3 text-sm text-[#355952] dark:text-[#B9CFC9]">
              <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>ইন্টিগ্রেশন তালিকা লোড হচ্ছে...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
              {visibleProviders.map((meta) => {
                const saved = integrationsMap[meta.id];
                const draft = drafts[meta.id];
                const isExpanded = expandedProvider === meta.id;
                const isWebhookConnected = Boolean(saved?.enabled && saved?.endpointUrl);
                const isWebsiteReady = meta.id === 'website' && Boolean(rawWidgetKey);
                const isConnected = isWebhookConnected || isWebsiteReady;
                const isTesting = testingProvider === meta.id;
                const freshness = formatFreshnessBangla(saved?.lastTestedAt, nowTick);
                const matchedApiKey = findActiveApiKeyForProvider(meta.id);

                // FEATURED WIDE SPOTLIGHT DESIGN FOR "যেকোনো ওয়েবসাইট" (Embed Code)
                if (meta.id === 'website') {
                  return (
                    <article
                      key={meta.id}
                      className={`xl:col-span-2 xona-glass overflow-hidden ${meta.cardTintClass} ${
                        isConnected
                          ? 'border-[#0E6B5C]/35 dark:border-[#2FBF71]/35'
                          : ''
                      }`}
                    >
                      <div
                        className="h-1 w-full"
                        style={{
                          background: `linear-gradient(90deg, ${meta.accentHex}, #E9A426)`,
                        }}
                      />

                      <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                        {/* Left Editorial Info + Mini Steps */}
                        <div className="lg:col-span-6 space-y-3">
                          <div className="flex items-start gap-3.5">
                            <IntegrationBrandLogo providerId={meta.id} className="h-12 w-12" />
                            <div className="min-w-0">
                              <p className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] flex flex-wrap items-center gap-2">
                                <span>{meta.categoryLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={`inline-flex items-center gap-1.5 ${
                                    isConnected
                                      ? 'text-[#177442] dark:text-[#7CE8AB]'
                                      : 'text-[#9A650B] dark:text-[#F6CB73]'
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      isConnected ? 'bg-[#2FBF71]' : 'bg-[#E9A426]'
                                    }`}
                                  />
                                  <span>{isConnected ? 'এমবেড প্রস্তুত' : 'উইজেট কী প্রয়োজন'}</span>
                                </span>
                              </p>
                              <h2 className="mt-0.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                {meta.name}
                              </h2>
                              <p className="mt-1 text-xs sm:text-sm text-[#355952] dark:text-[#C5DBD5] leading-relaxed">
                                {meta.tagline}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                            {meta.setupSteps.map((st, idx) => (
                              <div
                                key={idx}
                                className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/65 dark:bg-[#06231E]/50 px-3 py-2 text-[11px] text-[#274640] dark:text-[#C5DBD5] leading-relaxed"
                              >
                                <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits mr-1">
                                  {toBanglaNumber(idx + 1)}.
                                </span>
                                {st}
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Right Live Masked Embed Snippet + Actions */}
                        <div className="lg:col-span-6 rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#06231E] text-[#FAF6F0] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#E9A426]">
                              <Code2 className="h-3.5 w-3.5" />
                              <span>ইউনিভার্সাল এমবেড কোড</span>
                            </span>
                            <span className="font-mono text-[11px] text-[#9BC4BA]">
                              {maskedWidgetKey ? maskedWidgetKey : 'কী তৈরি হয়নি'}
                            </span>
                          </div>

                          {rawWidgetKey ? (
                            <code className="block rounded-xl bg-[#0A2E27] border border-[#FAF6F0]/10 px-3 py-2.5 font-mono text-[11px] sm:text-xs text-[#D6F2EA] break-all leading-relaxed">
                              {maskedEmbedCode}
                            </code>
                          ) : (
                            <p className="rounded-xl bg-[#0A2E27] border border-[#FAF6F0]/10 px-3 py-2.5 text-xs text-[#C5DBD5]">
                              প্রথমে “চ্যানেল” পাতা থেকে আপনার ওয়েবসাইটের জন্য একটি উইজেট কী তৈরি
                              করুন।
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {rawWidgetKey ? (
                              <button
                                type="button"
                                onClick={() => void handleCopyEmbedCode('spotlight_website')}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E9A426] text-[#06231E] hover:bg-[#f2b43c] px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer"
                              >
                                {copiedEmbedFor === 'spotlight_website' ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                                    <span>কপি হয়েছে</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" strokeWidth={2.2} />
                                    <span>এমবেড কোড কপি</span>
                                  </>
                                )}
                              </button>
                            ) : (
                              <Link
                                to="/app/numbers/widget"
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#E9A426] text-[#06231E] hover:bg-[#f2b43c] px-3.5 py-2 text-xs font-bold transition-colors"
                              >
                                <span>উইজেট কী তৈরি করুন</span>
                                <ArrowUpRight className="h-3.5 w-3.5" />
                              </Link>
                            )}

                            <button
                              type="button"
                              disabled={isTesting}
                              onClick={() => void handleTestWebhookPing(meta)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#FAF6F0]/22 bg-[#FAF6F0]/8 hover:bg-[#FAF6F0]/14 px-3 py-2 text-xs font-semibold text-[#FAF6F0] transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {isTesting ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Send className="h-3.5 w-3.5" strokeWidth={2} />
                              )}
                              <span>টেস্ট পিং</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setExpandedProvider(isExpanded ? null : meta.id)}
                              aria-expanded={isExpanded}
                              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-[#D6EAE5] hover:text-[#E9A426] transition-colors cursor-pointer"
                            >
                              <span>{isExpanded ? 'কনফিগ বন্ধ করুন' : 'ওয়েববুক সেটআপ'}</span>
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {isExpanded && renderExpandedConfigPanel(meta)}
                    </article>
                  );
                }

                // DISTINCT CARD DESIGNS FOR CMS (WordPress / Shopify / Wix) vs API/Webhook/Zapier/CRM
                const statusLabel = isWebhookConnected
                  ? 'সক্রিয়'
                  : saved?.endpointUrl
                    ? 'বিরতি'
                    : meta.supportsEmbed && rawWidgetKey
                      ? 'এমবেড প্রস্তুত'
                      : 'কনফিগার হয়নি';

                const statusColorClass = isWebhookConnected
                  ? 'text-[#177442] dark:text-[#7CE8AB]'
                  : saved?.endpointUrl || (meta.supportsEmbed && rawWidgetKey)
                    ? 'text-[#9A650B] dark:text-[#F6CB73]'
                    : 'text-[#4C7169] dark:text-[#9BB5AE]';

                const statusDotClass = isWebhookConnected
                  ? 'bg-[#2FBF71]'
                  : saved?.endpointUrl || (meta.supportsEmbed && rawWidgetKey)
                    ? 'bg-[#E9A426]'
                    : 'bg-[#7A948D]';

                return (
                  <article
                    key={meta.id}
                    className={`xona-glass overflow-hidden transition-all ${meta.cardTintClass} ${
                      isExpanded ? 'xl:col-span-2' : ''
                    } ${
                      isWebhookConnected
                        ? 'border-[#0E6B5C]/38 dark:border-[#2FBF71]/35'
                        : ''
                    }`}
                  >
                    {/* Platform Brand Hairline */}
                    <div
                      className="h-[3px] w-full"
                      style={{ backgroundColor: meta.accentHex }}
                    />

                    {/* Card Main Body */}
                    <div className="p-4 sm:p-5 space-y-4">
                      {/* Header Row */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3.5 min-w-0">
                          <IntegrationBrandLogo providerId={meta.id} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold">
                              <span className="text-[#4C7169] dark:text-[#B9CFC9]">
                                {meta.categoryLabel}
                              </span>
                              <span className="text-[#4C7169]/50" aria-hidden="true">
                                ·
                              </span>
                              <span className={`inline-flex items-center gap-1.5 ${statusColorClass}`}>
                                <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                                <span>{statusLabel}</span>
                              </span>
                            </div>
                            <h2 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                              {meta.name}
                            </h2>
                            <p className="mt-0.5 text-xs text-[#355952] dark:text-[#C5DBD5] leading-relaxed">
                              {meta.tagline}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Platform-Specific Compact Preview Strip (CMS Embed vs API/Webhook Key & URL) */}
                      {meta.supportsEmbed ? (
                        <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/75 dark:bg-[#06231E]/60 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                              মাস্কড উইজেট এমবেড কী
                            </p>
                            <p className="font-mono text-xs text-[#06231E] dark:text-[#E9A426] truncate">
                              {maskedWidgetKey || 'উইজেট কী এখনো তৈরি হয়নি'}
                            </p>
                          </div>
                          {rawWidgetKey ? (
                            <button
                              type="button"
                              onClick={() => void handleCopyEmbedCode(`card_${meta.id}`)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 bg-[#0E6B5C]/8 dark:bg-[#E9A426]/12 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/15 shrink-0 cursor-pointer"
                            >
                              {copiedEmbedFor === `card_${meta.id}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                  <span>কপি হয়েছে</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                                  <span>এমবেড কোড কপি</span>
                                </>
                              )}
                            </button>
                          ) : (
                            <Link
                              to="/app/numbers/widget"
                              className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                            >
                              <span>কী তৈরি করুন</span>
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </Link>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/75 dark:bg-[#06231E]/60 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                              {saved?.hasSecret
                                ? 'সাইনিং সিক্রেট (মাস্কড)'
                                : matchedApiKey
                                  ? `API কী (${matchedApiKey.label})`
                                  : 'এন্ডপয়েন্ট ও সিক্রেট'}
                            </p>
                            <p className="font-mono text-xs text-[#06231E] dark:text-[#E9A426] truncate">
                              {saved?.hasSecret
                                ? maskIntegrationSecret(saved.secretPrefix, saved.secretLast4)
                                : matchedApiKey
                                  ? maskIntegrationSecret(
                                      matchedApiKey.keyPrefix,
                                      matchedApiKey.last4,
                                    )
                                  : saved?.endpointUrl
                                    ? saved.endpointUrl
                                    : 'সেটআপে ক্লিক করে URL ও সিক্রেট যুক্ত করুন'}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setKeyProvider(meta.id);
                              onSubTabChange('keys');
                            }}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#274640] dark:text-[#D6EAE5] hover:border-[#0E6B5C] dark:hover:border-[#E9A426] shrink-0 cursor-pointer"
                          >
                            <KeyRound className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>API কী ভল্ট</span>
                          </button>
                        </div>
                      )}

                      {/* Footer Row: Last Test Telemetry + Test Button + Setup Toggle */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                        <div className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          {saved?.lastTestedAt ? (
                            <span>
                              সর্বশেষ টেস্ট:{' '}
                              <strong
                                className={
                                  saved.lastTestOk
                                    ? 'text-[#177442] dark:text-[#7CE8AB]'
                                    : 'text-[#B53714] dark:text-[#FFB09A]'
                                }
                              >
                                {saved.lastTestOk ? 'সফল' : 'ব্যর্থ'}
                              </strong>
                              {saved.lastTestStatus
                                ? ` (HTTP ${toBanglaNumber(saved.lastTestStatus)})`
                                : ''}
                              {` · ${freshness.relative}`}
                            </span>
                          ) : (
                            <span>ধাপসহ বাংলা সেটআপ গাইড প্রস্তুত</span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 ml-auto">
                          <button
                            type="button"
                            disabled={isTesting}
                            onClick={() => void handleTestWebhookPing(meta)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:bg-[#0E6B5C]/8 dark:hover:bg-[#FAF6F0]/8 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isTesting ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5" strokeWidth={2} />
                            )}
                            <span>টেস্ট</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setExpandedProvider(isExpanded ? null : meta.id)}
                            aria-expanded={isExpanded}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                              isExpanded
                                ? 'bg-[#06231E] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                                : 'bg-[#0E6B5C] text-[#FAF6F0] hover:bg-[#0b564a] dark:bg-[#FAF6F0]/12 dark:hover:bg-[#FAF6F0]/20'
                            }`}
                          >
                            <span>{isExpanded ? 'বন্ধ করুন' : 'সেটআপ করুন'}</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Expanded Configuration Body */}
                    {isExpanded && renderExpandedConfigPanel(meta)}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 2: API KEY VAULT (MASKED, SHOWN ONCE) */}
      {activeSubTab === 'keys' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Create Key Form (5 cols) */}
          <form
            onSubmit={handleCreateApiKey}
            className="lg:col-span-5 xona-glass p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                নিরাপদ এককালীন প্রদর্শন
              </p>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নতুন API কী তৈরি করুন
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                তৈরির পর মূল কী কেবল একবারই দেখাবে। সার্ভারে কেবল SHA-256 হ্যাশ সংরক্ষিত থাকবে।
              </p>
            </div>

            {keyFormError && (
              <div
                role="alert"
                className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs text-[#8F2407] dark:text-[#FFB09A]"
              >
                {keyFormError}
              </div>
            )}

            <div>
              <label
                htmlFor="xona-api-key-label"
                className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                কী-এর নাম
              </label>
              <input
                id="xona-api-key-label"
                type="text"
                maxLength={80}
                value={keyLabel}
                onChange={(e) => setKeyLabel(e.target.value)}
                placeholder="যেমন: আমার ওয়েবসাইট প্রোডাকশন"
                className="xona-input text-sm placeholder:italic"
              />
            </div>

            <div>
              <label
                htmlFor="xona-api-key-provider"
                className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                প্ল্যাটফর্ম নির্বাচন
              </label>
              <select
                id="xona-api-key-provider"
                value={keyProvider}
                onChange={(e) =>
                  setKeyProvider(e.target.value as IntegrationProviderId | 'general')
                }
                className="xona-input text-sm"
              >
                <option value="general">সকল API (সাধারণ)</option>
                {INTEGRATION_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <span className="block text-xs sm:text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2">
                অনুমতি (Scopes)
              </span>
              <div className="flex flex-wrap gap-2">
                {API_SCOPE_OPTIONS.map((sc) => {
                  const active = keyScopes.includes(sc.key);
                  return (
                    <button
                      key={sc.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleScope(sc.key)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                        active
                          ? 'border-[#0E6B5C] bg-[#0E6B5C]/12 text-[#06231E] dark:border-[#E9A426] dark:bg-[#E9A426]/16 dark:text-[#FAF6F0] font-semibold'
                          : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#4C7169] dark:text-[#B9CFC9]'
                      }`}
                    >
                      {active && <Check className="h-3 w-3" strokeWidth={2.5} />}
                      <span>{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingKey}
              className="xona-btn-primary w-full py-2.5 text-sm cursor-pointer disabled:opacity-50"
            >
              {creatingKey ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>কী তৈরি হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  <span>API কী তৈরি করুন</span>
                </>
              )}
            </button>
          </form>

          {/* Existing Masked Keys List (7 cols) */}
          <div className="lg:col-span-7 xona-glass p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  সংরক্ষিত API কী তালিকা
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  নিরাপত্তার জন্য সব কী স্থায়ীভাবে মাস্ক করা থাকে — কখনোই প্লেইনটেক্সটে দেখাবে না।
                </p>
              </div>
              <ShieldCheck className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
            </div>

            {loadingKeys ? (
              <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>API কী লোড হচ্ছে...</span>
              </div>
            ) : apiKeys.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 p-8 text-center space-y-2">
                <KeyRound className="mx-auto h-8 w-8 text-[#0E6B5C]/45 dark:text-[#E9A426]/65" />
                <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  এখনো কোনো API কী তৈরি হয়নি
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] max-w-sm mx-auto">
                  বাম পাশের ফর্ম থেকে WordPress, Shopify, Wix, Zapier বা নিজস্ব ব্যাকএন্ডের জন্য
                  নিরাপদ API কী তৈরি করুন।
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {apiKeys.map((k) => {
                  const isBusy = busyKeyId === k.id;
                  const confirming = confirmRevokeId === k.id;
                  return (
                    <div
                      key={k.id}
                      className={`rounded-2xl border p-4 space-y-3 ${
                        k.active
                          ? 'border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/70 dark:bg-[#06231E]/55'
                          : 'border-[#E4572E]/20 bg-[#E4572E]/[0.04] opacity-75'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                              {k.label}
                            </p>
                            <span
                              className={`text-[11px] font-bold ${
                                k.active
                                  ? 'text-[#177442] dark:text-[#7CE8AB]'
                                  : 'text-[#8F2407] dark:text-[#FFB09A]'
                              }`}
                            >
                              · {k.active ? 'সক্রিয়' : 'বাতিলকৃত'}
                            </span>
                            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                              · {getProviderLabel(k.provider)}
                            </span>
                          </div>
                          <p className="font-mono text-xs text-[#0E6B5C] dark:text-[#E9A426] break-all">
                            {maskIntegrationSecret(k.keyPrefix, k.last4)}
                          </p>
                          {Array.isArray(k.scopes) && k.scopes.length > 0 && (
                            <p className="text-[11px] text-[#355952] dark:text-[#C5DBD5]">
                              অনুমতি: {k.scopes.map(getScopeLabel).join(' · ')}
                            </p>
                          )}
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                            তৈরি: {formatBanglaDateTime(k.createdAt)}
                            {' · '}
                            সর্বশেষ ব্যবহার:{' '}
                            {k.lastUsedAt ? formatBanglaDateTime(k.lastUsedAt) : 'এখনো হয়নি'}
                            {k.revokedAt ? ` · বাতিল: ${formatBanglaDateTime(k.revokedAt)}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {k.active ? (
                            confirming ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRevokeApiKey(k)}
                                  className="rounded-xl bg-[#E4572E] text-[#FAF6F0] px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {isBusy ? 'বাতিল হচ্ছে...' : 'নিশ্চিত বাতিল'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRevokeId(null)}
                                  className="rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/20 px-2.5 py-1.5 text-xs font-semibold cursor-pointer"
                                >
                                  না
                                </button>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRotateApiKey(k)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 text-[#0E6B5C] dark:text-[#E9A426] px-2.5 py-1.5 text-xs font-semibold hover:bg-[#0E6B5C]/10 dark:hover:bg-[#E9A426]/12 cursor-pointer disabled:opacity-50"
                                >
                                  <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} />
                                  <span>রোটেশন</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRevokeId(k.id)}
                                  className="rounded-xl border border-[#E4572E]/35 text-[#B53714] dark:text-[#FFB09A] px-3 py-1.5 text-xs font-semibold hover:bg-[#E4572E]/10 cursor-pointer"
                                >
                                  বাতিল করুন
                                </button>
                              </>
                            )
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteApiKey(k)}
                              aria-label="মুছে ফেলুন"
                              className="inline-flex items-center gap-1 rounded-xl border border-[#E4572E]/30 px-2.5 py-1.5 text-xs text-[#B53714] dark:text-[#FFB09A] hover:bg-[#E4572E]/10 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>মুছুন</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* SUB-TAB 3: WEBHOOK DELIVERY LOG */}
      {activeSubTab === 'webhooks' && (
        <section className="xona-glass p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ওয়েববুক ডেলিভারি লগ
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                সর্বশেষ ৫০টি টেস্ট পিং ও ইভেন্ট ডেলিভারির HTTP স্ট্যাটাস, লেটেন্সি ও বিস্তারিত ফলাফল।
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'all' as const, label: 'সব' },
                  { id: 'ok' as const, label: 'সফল' },
                  { id: 'fail' as const, label: 'ব্যর্থ' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLogStatusFilter(f.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    logStatusFilter === f.id
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                      : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  {f.label}
                </button>
              ))}

              <select
                aria-label="প্ল্যাটফর্ম ফিল্টার"
                value={logProviderFilter}
                onChange={(e) =>
                  setLogProviderFilter(e.target.value as IntegrationProviderId | 'all')
                }
                className="xona-input py-1.5 text-xs w-auto"
              >
                <option value="all">সব কানেক্টর</option>
                {INTEGRATION_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loadingLogs ? (
            <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>ওয়েববুক লগ লোড হচ্ছে...</span>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 p-8 text-center space-y-3">
              <Webhook className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/65" />
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {webhookLogs.length === 0
                  ? 'এখনো কোনো ওয়েববুক ডেলিভারি রেকর্ড নেই'
                  : 'এই ফিল্টারে কোনো লগ পাওয়া যায়নি'}
              </h3>
              <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
                যেকোনো প্ল্যাটফর্ম কার্ডে HTTPS URL দিয়ে “টেস্ট পিং পাঠান” ক্লিক করলেই ডেলিভারির
                ফলাফল এখানে সাথে সাথে যুক্ত হবে।
              </p>
              <button
                type="button"
                onClick={() => onSubTabChange('connectors')}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm inline-flex cursor-pointer"
              >
                <Send className="h-4 w-4" strokeWidth={2} />
                <span>কানেক্টরে গিয়ে টেস্ট পিং পাঠান</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredLogs.map((log) => {
                const isOpen = expandedLogId === log.id;
                return (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/65 dark:bg-[#06231E]/55 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedLogId(isOpen ? null : log.id)}
                      className="w-full text-left p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-[#0E6B5C]/[0.04] transition-colors cursor-pointer"
                    >
                      <div className="flex items-start sm:items-center gap-3 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold shrink-0 xona-digits ${
                            log.ok
                              ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                              : 'bg-[#E4572E]/15 text-[#8F2407] dark:text-[#FFB09A]'
                          }`}
                        >
                          {log.ok ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {log.statusCode
                              ? `HTTP ${toBanglaNumber(log.statusCode)}`
                              : log.ok
                                ? 'সফল'
                                : 'ব্যর্থ'}
                          </span>
                        </span>

                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                            {getProviderLabel(log.providerId)} · {getEventLabel(log.event)}
                          </p>
                          <p className="text-[11px] font-mono text-[#4C7169] dark:text-[#B9CFC9] truncate">
                            {log.targetUrl}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] shrink-0 xona-digits">
                        <span>{log.via === 'worker' ? 'সার্ভার' : 'সরাসরি'}</span>
                        {log.latencyMs !== null && (
                          <span>{toBanglaNumber(log.latencyMs)} মি.সে.</span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          <span>{formatBanglaDateTime(log.createdAt)}</span>
                        </span>
                        {isOpen ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="px-4 pb-4 pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                            ফলাফল: <span className="font-normal xona-digits">{log.message}</span>
                          </p>
                          <button
                            type="button"
                            disabled={retryingLogId === log.id}
                            onClick={() => void handleRetryWebhookLog(log)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 bg-[#0E6B5C]/8 dark:bg-[#E9A426]/12 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/15 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${retryingLogId === log.id ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {retryingLogId === log.id ? 'পাঠানো হচ্ছে...' : 'পুনরায় চেষ্টা করুন'}
                            </span>
                          </button>
                        </div>
                        {log.payloadPreview && (
                          <pre className="rounded-xl bg-[#06231E] text-[#E6F4F0] p-3 font-mono text-[11px] overflow-x-auto">
                            {log.payloadPreview}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
