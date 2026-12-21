import React, { useEffect, useState } from 'react';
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
  X,
} from 'lucide-react';
import {
  collection,
  doc,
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
import { useAdminHealthProbes } from '../../hooks/useAdminHealthProbes';
import { logAdminAudit, SYSTEM_HEALTH_SCOPE_LABELS } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { ACTIVE_FIREBASE_PROJECT_ID } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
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
  const { adminUser } = useAuth();
  const { lastBackupAt } = useSiteSettings();
  const health = useAdminHealthProbes(true);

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
  const payverifyOk = health.payVerifyStatusMeta.state === 'active';
  const allNormal =
    !health.isPending && health.healthyCount === health.totalCount && openIncidentsCount === 0;

  const serviceRows = [
    {
      id: 'worker',
      name: 'Brain Worker (/health)',
      icon: Server,
      pending: health.workerProbe === null,
      ok: Boolean(health.workerProbe?.ok),
      statusText:
        health.workerProbe === null
          ? 'যাচাই হচ্ছে...'
          : health.workerProbe.ok
            ? 'সচল'
            : 'সমস্যা শনাক্ত',
      latency:
        health.workerProbe && health.workerProbe.latencyMs > 0
          ? `${formatBnNumber(health.workerProbe.latencyMs)} মি.সে.`
          : '—',
      detail: health.workerProbe?.detail || '—',
      checkedAt: health.lastCheckedAt || '—',
    },
    {
      id: 'firestore',
      name: `Firestore (${ACTIVE_FIREBASE_PROJECT_ID})`,
      icon: Database,
      pending: health.firestoreProbe === null,
      ok: Boolean(health.firestoreProbe?.ok),
      statusText:
        health.firestoreProbe === null
          ? 'যাচাই হচ্ছে...'
          : health.firestoreProbe.ok
            ? 'সচল'
            : 'সমস্যা শনাক্ত',
      latency:
        health.firestoreProbe && health.firestoreProbe.latencyMs > 0
          ? `${formatBnNumber(health.firestoreProbe.latencyMs)} মি.সে.`
          : '—',
      detail: health.firestoreProbe?.detail || '—',
      checkedAt: health.lastCheckedAt || '—',
    },
    {
      id: 'payverify',
      name: 'PayVerify গেটওয়ে',
      icon: CreditCard,
      pending: !health.payVerifyLoaded,
      ok: payverifyOk,
      statusText: health.payVerifyLoaded ? health.payVerifyStatusMeta.labelBn : 'যাচাই হচ্ছে...',
      latency: '—',
      detail: payverifyOk
        ? 'স্বয়ংক্রিয় গেটওয়ে ও ওয়েবহুক সক্রিয়'
        : health.payVerifyStatusMeta.state === 'configured'
          ? 'কী সেট করা আছে, তবে চালু করা হয়নি'
          : 'সেটিংস থেকে PayVerify কনফিগার করুন',
      checkedAt: health.lastCheckedAt || '—',
    },
    {
      id: 'widget',
      name: 'ওয়েবসাইট উইজেট',
      icon: Layers,
      pending: health.widgetProbe === null,
      ok: Boolean(health.widgetProbe?.ok),
      statusText:
        health.widgetProbe === null
          ? 'যাচাই হচ্ছে...'
          : health.widgetProbe.ok
            ? 'সচল'
            : 'অনুপস্থিত',
      latency: '—',
      detail: `${health.widgetProbe?.detail || '—'} · ডেমো: ${health.demoStatusMeta.labelBn}`,
      checkedAt: health.lastCheckedAt || '—',
    },
    {
      id: 'backup',
      name: 'প্ল্যাটফর্ম ব্যাকআপ',
      icon: Archive,
      pending: false,
      ok: health.backupOk,
      statusText: health.backupOk
        ? 'সুরক্ষিত'
        : health.lastBackupDate
          ? 'পুরনো ব্যাকআপ'
          : 'ব্যাকআপ বাকি',
      latency: '—',
      detail: health.lastBackupDate
        ? `সর্বশেষ: ${formatBanglaDateTime(lastBackupAt)}`
        : 'সেটিংস থেকে প্রথম JSON ব্যাকআপ নিন',
      checkedAt: health.lastCheckedAt || '—',
    },
    {
      id: '2fa',
      name: 'সুপার অ্যাডমিন 2FA',
      icon: KeyRound,
      pending: false,
      ok: health.has2fa,
      statusText: health.has2fa ? 'চালু' : 'বন্ধ',
      latency: '—',
      detail: health.has2fa ? 'TOTP সুরক্ষা সক্রিয়' : 'নিরাপত্তা সেটিংস থেকে 2FA চালু করুন',
      checkedAt: health.lastCheckedAt || '—',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            সিস্টেম স্বাস্থ্য
          </h1>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সক্রিয় ইনসিডেন্ট: {formatBnNumber(openIncidentsCount)}টি
            {health.lastCheckedAt ? ` · সর্বশেষ যাচাই: ${health.lastCheckedAt}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={health.checking}
            onClick={() => void health.runLiveProbes()}
            className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${health.checking ? 'animate-spin' : ''}`} />
            <span>আবার যাচাই করুন</span>
          </button>
          <Link to="/status" className="xona-btn-secondary px-4 py-2 text-xs">
            <ExternalLink className="h-3.5 w-3.5" />
            <span>পাবলিক স্ট্যাটাস</span>
          </Link>
        </div>
      </div>

      {/* Verdict Banner Top (shared source with Dashboard) */}
      <div
        className={`xona-glass p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
          health.isPending
            ? 'border-[#0E6B5C]/25 bg-[#0E6B5C]/[0.04]'
            : allNormal
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/[0.07]'
              : 'border-[#E9A426]/45 bg-[#E9A426]/[0.07]'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {health.isPending ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" />
          ) : allNormal ? (
            <CheckCircle2 className="h-5 w-5 text-[#2FBF71] shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-[#E9A426] shrink-0 mt-0.5" />
          )}
          <div>
            <p className="text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {health.isPending
                ? 'সিস্টেম স্বাস্থ্য যাচাই হচ্ছে...'
                : allNormal
                  ? `সব স্বাভাবিক — ${formatBnNumber(health.healthyCount)}/${formatBnNumber(health.totalCount)}টি সেবা সচল`
                  : `মনোযোগ প্রয়োজন — ${formatBnNumber(health.healthyCount)}/${formatBnNumber(health.totalCount)}টি স্বাভাবিক${openIncidentsCount > 0 ? ` · ${formatBnNumber(openIncidentsCount)}টি খোলা ইনসিডেন্ট` : ''}`}
            </p>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
              পরিসর: {SYSTEM_HEALTH_SCOPE_LABELS.join(' · ')}
            </p>
          </div>
        </div>
        <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] shrink-0">
          ডেমো: {health.demoStatusMeta.labelBn}
        </span>
      </div>

      {/* Compact Service Status Table */}
      <section className="xona-glass overflow-hidden">
        <div className="overflow-x-auto xona-scroll-clean">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#4C7169] dark:text-[#B9CFC9]">
                <th className="py-3 px-4 font-semibold">সেবা</th>
                <th className="py-3 px-4 font-semibold">অবস্থা</th>
                <th className="py-3 px-4 font-semibold">লেটেন্সি</th>
                <th className="py-3 px-4 font-semibold">বিবরণ</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">শেষ যাচাই</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
              {serviceRows.map((row) => {
                const Icon = row.icon;
                return (
                  <tr key={row.id} className="hover:bg-[#0E6B5C]/4 dark:hover:bg-[#FAF6F0]/4">
                    <td className="py-3.5 px-4 whitespace-nowrap font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      <span className="inline-flex items-center gap-2">
                        <Icon className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                        {row.name}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-bold ${
                          row.pending
                            ? 'text-[#4C7169] dark:text-[#B9CFC9]'
                            : row.ok
                              ? 'text-[#177442] dark:text-[#7CE8AB]'
                              : 'text-[#B53714] dark:text-[#FFB09A]'
                        }`}
                      >
                        {row.pending ? (
                          <Activity className="h-3.5 w-3.5" />
                        ) : row.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        )}
                        {row.statusText}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap xona-digits tabular-nums text-[#355952] dark:text-[#B9CFC9]">
                      {row.latency}
                    </td>
                    <td className="py-3.5 px-4 text-[#355952] dark:text-[#B9CFC9] min-w-[200px]">
                      {row.detail}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap xona-digits text-[#4C7169] dark:text-[#B9CFC9]">
                      {row.checkedAt}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Incidents Section */}
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ইনসিডেন্ট লগ
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowCreateForm(true)}
            className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>নতুন ইনসিডেন্ট</span>
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-3.5 py-2.5 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB]">
            {feedback}
          </div>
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
              কোনো সার্ভিসে সমস্যা দেখা দিলে “নতুন ইনসিডেন্ট” থেকে লগ করতে পারবেন।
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

      {/* Slide-over Incident Form Drawer */}
      {showCreateForm && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/60 backdrop-blur-sm"
          onClick={() => setShowCreateForm(false)}
        >
          <form
            onSubmit={handleCreateIncident}
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-md bg-[#FAF6F0] dark:bg-[#0A2E27] border-l border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 shadow-2xl flex flex-col"
          >
            <div className="px-6 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নতুন ইনসিডেন্ট লগ
              </h2>
              <button
                type="button"
                aria-label="ড্রয়ার বন্ধ করুন"
                onClick={() => setShowCreateForm(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto xona-scroll-clean p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  সেবা / কম্পোনেন্ট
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
                  <option value="minor">সাধারণ</option>
                  <option value="major">গুরুতর</option>
                  <option value="critical">জরুরি</option>
                </select>
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  <span>শিরোনাম *</span>
                  {!title.trim() && (
                    <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                      খালি
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="যেমন: Worker ভয়েস কল লেটেন্সি বৃদ্ধি"
                  className="xona-input text-xs placeholder:italic"
                />
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                  <span>বিস্তারিত বিবরণ ও প্রভাব *</span>
                  {!details.trim() && (
                    <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                      খালি
                    </span>
                  )}
                </label>
                <textarea
                  rows={5}
                  required
                  maxLength={1500}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="যেমন: কোন সার্ভিসে কী সমস্যা হচ্ছে এবং সমাধানের পদক্ষেপ কী..."
                  className="xona-input text-xs placeholder:italic"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-end gap-2.5">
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
        </div>
      )}
    </div>
  );
}
