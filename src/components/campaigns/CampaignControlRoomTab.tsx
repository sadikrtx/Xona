import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Bot,
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Megaphone,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Webhook,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  CAMPAIGN_TYPE_OPTIONS,
  countQueueMetrics,
  estimateCampaignCost,
  exportCampaignResultsCsv,
  formatBanglaClockWindow,
  getCampaignTypeLabel,
  getDefaultCampaignInstruction,
  getEffectiveDailyAttemptCount,
  getLocalDateKey,
  getQueueStatusMeta,
  isSafeHttpsWebhookUrl,
  isWithinCallingWindow,
} from '../../lib/campaignUtils';
import { fetchDoNotCallPhoneSet } from '../../lib/customerCrmUtils';
import { db } from '../../lib/firebase';
import {
  computeTodayMinutesUsed,
  isPhoneBlocked,
  normalizeAbuseSettings,
} from '../../lib/securityUtils';
import { isSipSoftphoneReady } from '../../lib/sipUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type CampaignQueueItemRecord,
  type CampaignQueueStatus,
  type CampaignRecord,
  type CampaignType,
  type CampaignWebhookSettings,
  type OutboundLockRecord,
  type SipSettingsRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { CallDetailPanel } from '../history/CallDetailPanel';
import { CampaignRunnerStage } from './CampaignRunnerStage';
import {
  CustomerImportModal,
  type CustomerImportSubmitRow,
} from './CustomerImportModal';

interface CampaignControlRoomTabProps {
  tenant: TenantRecord | null;
  sipSettings: SipSettingsRecord | null;
  urlCampaignId?: string;
  onSelectCampaignId?: (campaignId: string | null) => void;
  onNavigateTab: (tab: TenantTabId) => void;
}

type QueueFilterId = 'all' | 'pending' | 'confirmed' | 'cancelled' | 'callback' | 'unreachable';

const QUEUE_FILTER_OPTIONS: { id: QueueFilterId; label: string }[] = [
  { id: 'all', label: 'সব' },
  { id: 'pending', label: 'অপেক্ষমাণ' },
  { id: 'confirmed', label: 'নিশ্চিত' },
  { id: 'cancelled', label: 'বাতিল' },
  { id: 'callback', label: 'কলব্যাক' },
  { id: 'unreachable', label: 'উত্তর মেলেনি / ব্যর্থ' },
];

export function CampaignControlRoomTab({
  tenant,
  sipSettings,
  urlCampaignId,
  onSelectCampaignId,
  onNavigateTab,
}: CampaignControlRoomTabProps) {
  const { user, userLink, staffProfile } = useAuth();
  const { workerUrl, activePlans } = useSiteSettings();

  const tenantId = tenant?.tenantId ?? '';
  const myUid = user?.uid ?? '';
  const myName =
    staffProfile?.name || userLink?.name || tenant?.ownerName || user?.email || 'মালিক';

  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [queueByCampaign, setQueueByCampaign] = useState<
    Record<string, CampaignQueueItemRecord[]>
  >({});
  const [activeLocks, setActiveLocks] = useState<OutboundLockRecord[]>([]);
  const [recentCalls, setRecentCalls] = useState<TenantCallRecord[]>([]);

  // Selection & Runner state (synced with /app/campaigns/:id URL)
  const [selectedCampaignId, setSelectedCampaignIdState] = useState<string | null>(
    urlCampaignId ?? null,
  );
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueFilterId>('all');

  useEffect(() => {
    setSelectedCampaignIdState(urlCampaignId ?? null);
  }, [urlCampaignId]);

  const setSelectedCampaignId = (nextId: string | null) => {
    setSelectedCampaignIdState(nextId);
    onSelectCampaignId?.(nextId);
  };

  // Create / Edit campaign sheet
  const [formOpen, setFormOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignRecord | null>(null);
  const [campName, setCampName] = useState('');
  const [campType, setCampType] = useState<CampaignType>('order_confirmation');
  const [campInstruction, setCampInstruction] = useState(
    getDefaultCampaignInstruction('order_confirmation'),
  );
  const [instructionTouched, setInstructionTouched] = useState(false);
  const [windowStart, setWindowStart] = useState('09:00');
  const [windowEnd, setWindowEnd] = useState('21:00');
  const [maxAttempts, setMaxAttempts] = useState(2);
  const [retryGapHours, setRetryGapHours] = useState(3);
  const [dailyLimit, setDailyLimit] = useState(100);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingCampaign, setSavingCampaign] = useState(false);

  // Import modal & DNC set
  const [importOpen, setImportOpen] = useState(false);
  const [importingRows, setImportingRows] = useState(false);
  const [doNotCallPhones, setDoNotCallPhones] = useState<Set<string>>(new Set());

  // Webhook settings (private doc, secret masked after save)
  const [webhookSettings, setWebhookSettings] = useState<CampaignWebhookSettings | null>(
    null,
  );
  const [webhookEditing, setWebhookEditing] = useState(false);
  const [webhookUrlInput, setWebhookUrlInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [showWebhookSecretInput, setShowWebhookSecretInput] = useState(false);
  const [showSavedWebhookSecret, setShowSavedWebhookSecret] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [savingWebhook, setSavingWebhook] = useState(false);

  // Call detail inspection
  const [inspectedCall, setInspectedCall] = useState<TenantCallRecord | null>(null);
  const [loadingInspectedCall, setLoadingInspectedCall] = useState(false);

  const [savingConsent, setSavingConsent] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3600);
  };

  // 1. Subscribe to tenant campaigns
  useEffect(() => {
    if (!tenantId) {
      setCampaigns([]);
      setLoadingCampaigns(false);
      return;
    }

    setLoadingCampaigns(true);
    const campQuery = query(
      collection(db, 'tenants', tenantId, 'campaigns'),
      orderBy('updatedAt', 'desc'),
      limit(20),
    );
    const unsubCamps = onSnapshot(
      campQuery,
      (snap) => {
        const list: CampaignRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CampaignRecord, 'id'>),
        }));
        setCampaigns(list);
        setLoadingCampaigns(false);
      },
      () => {
        setLoadingCampaigns(false);
      },
    );

    const unsubLocks = onSnapshot(
      collection(db, 'tenants', tenantId, 'outboundLocks'),
      (snap) => {
        setActiveLocks(snap.docs.map((d) => d.data() as OutboundLockRecord));
      },
      () => undefined,
    );

    const unsubWebhook = onSnapshot(
      doc(db, 'tenants', tenantId, 'private', 'campaignWebhook'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as CampaignWebhookSettings;
          setWebhookSettings(data);
        } else {
          setWebhookSettings(null);
          setWebhookEditing(true);
        }
      },
      () => undefined,
    );

    const recentCallsQuery = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(100),
    );
    const unsubRecentCalls = onSnapshot(
      recentCallsQuery,
      (snap) => {
        setRecentCalls(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              tenantId,
              source: typeof data.source === 'string' ? data.source : 'widget',
              direction: typeof data.direction === 'string' ? data.direction : 'inbound',
              status: typeof data.status === 'string' ? data.status : 'completed',
              startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
              endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
              durationSeconds:
                typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
              minutesUsed: typeof data.minutesUsed === 'number' ? data.minutesUsed : 0,
              transcript: '',
              summary: '',
              unanswered: [],
            };
          }),
        );
      },
      () => undefined,
    );

    return () => {
      unsubCamps();
      unsubLocks();
      unsubWebhook();
      unsubRecentCalls();
    };
  }, [tenantId]);

  // 2. Subscribe cleanly to queues of loaded campaigns for live counts & cross-campaign duplicate checks
  useEffect(() => {
    if (!tenantId || campaigns.length === 0) {
      setQueueByCampaign({});
      return;
    }

    const unsubs: Array<() => void> = [];
    for (const camp of campaigns) {
      const qRef = query(
        collection(db, 'tenants', tenantId, 'campaigns', camp.id, 'queue'),
        orderBy('createdAt', 'asc'),
        limit(500),
      );
      const unsub = onSnapshot(
        qRef,
        (snap) => {
          const items: CampaignQueueItemRecord[] = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CampaignQueueItemRecord, 'id'>),
          }));
          setQueueByCampaign((prev) => ({
            ...prev,
            [camp.id]: items,
          }));
        },
        () => undefined,
      );
      unsubs.push(unsub);
    }

    return () => {
      for (const fn of unsubs) fn();
    };
  }, [campaigns, tenantId]);

  useEffect(() => {
    if (!tenantId) {
      setDoNotCallPhones(new Set());
      return;
    }
    let cancelled = false;
    void fetchDoNotCallPhoneSet(db, tenantId)
      .then((set) => {
        if (!cancelled) setDoNotCallPhones(set);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tenantId, importOpen, runnerOpen]);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) ?? null,
    [campaigns, selectedCampaignId],
  );

  const selectedQueue = useMemo(
    () => (selectedCampaign ? queueByCampaign[selectedCampaign.id] ?? [] : []),
    [queueByCampaign, selectedCampaign],
  );

  const selectedMetrics = useMemo(() => countQueueMetrics(selectedQueue), [selectedQueue]);

  // Existing normalized phones in selected campaign (skipped if duplicated)
  const existingCampaignPhones = useMemo(
    () => new Set(selectedQueue.map((item) => item.phone)),
    [selectedQueue],
  );

  // Active/pending phones in OTHER campaigns -> warned by campaign name
  const otherActiveCampaignPhones = useMemo(() => {
    const map = new Map<string, string>();
    for (const camp of campaigns) {
      if (camp.id === selectedCampaignId) continue;
      if (camp.status === 'completed') continue;
      const qItems = queueByCampaign[camp.id] ?? [];
      for (const it of qItems) {
        if (
          it.status === 'pending' ||
          it.status === 'calling' ||
          it.status === 'callback' ||
          ((it.status === 'no-answer' || it.status === 'busy') &&
            it.attempts < camp.maxAttempts)
        ) {
          if (!map.has(it.phone)) {
            map.set(it.phone, camp.name);
          }
        }
      }
    }
    return map;
  }, [campaigns, queueByCampaign, selectedCampaignId]);

  const filteredQueue = useMemo(() => {
    switch (queueFilter) {
      case 'pending':
        return selectedQueue.filter(
          (i) => i.status === 'pending' || i.status === 'calling',
        );
      case 'confirmed':
        return selectedQueue.filter((i) => i.status === 'confirmed');
      case 'cancelled':
        return selectedQueue.filter((i) => i.status === 'cancelled');
      case 'callback':
        return selectedQueue.filter((i) => i.status === 'callback');
      case 'unreachable':
        return selectedQueue.filter(
          (i) =>
            i.status === 'no-answer' ||
            i.status === 'busy' ||
            i.status === 'failed' ||
            i.status === 'done',
        );
      default:
        return selectedQueue;
    }
  }, [queueFilter, selectedQueue]);

  const sipReady = useMemo(() => isSipSoftphoneReady(sipSettings), [sipSettings]);

  const effectiveAbuse = useMemo(
    () => normalizeAbuseSettings(tenant?.abuseSettings),
    [tenant?.abuseSettings],
  );

  const todayMinutesUsed = useMemo(
    () => computeTodayMinutesUsed(recentCalls),
    [recentCalls],
  );

  // Real average call duration from tenant calls (fallback 1.5 min/call)
  const avgCallMinutes = useMemo(() => {
    const answered = recentCalls.filter((c) => c.durationSeconds > 15);
    if (answered.length < 3) return 1.5;
    const totalSec = answered.reduce((sum, c) => sum + c.durationSeconds, 0);
    return Math.max(0.5, Math.min(8, totalSec / answered.length / 60));
  }, [recentCalls]);

  const costEstimate = useMemo(() => {
    if (!selectedCampaign) return null;
    return estimateCampaignCost({
      queue: selectedQueue,
      maxAttempts: selectedCampaign.maxAttempts || 2,
      doNotCallPhones,
      blockedPhones: effectiveAbuse.blockedPhones,
      balanceMinutes: tenant?.minutesBalance ?? 0,
      avgMinutesPerCall: avgCallMinutes,
      activePlans,
    });
  }, [
    activePlans,
    avgCallMinutes,
    doNotCallPhones,
    effectiveAbuse.blockedPhones,
    selectedCampaign,
    selectedQueue,
    tenant?.minutesBalance,
  ]);

  const scheduleWindowStatus = useMemo(() => {
    if (!selectedCampaign) return null;
    return isWithinCallingWindow(
      selectedCampaign.windowStart || '09:00',
      selectedCampaign.windowEnd || '21:00',
    );
  }, [selectedCampaign]);

  const createCampaignBlocker = useMemo<{
    reason: string;
    actionLabel: string;
    targetTab: TenantTabId;
  } | null>(() => {
    if (!sipReady.ready) {
      return {
        reason: sipReady.reason,
        actionLabel: 'নাম্বার সেটআপে যান',
        targetTab: 'numbers',
      };
    }
    if ((tenant?.minutesBalance ?? 0) <= 0) {
      return {
        reason: 'মিনিট ব্যালান্স ০ — নতুন ক্যাম্পেইন তৈরি ও কল শুরু করতে মিনিট যোগ করুন।',
        actionLabel: 'বিলিং দেখুন',
        targetTab: 'billing',
      };
    }
    return null;
  }, [sipReady, tenant?.minutesBalance]);

  // Open Create or Edit Sheet
  const openCreateSheet = () => {
    setEditingCampaign(null);
    setCampName('');
    setCampType('order_confirmation');
    setCampInstruction(getDefaultCampaignInstruction('order_confirmation'));
    setInstructionTouched(false);
    setWindowStart('09:00');
    setWindowEnd('21:00');
    setMaxAttempts(2);
    setRetryGapHours(3);
    setDailyLimit(100);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditSheet = (camp: CampaignRecord) => {
    setEditingCampaign(camp);
    setCampName(camp.name);
    setCampType(camp.type);
    setCampInstruction(camp.instruction);
    setInstructionTouched(true);
    setWindowStart(camp.windowStart || '09:00');
    setWindowEnd(camp.windowEnd || '21:00');
    setMaxAttempts(camp.maxAttempts || 2);
    setRetryGapHours(camp.retryGapHours ?? 3);
    setDailyLimit(camp.dailyLimit || 100);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || savingCampaign) return;
    setFormError(null);

    const trimmedName = campName.trim();
    const trimmedInst = campInstruction.trim();
    if (!trimmedName) {
      setFormError('ক্যাম্পেইনের নাম লিখুন');
      return;
    }
    if (!trimmedInst) {
      setFormError('AI কল নির্দেশনা লিখুন');
      return;
    }

    const safeMaxAttempts = Math.min(10, Math.max(1, Math.trunc(Number(maxAttempts) || 2)));
    const safeRetryGap = Math.min(72, Math.max(0, Number(retryGapHours) || 0));
    const safeDailyLimit = Math.min(5000, Math.max(1, Math.trunc(Number(dailyLimit) || 100)));

    setSavingCampaign(true);
    try {
      if (editingCampaign) {
        await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', editingCampaign.id), {
          name: trimmedName.slice(0, 120),
          type: campType,
          instruction: trimmedInst.slice(0, 3000),
          windowStart: windowStart || '09:00',
          windowEnd: windowEnd || '21:00',
          maxAttempts: safeMaxAttempts,
          retryGapHours: safeRetryGap,
          dailyLimit: safeDailyLimit,
          updatedAt: serverTimestamp(),
        });
        showToast('ক্যাম্পেইন আপডেট হয়েছে');
      } else {
        const newId = `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'tenants', tenantId, 'campaigns', newId), {
          tenantId,
          name: trimmedName.slice(0, 120),
          type: campType,
          instruction: trimmedInst.slice(0, 3000),
          windowStart: windowStart || '09:00',
          windowEnd: windowEnd || '21:00',
          maxAttempts: safeMaxAttempts,
          retryGapHours: safeRetryGap,
          dailyLimit: safeDailyLimit,
          status: 'draft',
          consentChecked: false,
          consentByUid: null,
          consentByName: null,
          consentAt: null,
          callsAttemptedToday: 0,
          lastRunDateKey: getLocalDateKey(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSelectedCampaignId(newId);
        showToast('নতুন ক্যাম্পেইন তৈরি হয়েছে');
      }
      setFormOpen(false);
    } catch (err) {
      console.error('Save campaign error:', err);
      setFormError('ক্যাম্পেইন সেভ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingCampaign(false);
    }
  };

  const handleToggleConsent = async (camp: CampaignRecord, checked: boolean) => {
    if (!tenantId || !myUid || savingConsent) return;
    setSavingConsent(true);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', camp.id), {
        consentChecked: checked,
        consentByUid: checked ? myUid : null,
        consentByName: checked ? myName : null,
        consentAt: checked ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      });
      showToast(
        checked
          ? 'কাস্টমার সম্মতি রেকর্ড করা হয়েছে'
          : 'সম্মতি প্রত্যাহার করা হয়েছে',
      );
    } catch {
      showToast('সম্মতি আপডেট করা যায়নি');
    } finally {
      setSavingConsent(false);
    }
  };

  const handleImportCustomers = async (rows: CustomerImportSubmitRow[]) => {
    if (!tenantId || !selectedCampaign || rows.length === 0) return;
    setImportingRows(true);
    try {
      const latestDnc = await fetchDoNotCallPhoneSet(db, tenantId).catch(() => doNotCallPhones);
      setDoNotCallPhones(latestDnc);
      const blockedPhones = tenant?.abuseSettings?.blockedPhones;
      const allowedRows = rows.filter(
        (r) => !latestDnc.has(r.phone) && !isPhoneBlocked(r.phone, blockedPhones),
      );
      const skippedDncCount = rows.length - allowedRows.length;

      if (allowedRows.length === 0) {
        showToast(
          `${toBanglaNumber(skippedDncCount)}টি নাম্বার "কল করবেন না" বা ব্লক তালিকায় থাকায় যোগ করা হয়নি`,
        );
        return;
      }

      for (let i = 0; i < allowedRows.length; i += 350) {
        const chunk = allowedRows.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const r of chunk) {
          const itemId = `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          batch.set(
            doc(
              db,
              'tenants',
              tenantId,
              'campaigns',
              selectedCampaign.id,
              'queue',
              itemId,
            ),
            {
              campaignId: selectedCampaign.id,
              tenantId,
              name: r.name,
              phone: r.phone,
              orderId: r.orderId,
              amount: r.amount,
              status: 'pending' as CampaignQueueStatus,
              attempts: 0,
              lastAttemptAt: null,
              nextRetryAt: null,
              outcomeNote: null,
              callId: null,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          );
        }
        await batch.commit();
      }

      if (selectedCampaign.status === 'completed') {
        await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', selectedCampaign.id), {
          status: 'paused',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      showToast(
        skippedDncCount > 0
          ? `${toBanglaNumber(allowedRows.length)} জন কাস্টমার কিউতে যোগ হয়েছে (${toBanglaNumber(skippedDncCount)}টি 'কল করবেন না' নাম্বার বাদ)`
          : `${toBanglaNumber(allowedRows.length)} জন কাস্টমার কিউতে যোগ হয়েছে`,
      );
    } catch (err) {
      console.error('Import queue rows error:', err);
      showToast('কাস্টমার যোগ করতে সমস্যা হয়েছে');
    } finally {
      setImportingRows(false);
    }
  };

  const handleDeleteQueueItem = async (item: CampaignQueueItemRecord) => {
    if (!tenantId || !selectedCampaign) return;
    try {
      await deleteDoc(
        doc(
          db,
          'tenants',
          tenantId,
          'campaigns',
          selectedCampaign.id,
          'queue',
          item.id,
        ),
      );
      showToast('তালিকা থেকে সরানো হয়েছে');
    } catch {
      showToast('সরানো যায়নি');
    }
  };

  const handleInspectCallRecord = async (item: CampaignQueueItemRecord) => {
    if (!tenantId || !item.callId) return;
    setLoadingInspectedCall(true);
    try {
      const snap = await getDoc(doc(db, 'tenants', tenantId, 'calls', item.callId));
      if (!snap.exists()) {
        showToast('এই কলের বিস্তারিত রেকর্ড পাওয়া যায়নি');
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      setInspectedCall({
        id: snap.id,
        tenantId,
        source: typeof data.source === 'string' ? data.source : 'campaign',
        direction: typeof data.direction === 'string' ? data.direction : 'outbound',
        status: typeof data.status === 'string' ? data.status : 'completed',
        startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
        endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
        durationSeconds:
          typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
        minutesUsed: typeof data.minutesUsed === 'number' ? data.minutesUsed : 0,
        transcript: typeof data.transcript === 'string' ? data.transcript : '',
        summary: typeof data.summary === 'string' ? data.summary : '',
        unanswered: Array.isArray(data.unanswered)
          ? data.unanswered.filter((q): q is string => typeof q === 'string')
          : [],
        customerName:
          typeof data.customerName === 'string' ? data.customerName : item.name,
        customerPhone:
          typeof data.customerPhone === 'string' ? data.customerPhone : item.phone,
        staffName: typeof data.staffName === 'string' ? data.staffName : null,
        staffExtension:
          typeof data.staffExtension === 'number' ? data.staffExtension : null,
        campaignId: selectedCampaign?.id ?? null,
        campaignName: selectedCampaign?.name ?? null,
        orderId: item.orderId || null,
        outcome: item.status,
      });
    } catch {
      showToast('কল রেকর্ড খোলা যায়নি');
    } finally {
      setLoadingInspectedCall(false);
    }
  };

  // Save Webhook Settings (secret masked/locked after save)
  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || savingWebhook) return;
    setWebhookError(null);

    const url = webhookUrlInput.trim();
    if (!isSafeHttpsWebhookUrl(url)) {
      setWebhookError('সঠিক https:// ওয়েবসার্ভার ঠিকানা দিন');
      return;
    }

    setSavingWebhook(true);
    try {
      await setDoc(doc(db, 'tenants', tenantId, 'private', 'campaignWebhook'), {
        callbackUrl: url,
        secretValue: webhookSecretInput.trim(),
        lastStatus: webhookSettings?.lastStatus ?? null,
        lastCode: webhookSettings?.lastCode ?? null,
        lastError: webhookSettings?.lastError ?? null,
        lastTestedAt: webhookSettings?.lastTestedAt ?? null,
        updatedAt: serverTimestamp(),
      });
      setWebhookUrlInput('');
      setWebhookSecretInput('');
      setWebhookEditing(false);
      showToast('ফলাফল ওয়েবহুক সেভ হয়েছে');
    } catch {
      setWebhookError('ওয়েবহুক সেভ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleRemoveWebhook = async () => {
    if (!tenantId || savingWebhook) return;
    setSavingWebhook(true);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'private', 'campaignWebhook'));
      setWebhookUrlInput('');
      setWebhookSecretInput('');
      setWebhookEditing(true);
      showToast('ওয়েবহুক সরানো হয়েছে');
    } catch {
      showToast('ওয়েবহুক সরানো যায়নি');
    } finally {
      setSavingWebhook(false);
    }
  };

  const startCampaignEligibility = useMemo(() => {
    if (!selectedCampaign) {
      return { canStart: false, reason: '', targetTab: null as TenantTabId | null, actionLabel: '' };
    }
    if (!selectedCampaign.consentChecked) {
      return {
        canStart: false,
        reason:
          'সম্মতি ছাড়া কল শুরু করা যাবে না — নিচের সম্মতি বক্সে টিক দিন।',
        targetTab: null as TenantTabId | null,
        actionLabel: '',
      };
    }
    if (!sipReady.ready) {
      return {
        canStart: false,
        reason: sipReady.reason,
        targetTab: 'numbers' as TenantTabId,
        actionLabel: 'নাম্বার সেটআপ দেখুন',
      };
    }
    if (!workerUrl || !tenant?.widgetKey) {
      return {
        canStart: false,
        reason: 'AI ভয়েস সার্ভিস ও ওয়েবসাইট উইজেট চালু থাকলে তবেই ক্যাম্পেইন কল চলবে।',
        targetTab: 'numbers' as TenantTabId,
        actionLabel: 'উইজেট সেটআপ দেখুন',
      };
    }
    if ((tenant?.minutesBalance ?? 0) <= 0) {
      return {
        canStart: false,
        reason: 'মিনিট ব্যালান্স ০ — বিলিং থেকে মিনিট যোগ করে কল শুরু করুন।',
        targetTab: 'billing' as TenantTabId,
        actionLabel: 'বিলিং দেখুন',
      };
    }
    if (effectiveAbuse.dailyMinuteCap > 0 && todayMinutesUsed >= effectiveAbuse.dailyMinuteCap) {
      return {
        canStart: false,
        reason: `আজকের দৈনিক মিনিট সীমা (${toBanglaNumber(effectiveAbuse.dailyMinuteCap)} মিনিট) পূর্ণ হয়েছে।`,
        targetTab: 'settings' as TenantTabId,
        actionLabel: 'সেটিংস দেখুন',
      };
    }
    if (selectedQueue.length === 0) {
      return {
        canStart: false,
        reason: 'কল করার জন্য আগে কমপক্ষে ১ জন কাস্টমার যোগ করুন।',
        targetTab: null as TenantTabId | null,
        actionLabel: '',
      };
    }
    const remaining = selectedQueue.some(
      (i) =>
        i.status === 'pending' ||
        ((i.status === 'no-answer' || i.status === 'busy') &&
          i.attempts < selectedCampaign.maxAttempts),
    );
    if (!remaining) {
      return {
        canStart: false,
        reason: 'এই ক্যাম্পেইনে কল করার মতো আর কোনো অপেক্ষমাণ কাস্টমার নেই।',
        targetTab: null as TenantTabId | null,
        actionLabel: '',
      };
    }
    return { canStart: true, reason: '', targetTab: null as TenantTabId | null, actionLabel: '' };
  }, [
    effectiveAbuse.dailyMinuteCap,
    selectedCampaign,
    selectedQueue,
    sipReady,
    tenant?.minutesBalance,
    tenant?.widgetKey,
    todayMinutesUsed,
    workerUrl,
  ]);

  // If Supervised Runner Stage is open
  if (runnerOpen && selectedCampaign && tenant) {
    return (
      <CampaignRunnerStage
        tenant={tenant}
        campaign={selectedCampaign}
        queue={selectedQueue}
        sipSettings={sipSettings}
        activeLocks={activeLocks}
        webhookSettings={webhookSettings}
        doNotCallPhones={doNotCallPhones}
        onExitStage={() => setRunnerOpen(false)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* HEADER BAR */}
      {!selectedCampaign ? (
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Megaphone className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>AI আউটবাউন্ড কন্ট্রোল রুম</span>
            </p>
            <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              অর্ডার কনফার্মেশন ও ক্যাম্পেইন
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
              আপনার 096 নাম্বার দিয়ে AI একে একে কাস্টমারদের কল করে বাংলায় অর্ডার কনফার্ম বা বাতিল নোট করবে।
            </p>
          </div>

          <button
            type="button"
            disabled={Boolean(createCampaignBlocker)}
            onClick={openCreateSheet}
            title={createCampaignBlocker?.reason}
            className="xona-btn-primary px-5 py-3 text-sm shrink-0 self-start sm:self-auto cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            <span>নতুন ক্যাম্পেইন</span>
          </button>
        </header>
      ) : (
        /* DETAIL CONTROL ROOM HEADER */
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedCampaignId(null);
                setInspectedCall(null);
                setQueueFilter('all');
              }}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              <span>সব ক্যাম্পেইনে ফিরুন</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openEditSheet(selectedCampaign)}
                className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" strokeWidth={2} />
                <span>সেটিংস</span>
              </button>

              <button
                type="button"
                disabled={selectedQueue.length === 0}
                onClick={() =>
                  exportCampaignResultsCsv(selectedCampaign.name, selectedQueue)
                }
                className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={2} />
                <span>ফলাফল CSV ডাউনলোড</span>
              </button>

              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" strokeWidth={2} />
                <span>কাস্টমার যোগ করুন</span>
              </button>
            </div>
          </div>

          <div className="xona-glass p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                <span className="rounded-full bg-[#0E6B5C]/14 dark:bg-[#0E6B5C]/45 text-[#0E6B5C] dark:text-[#7CEAD0] px-3 py-0.5">
                  {getCampaignTypeLabel(selectedCampaign.type)}
                </span>
                <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  কলিং সময়: {formatBanglaClockWindow(selectedCampaign.windowStart, selectedCampaign.windowEnd)}
                </span>
                <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  · আজ {toBanglaNumber(getEffectiveDailyAttemptCount(selectedCampaign))} /{' '}
                  {toBanglaNumber(selectedCampaign.dailyLimit)}
                </span>
              </div>

              <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {selectedCampaign.name}
              </h1>
              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] line-clamp-2">
                {selectedCampaign.instruction}
              </p>
            </div>

            <button
              type="button"
              disabled={!startCampaignEligibility.canStart}
              onClick={() => setRunnerOpen(true)}
              className="xona-btn-primary px-6 py-3.5 text-sm sm:text-base shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Play className="h-4 w-4" strokeWidth={2.2} />
              <span>কল শুরু করুন</span>
            </button>
          </div>
        </header>
      )}

      {/* VIEW A: CAMPAIGN LIST + WEBHOOK CARD */}
      {!selectedCampaign ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Cols: Campaign Flowing List */}
          <section className="lg:col-span-8 space-y-4">
            {selectedCampaignId && !loadingCampaigns && (
              <div className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#8F5F09] dark:text-[#FFE09A]">
                <span>অনুরোধকৃত ক্যাম্পেইনটি পাওয়া যায়নি বা মুছে ফেলা হয়েছে।</span>
                <button
                  type="button"
                  onClick={() => setSelectedCampaignId(null)}
                  className="font-bold underline cursor-pointer"
                >
                  তালিকায় ফিরুন
                </button>
              </div>
            )}

            {createCampaignBlocker && (
              <div className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#8F5F09] dark:text-[#FFE09A]">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="h-5 w-5 shrink-0 mt-0.5 text-[#E9A426]"
                    strokeWidth={1.9}
                  />
                  <p className="font-medium leading-relaxed">{createCampaignBlocker.reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab(createCampaignBlocker.targetTab)}
                  className="xona-btn-secondary px-4 py-2 text-xs shrink-0 self-start sm:self-auto cursor-pointer"
                >
                  <span>{createCampaignBlocker.actionLabel}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            )}

            {loadingCampaigns ? (
              <div className="xona-glass px-6 py-10 text-center text-sm text-[#355952] dark:text-[#B9CFC9] flex items-center justify-center gap-2.5">
                <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                <span>ক্যাম্পেইন তালিকা লোড হচ্ছে...</span>
              </div>
            ) : campaigns.length === 0 ? (
              /* Clean Bangla Empty State */
              <div className="xona-glass px-6 py-12 text-center space-y-5">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                  <Megaphone className="h-6 w-6" strokeWidth={1.8} />
                </div>
                <div>
                  <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    এখনো কোনো ক্যাম্পেইন তৈরি হয়নি
                  </h2>
                  <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
                    কাস্টমারদের তালিকা বা অর্ডার CSV আপলোড করে প্রথম AI অর্ডার কনফার্মেশন ক্যাম্পেইন তৈরি করুন।
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(createCampaignBlocker)}
                  onClick={openCreateSheet}
                  title={createCampaignBlocker?.reason}
                  className="xona-btn-primary px-6 py-3 text-sm cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Plus className="h-4 w-4" strokeWidth={2.2} />
                  <span>প্রথম ক্যাম্পেইন তৈরি করুন</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {campaigns.map((camp) => {
                  const q = queueByCampaign[camp.id] ?? [];
                  const m = countQueueMetrics(q);
                  return (
                    <button
                      key={camp.id}
                      type="button"
                      onClick={() => setSelectedCampaignId(camp.id)}
                      className="w-full text-left xona-glass xona-card-lift p-5 space-y-3 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                              camp.status === 'running'
                                ? 'bg-[#E9A426] animate-pulse'
                                : camp.status === 'completed'
                                  ? 'bg-[#2FBF71]'
                                  : camp.status === 'paused'
                                    ? 'bg-[#F59E0B]'
                                    : 'bg-[#7D928C]'
                            }`}
                          />
                          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                            {camp.name}
                          </h2>
                        </div>

                        <span className="rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 px-3 py-0.5 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          {getCampaignTypeLabel(camp.type)}
                        </span>
                      </div>

                      {/* Real Per-Status Counts Strip */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                        <span>মোট: {toBanglaNumber(m.total)}</span>
                        <span className="text-[#187A45] dark:text-[#6EE7A8]">
                          নিশ্চিত: {toBanglaNumber(m.confirmed)}
                        </span>
                        <span className="text-[#B53714] dark:text-[#FF9E82]">
                          বাতিল: {toBanglaNumber(m.cancelled)}
                        </span>
                        <span>অপেক্ষমাণ: {toBanglaNumber(m.pending)}</span>
                        <span>কলব্যাক: {toBanglaNumber(m.callback)}</span>
                        {m.unreachable + m.failed > 0 && (
                          <span>ব্যর্থ/উত্তর নেই: {toBanglaNumber(m.unreachable + m.failed)}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right 4 Cols: Optional Webhook Write-Back Card */}
          <aside className="lg:col-span-4 xona-glass p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                  <Webhook className="h-4 w-4" strokeWidth={1.9} />
                </div>
                <div>
                  <h2 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    ফলাফল ওয়েবহুক (ঐচ্ছিক)
                  </h2>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    প্রতিটি কল শেষে আপনার অর্ডার সিস্টেমে JSON পাঠাবে
                  </p>
                </div>
              </div>
            </div>

            {webhookSettings && !webhookEditing ? (
              <div className="space-y-3">
                <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-3.5 space-y-2 text-xs">
                  <div>
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">Webhook URL</p>
                    <p className="font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] break-all">
                      {webhookSettings.callbackUrl}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                    <span className="text-[#4C7169] dark:text-[#B9CFC9] inline-flex items-center gap-1">
                      <Lock className="h-3 w-3 opacity-70" strokeWidth={1.9} />
                      <span>Secret Header</span>
                    </span>
                    {webhookSettings.secretValue ? (
                      <div className="inline-flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[#06231E] dark:text-[#FAF6F0] truncate max-w-[140px]">
                          {showSavedWebhookSecret ? webhookSettings.secretValue : '••••••••••••'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowSavedWebhookSecret((prev) => !prev)}
                          aria-label={
                            showSavedWebhookSecret ? 'সিক্রেট কী লুকান' : 'সিক্রেট কী দেখুন'
                          }
                          className="p-1 text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer shrink-0"
                        >
                          {showSavedWebhookSecret ? (
                            <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />
                          ) : (
                            <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                          )}
                        </button>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#187A45] dark:text-[#6EE7A8]">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                        <span>সেট করা নেই</span>
                      </span>
                    )}
                  </div>

                  {webhookSettings.lastStatus && (
                    <div className="pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                      <span className="text-[#4C7169] dark:text-[#B9CFC9]">সর্বশেষ পাঠানো</span>
                      <span
                        className={`font-semibold ${
                          webhookSettings.lastStatus === 'success'
                            ? 'text-[#187A45] dark:text-[#6EE7A8]'
                            : 'text-[#B53714] dark:text-[#FF9E82]'
                        }`}
                      >
                        {webhookSettings.lastStatus === 'success'
                          ? `সফল${webhookSettings.lastCode ? ` (${toBanglaNumber(webhookSettings.lastCode)})` : ''}`
                          : webhookSettings.lastError || 'ব্যর্থ'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setWebhookUrlInput(webhookSettings.callbackUrl);
                      setWebhookSecretInput('');
                      setWebhookEditing(true);
                    }}
                    className="flex-1 xona-btn-secondary py-2 px-3 text-xs cursor-pointer"
                  >
                    পরিবর্তন করুন
                  </button>
                  <button
                    type="button"
                    disabled={savingWebhook}
                    onClick={() => void handleRemoveWebhook()}
                    aria-label="ওয়েবহুক মুছুন"
                    className="rounded-full border border-[#E4572E]/35 px-3 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSaveWebhook(e)} className="space-y-3">
                <div>
                  <label htmlFor="wh-url" className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1">
                    Callback URL (HTTPS)
                  </label>
                  <input
                    id="wh-url"
                    type="url"
                    value={webhookUrlInput}
                    onChange={(e) => {
                      setWebhookUrlInput(e.target.value);
                      if (webhookError) setWebhookError(null);
                    }}
                    placeholder="https://yourstore.com/api/xona-outcome"
                    className="xona-input font-mono text-xs"
                  />
                </div>

                <div>
                  <label htmlFor="wh-secret" className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1">
                    গোপন কী (X-Xona-Secret)
                  </label>
                  <div className="relative">
                    <input
                      id="wh-secret"
                      type={showWebhookSecretInput ? 'text' : 'password'}
                      value={webhookSecretInput}
                      onChange={(e) => setWebhookSecretInput(e.target.value)}
                      placeholder="নতুন গোপন কী দিন"
                      className="xona-input font-mono text-xs pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWebhookSecretInput((prev) => !prev)}
                      aria-label={showWebhookSecretInput ? 'গোপন কী লুকান' : 'গোপন কী দেখুন'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] cursor-pointer"
                    >
                      {showWebhookSecretInput ? (
                        <EyeOff className="h-4 w-4" strokeWidth={2} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={2} />
                      )}
                    </button>
                  </div>
                </div>

                {webhookError && (
                  <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                    {webhookError}
                  </p>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingWebhook}
                    className="flex-1 xona-btn-primary py-2 px-4 text-xs cursor-pointer disabled:opacity-50"
                  >
                    {savingWebhook ? 'সেভ হচ্ছে...' : 'ওয়েবহুক সেভ করুন'}
                  </button>
                  {webhookSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setWebhookEditing(false);
                        setWebhookError(null);
                      }}
                      className="xona-btn-secondary py-2 px-3 text-xs cursor-pointer"
                    >
                      বাতিল
                    </button>
                  )}
                </div>
              </form>
            )}
          </aside>
        </div>
      ) : (
        /* VIEW B: CAMPAIGN DETAIL CONTROL ROOM */
        <div className="space-y-5">
          {/* DESIGNED OUTCOME RIBBON (Single ribbon, not separate stat cards) */}
          <section className="xona-glass px-5 py-4">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-y-4 sm:gap-y-0 sm:divide-x divide-[#0E6B5C]/14 dark:divide-[#FAF6F0]/12">
              <div className="sm:pr-4">
                <p className="text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9]">মোট</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {toBanglaNumber(selectedMetrics.total)}
                </p>
              </div>
              <div className="sm:px-4">
                <p className="text-[11px] font-medium text-[#187A45] dark:text-[#6EE7A8]">নিশ্চিত</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#187A45] dark:text-[#6EE7A8] tabular-nums">
                  {toBanglaNumber(selectedMetrics.confirmed)}
                </p>
              </div>
              <div className="sm:px-4">
                <p className="text-[11px] font-medium text-[#B53714] dark:text-[#FF9E82]">বাতিল</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#B53714] dark:text-[#FF9E82] tabular-nums">
                  {toBanglaNumber(selectedMetrics.cancelled)}
                </p>
              </div>
              <div className="sm:px-4">
                <p className="text-[11px] font-medium text-[#0E6B5C] dark:text-[#7CEAD0]">কলব্যাক</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#0E6B5C] dark:text-[#7CEAD0] tabular-nums">
                  {toBanglaNumber(selectedMetrics.callback)}
                </p>
              </div>
              <div className="sm:px-4">
                <p className="text-[11px] font-medium text-[#9A650B] dark:text-[#FCD34D]">উত্তর নেই/ব্যস্ত</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#9A650B] dark:text-[#FCD34D] tabular-nums">
                  {toBanglaNumber(selectedMetrics.unreachable + selectedMetrics.failed)}
                </p>
              </div>
              <div className="sm:pl-4">
                <p className="text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9]">অপেক্ষমাণ</p>
                <p className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {toBanglaNumber(selectedMetrics.pending)}
                </p>
              </div>
            </div>
          </section>

          {/* PRE-LAUNCH BRIEFING: Cost Estimate (Minutes / ৳) + Schedule Window + Opt-Out Guardrail */}
          {costEstimate && scheduleWindowStatus && (
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* 1. Cost Estimate Before Launch */}
              <div className="xona-glass p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Calculator className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>লঞ্চের আগে সম্ভাব্য খরচ</span>
                  </span>
                  <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    কলযোগ্য {toBanglaNumber(costEstimate.callableRecipients)} জন
                  </span>
                </div>

                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 xona-digits">
                  <span className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {costEstimate.callableRecipients === 0
                      ? '০ মিনিট'
                      : `${toBanglaNumber(costEstimate.estimatedMinMinutes)}–${toBanglaNumber(costEstimate.estimatedMaxMinutes)} মিনিট`}
                  </span>
                  {costEstimate.estimatedCostBdt !== null && costEstimate.callableRecipients > 0 && (
                    <span className="text-sm font-bold text-[#9A650B] dark:text-[#E9A426]">
                      ≈ ৳{toBanglaNumber(costEstimate.estimatedCostBdt)}–৳{toBanglaNumber(costEstimate.estimatedMaxCostBdt ?? costEstimate.estimatedCostBdt)}
                    </span>
                  )}
                </div>

                <p className="text-[11px] leading-relaxed text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  {costEstimate.perMinuteRateBdt !== null
                    ? `গড় ${toBanglaNumber(costEstimate.avgMinutesPerCall)} মি./কল ও ${costEstimate.ratePlanName ? `${costEstimate.ratePlanName} রেট ` : ''}৳${toBanglaNumber(costEstimate.perMinuteRateBdt)}/মিনিট অনুযায়ী।`
                    : `গড় ${toBanglaNumber(costEstimate.avgMinutesPerCall)} মি./কল অনুযায়ী হিসাব (প্যাকেজ মূল্য প্রকাশিত হলে ৳ হিসাব দেখাবে)।`}
                </p>

                <div className="pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2 text-[11px] xona-digits">
                  <span className="text-[#355952] dark:text-[#B9CFC9]">
                    বর্তমান ব্যালান্স: <strong>{toBanglaNumber(costEstimate.balanceMinutes)} মিনিট</strong>
                  </span>
                  {costEstimate.shortfallMinutes > 0 ? (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('billing')}
                      className="font-bold text-[#B53714] dark:text-[#FF9E82] underline cursor-pointer"
                    >
                      আরও ~{toBanglaNumber(costEstimate.shortfallMinutes)} মি. প্রয়োজন
                    </button>
                  ) : (
                    <span className="font-semibold text-[#187A45] dark:text-[#6EE7A8]">
                      ব্যালান্স পর্যাপ্ত
                    </span>
                  )}
                </div>
              </div>

              {/* 2. Schedule Window */}
              <div className="xona-glass p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Clock className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>কলিং সময়সূচি</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditSheet(selectedCampaign)}
                    className="text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    সময় বদলান
                  </button>
                </div>

                <p className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  {formatBanglaClockWindow(selectedCampaign.windowStart, selectedCampaign.windowEnd)}
                </p>

                <p
                  className={`text-xs font-semibold xona-digits ${
                    scheduleWindowStatus.allowed
                      ? 'text-[#187A45] dark:text-[#6EE7A8]'
                      : 'text-[#9A650B] dark:text-[#FCD34D]'
                  }`}
                >
                  {scheduleWindowStatus.allowed
                    ? 'এখন কলিং সময়ের ভেতরে — চালু করা যাবে'
                    : `এখন সময়ের বাইরে — পরবর্তী চালু: ${toBanglaNumber(scheduleWindowStatus.nextResumeLabel)}`}
                </p>

                <div className="pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  সর্বোচ্চ চেষ্টা {toBanglaNumber(selectedCampaign.maxAttempts)} বার · রিট্রাই গ্যাপ{' '}
                  {toBanglaNumber(selectedCampaign.retryGapHours)} ঘণ্টা · দৈনিক সীমা{' '}
                  {toBanglaNumber(selectedCampaign.dailyLimit)}
                </div>
              </div>

              {/* 3. Opt-Out / Do-Not-Call Enforcement Visibility */}
              <div className="xona-glass p-4 sm:p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Ban className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>অপ্ট-আউট ও কল-নিষেধ সুরক্ষা</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#187A45] dark:text-[#6EE7A8]">
                    সক্রিয়
                  </span>
                </div>

                <p className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  {toBanglaNumber(doNotCallPhones.size + effectiveAbuse.blockedPhones.length)}টি ব্লক নাম্বার
                </p>

                <p className="text-[11px] leading-relaxed text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  {costEstimate.skippedOptOutCount > 0
                    ? `এই তালিকার ${toBanglaNumber(costEstimate.skippedOptOutCount)}টি নাম্বার "কল করবেন না" বা ব্লক লিস্টে আছে — কল করার আগে স্বয়ংক্রিয়ভাবে বাদ পড়বে।`
                    : 'কাস্টমার বইয়ের "কল করবেন না" তালিকা ও ব্লক নাম্বার ইম্পোর্ট ও কল শুরুর আগে স্বয়ংক্রিয়ভাবে বাদ দেওয়া হয়।'}
                </p>

                <div className="pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#355952] dark:text-[#B9CFC9] xona-digits">
                    কল-নিষেধ তালিকা: {toBanglaNumber(doNotCallPhones.size)}টি
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('customers')}
                    className="font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    তালিকা দেখুন
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* CONSENT GUARDRAIL BANNER (Mandatory before start) */}
          <section
            className={`rounded-2xl border px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              selectedCampaign.consentChecked
                ? 'border-[#2FBF71]/35 bg-[#2FBF71]/[0.08]'
                : 'border-[#E9A426]/45 bg-[#E9A426]/12'
            }`}
          >
            <label className="flex items-start gap-3 cursor-pointer flex-1">
              <input
                type="checkbox"
                disabled={savingConsent}
                checked={selectedCampaign.consentChecked}
                onChange={(e) =>
                  void handleToggleConsent(selectedCampaign, e.target.checked)
                }
                className="mt-0.5 h-4 w-4 rounded accent-[#0E6B5C] shrink-0"
              />
              <div className="space-y-0.5">
                <span className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  এরা অর্ডার/যোগাযোগ করেছেন বা সম্মতি দিয়েছেন
                </span>
                <p className="text-[11px] text-[#355952] dark:text-[#B9CFC9]">
                  {selectedCampaign.consentChecked
                    ? `নিশ্চিত করেছেন: ${selectedCampaign.consentByName || myName} · ${formatBanglaDateTime(selectedCampaign.consentAt)}`
                    : 'সম্মতি নিশ্চিত না করলে এই ক্যাম্পেইনে কল শুরু করা যাবে না।'}
                </p>
              </div>
            </label>

            {selectedCampaign.consentChecked && (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#187A45] dark:text-[#6EE7A8] shrink-0">
                <ShieldCheck className="h-4 w-4" strokeWidth={2.2} />
                <span>সম্মতি রেকর্ডকৃত</span>
              </span>
            )}
          </section>

          {!startCampaignEligibility.canStart && startCampaignEligibility.reason && (
            <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-medium text-[#8F5F09] dark:text-[#FFE09A]">
              <span>{startCampaignEligibility.reason}</span>
              {startCampaignEligibility.targetTab && startCampaignEligibility.actionLabel && (
                <button
                  type="button"
                  onClick={() => onNavigateTab(startCampaignEligibility.targetTab!)}
                  className="font-bold underline cursor-pointer"
                >
                  {startCampaignEligibility.actionLabel}
                </button>
              )}
            </div>
          )}

          {/* QUEUE FILTER STRIP + SPLIT VIEW WITH OPTIONAL CALL DETAIL PANEL */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className={inspectedCall ? 'lg:col-span-7 space-y-4' : 'lg:col-span-12 space-y-4'}>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {QUEUE_FILTER_OPTIONS.map((opt) => {
                  const active = queueFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQueueFilter(opt.id)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                          : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {selectedQueue.length === 0 ? (
                <div className="xona-glass px-6 py-12 text-center space-y-3">
                  <Bot
                    className="mx-auto h-9 w-9 text-[#0E6B5C]/55 dark:text-[#E9A426]/70"
                    strokeWidth={1.7}
                  />
                  <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    কাস্টমার তালিকা এখনো খালি
                  </h2>
                  <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] max-w-md mx-auto">
                    লাইন পেস্ট করে, CSV ফাইল দিয়ে অথবা ম্যানুয়ালি এক এক করে কাস্টমার যোগ করুন।
                  </p>
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="mt-2 xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" strokeWidth={2} />
                    <span>কাস্টমার যোগ করুন</span>
                  </button>
                </div>
              ) : filteredQueue.length === 0 ? (
                <div className="xona-glass px-6 py-10 text-center text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  এই ফিল্টারে কোনো কাস্টমার নেই।
                </div>
              ) : (
                /* FLOWING QUEUE CARDS WITH STATUS LIGHTS (Not a plain data table) */
                <div className="space-y-2.5">
                  {filteredQueue.map((item) => {
                    const meta = getQueueStatusMeta(item.status);
                    const canOpenCall = Boolean(item.callId);
                    const isOptedOut =
                      doNotCallPhones.has(item.phone) ||
                      isPhoneBlocked(item.phone, effectiveAbuse.blockedPhones);
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          if (canOpenCall) void handleInspectCallRecord(item);
                        }}
                        className={`xona-glass p-4 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          canOpenCall
                            ? 'cursor-pointer hover:border-[#E9A426]/55'
                            : ''
                        } ${
                          inspectedCall?.id === item.callId && item.callId
                            ? 'border-[#E9A426] ring-1 ring-[#E9A426]/40'
                            : ''
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span
                              aria-hidden="true"
                              className={`h-2.5 w-2.5 rounded-full shrink-0 ${meta.dotClass}`}
                            />
                            <span className="font-bold text-sm text-[#06231E] dark:text-[#FAF6F0] truncate">
                              {item.name}
                            </span>
                            <span className="font-mono text-xs text-[#355952] dark:text-[#B9CFC9] xona-digits">
                              {item.phone}
                            </span>
                            {item.orderId && (
                              <span className="font-mono text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                                #{item.orderId}
                              </span>
                            )}
                            {item.amount > 0 && (
                              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                ৳{toBanglaNumber(item.amount)}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-[11px] pl-5">
                            <span className={`rounded-full px-2.5 py-0.5 font-semibold ${meta.badgeClass}`}>
                              {meta.label}
                            </span>
                            {isOptedOut && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#E4572E]/15 text-[#B53714] dark:text-[#FF9E82] px-2.5 py-0.5 font-bold">
                                <Ban className="h-3 w-3" strokeWidth={2.2} />
                                <span>অপ্ট-আউট (বাদ পড়বে)</span>
                              </span>
                            )}
                            <span className="text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                              চেষ্টা: {toBanglaNumber(item.attempts)}
                            </span>
                            {item.outcomeNote && (
                              <span className="text-[#274640] dark:text-[#D7E6E2]">
                                · {item.outcomeNote}
                              </span>
                            )}
                            {item.webhookStatus && (
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  item.webhookStatus === 'success'
                                    ? 'text-[#187A45] dark:text-[#6EE7A8]'
                                    : 'text-[#B53714] dark:text-[#FF9E82]'
                                }`}
                              >
                                <Globe className="h-3 w-3" strokeWidth={1.9} />
                                {item.webhookStatus === 'success'
                                  ? 'ওয়েবহুক সফল'
                                  : `ওয়েবহুক ব্যর্থ${item.webhookCode ? ` (${toBanglaNumber(item.webhookCode)})` : ''}`}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pl-5 sm:pl-0">
                          {canOpenCall && (
                            <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                              {loadingInspectedCall ? 'লোড...' : 'কল দেখুন'}
                            </span>
                          )}
                          {item.status !== 'calling' && (
                            <button
                              type="button"
                              aria-label="তালিকা থেকে সরান"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteQueueItem(item);
                              }}
                              className="p-2 rounded-full text-[#4C7169] hover:text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Call Detail Side Drawer / Sheet when inspecting a called row */}
            <AnimatePresence>
              {inspectedCall && (
                <div className="lg:col-span-5">
                  <CallDetailPanel
                    call={inspectedCall}
                    businessName={tenant?.businessName}
                    onClose={() => setInspectedCall(null)}
                  />
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {/* CREATE / EDIT CAMPAIGN SHEET */}
      <AnimatePresence>
        {formOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !savingCampaign && setFormOpen(false)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
          >
            <motion.div
              initial={{ y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-[24px] sm:rounded-[24px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-6 space-y-5 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {editingCampaign ? 'ক্যাম্পেইন সেটিংস' : 'নতুন ক্যাম্পেইন তৈরি করুন'}
                </h2>
                <button
                  type="button"
                  onClick={() => !savingCampaign && setFormOpen(false)}
                  aria-label="বন্ধ করুন"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <form onSubmit={(e) => void handleSaveCampaign(e)} className="space-y-4">
                <div>
                  <label htmlFor="cmp-name" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    ক্যাম্পেইনের নাম *
                  </label>
                  <input
                    id="cmp-name"
                    type="text"
                    maxLength={120}
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="যেমন: আজকের COD অর্ডার কনফার্মেশন"
                    className="xona-input text-sm"
                  />
                </div>

                <div>
                  <span className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
                    ক্যাম্পেইনের ধরন
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {CAMPAIGN_TYPE_OPTIONS.map((opt) => {
                      const active = campType === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setCampType(opt.id);
                            if (!instructionTouched) {
                              setCampInstruction(getDefaultCampaignInstruction(opt.id));
                            }
                          }}
                          className={`rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                            active
                              ? 'border-[#E9A426] bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                              : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                          }`}
                        >
                          <p className="text-xs font-bold">{opt.label}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="cmp-inst" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    AI কল নির্দেশনা (বাংলায় সম্পাদনাযোগ্য) *
                  </label>
                  <textarea
                    id="cmp-inst"
                    rows={3}
                    maxLength={3000}
                    value={campInstruction}
                    onChange={(e) => {
                      setCampInstruction(e.target.value);
                      setInstructionTouched(true);
                    }}
                    className="xona-input text-xs sm:text-sm leading-relaxed"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cmp-win-start" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                      কল শুরু (সময়)
                    </label>
                    <input
                      id="cmp-win-start"
                      type="time"
                      value={windowStart}
                      onChange={(e) => setWindowStart(e.target.value)}
                      className="xona-input font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cmp-win-end" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                      কল শেষ (সময়)
                    </label>
                    <input
                      id="cmp-win-end"
                      type="time"
                      value={windowEnd}
                      onChange={(e) => setWindowEnd(e.target.value)}
                      className="xona-input font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="cmp-max-att" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                      সর্বোচ্চ চেষ্টা
                    </label>
                    <input
                      id="cmp-max-att"
                      type="number"
                      min={1}
                      max={10}
                      value={maxAttempts}
                      onChange={(e) => setMaxAttempts(Number(e.target.value))}
                      className="xona-input font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cmp-retry-gap" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                      রিট্রাই গ্যাপ (ঘণ্টা)
                    </label>
                    <input
                      id="cmp-retry-gap"
                      type="number"
                      min={0}
                      max={72}
                      value={retryGapHours}
                      onChange={(e) => setRetryGapHours(Number(e.target.value))}
                      className="xona-input font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="cmp-daily" className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                      দৈনিক কল সীমা
                    </label>
                    <input
                      id="cmp-daily"
                      type="number"
                      min={1}
                      max={5000}
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(Number(e.target.value))}
                      className="xona-input font-mono text-sm"
                    />
                  </div>
                </div>

                {formError && (
                  <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    disabled={savingCampaign}
                    onClick={() => setFormOpen(false)}
                    className="xona-btn-secondary px-4 py-2.5 text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={savingCampaign}
                    className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer disabled:opacity-50"
                  >
                    {savingCampaign ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>সেভ হচ্ছে...</span>
                      </>
                    ) : (
                      <span>{editingCampaign ? 'পরিবর্তন সেভ করুন' : 'ক্যাম্পেইন তৈরি করুন'}</span>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3-WAY CUSTOMER IMPORT MODAL */}
      {selectedCampaign && (
        <CustomerImportModal
          open={importOpen}
          campaignName={selectedCampaign.name}
          existingPhones={existingCampaignPhones}
          otherActiveCampaignPhones={otherActiveCampaignPhones}
          doNotCallPhones={doNotCallPhones}
          saving={importingRows}
          onClose={() => setImportOpen(false)}
          onImportRows={handleImportCustomers}
        />
      )}

      {/* TOAST */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-xl"
          >
            <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={2.2} />
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
