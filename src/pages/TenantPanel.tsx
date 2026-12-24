import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  BookUser,
  Bot,
  Check,
  ChevronDown,
  History,
  Inbox,
  LayoutDashboard,
  LogOut,
  Megaphone,
  MoreHorizontal,
  Phone,
  Plug,
  Radio,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { BrandWordmark } from '../components/BrandWordmark';
import { DevelopedByFooter } from '../components/DevelopedByFooter';
import { AiAgentsTab } from '../components/agents/AiAgentsTab';
import { OwnerAlertsCenter } from '../components/alerts/OwnerAlertsCenter';
import { AutomationsTab } from '../components/automations/AutomationsTab';
import { TenantBillingTab } from '../components/billing/TenantBillingTab';
import { TenantLiveCallTab } from '../components/call/TenantLiveCallTab';
import { CampaignControlRoomTab } from '../components/campaigns/CampaignControlRoomTab';
import { CustomersTabView } from '../components/customers/CustomersTabView';
import { CallHistoryTabView } from '../components/history/CallHistoryTabView';
import { UnifiedInboxTab } from '../components/inbox/UnifiedInboxTab';
import { TenantIntegrationsTab } from '../components/integrations/TenantIntegrationsTab';
import { KnowledgeTabView } from '../components/knowledge/KnowledgeTabView';
import { OrdersPipelineTab } from '../components/orders/OrdersPipelineTab';
import { ReportsAnalyticsTab } from '../components/reports/ReportsAnalyticsTab';
import { IncomingCallOverlay } from '../components/staff/IncomingCallOverlay';
import { StaffBoardTabView } from '../components/staff/StaffBoardTabView';
import { MerchantSupportAssistant } from '../components/support/MerchantSupportAssistant';
import { TenantDashboardBento } from '../components/TenantDashboardBento';
import { TenantSettingsView } from '../components/TenantSettingsView';
import { WidgetSetupStudio } from '../components/widget/WidgetSetupStudio';
import { ThemeToggle } from '../components/ThemeToggle';
import { ActionMenuPopover } from '../components/ui/ActionMenuPopover';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { DEMO_TENANT_ID } from '../lib/adminOpsUtils';
import { SUPPORT_TENANT_ID } from '../lib/supportKnowledge';
import { lookupCustomerRecognition, syncCustomerFromCall } from '../lib/customerCrmUtils';
import { db } from '../lib/firebase';
import { evaluateSimGatewayStatus } from '../lib/simGatewayUtils';
import { isSipSoftphoneReady } from '../lib/sipUtils';
import {
  answerIncomingCallTx,
  declineIncomingCallTx,
  endAnsweredCallTx,
  getEffectivePresence,
  getTimestampMs,
  INCOMING_RING_TIMEOUT_MS,
  PRESENCE_HEARTBEAT_INTERVAL_MS,
  releaseAnsweredCallLockTx,
  shouldShowIncomingPopup,
  timeoutIncomingCallTx,
} from '../lib/staffUtils';
import {
  getPlanLabel,
  toBanglaNumber,
  type CustomerRecognitionInfo,
  type IncomingCallRecord,
  type SimGatewayLinkRecord,
  type SimGatewayPointerRecord,
  type SipSettingsRecord,
  type StaffAvailability,
  type StaffMemberRecord,
  type TenantTabId,
} from '../types/xona';

type TenantNavGroup = 'main' | 'business' | 'ai_setup' | 'account_team';

const NAV_GROUP_ORDER: TenantNavGroup[] = ['main', 'business', 'ai_setup', 'account_team'];

const NAV_GROUP_LABELS: Record<TenantNavGroup, string> = {
  main: 'প্রধান',
  business: 'ব্যবসা',
  ai_setup: 'AI সেটআপ',
  account_team: 'হিসাব ও দল',
};

const TENANT_TABS: {
  id: TenantTabId;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
  group: TenantNavGroup;
  ownerOnly?: boolean;
}[] = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', mobileLabel: 'ড্যাশবোর্ড', icon: LayoutDashboard, group: 'main' },
  { id: 'live-calls', label: 'লাইভ কল', mobileLabel: 'লাইভ কল', icon: Radio, group: 'main' },
  { id: 'inbox', label: 'ইনবক্স', mobileLabel: 'ইনবক্স', icon: Inbox, group: 'main' },
  { id: 'orders', label: 'অর্ডার', mobileLabel: 'অর্ডার', icon: ShoppingBag, group: 'business' },
  { id: 'customers', label: 'কাস্টমার', mobileLabel: 'কাস্টমার', icon: BookUser, group: 'business' },
  { id: 'campaigns', label: 'ক্যাম্পেইন', mobileLabel: 'ক্যাম্পেইন', icon: Megaphone, group: 'business', ownerOnly: true },
  { id: 'knowledge', label: 'জ্ঞানভাণ্ডার', mobileLabel: 'জ্ঞানভাণ্ডার', icon: BookOpen, group: 'ai_setup', ownerOnly: true },
  { id: 'agents', label: 'AI এজেন্ট', mobileLabel: 'AI এজেন্ট', icon: Bot, group: 'ai_setup', ownerOnly: true },
  { id: 'numbers', label: 'চ্যানেল', mobileLabel: 'চ্যানেল', icon: Phone, group: 'ai_setup', ownerOnly: true },
  { id: 'integrations', label: 'ইন্টিগ্রেশন', mobileLabel: 'ইন্টিগ্রেশন', icon: Plug, group: 'ai_setup', ownerOnly: true },
  { id: 'automations', label: 'অটোমেশন', mobileLabel: 'অটোমেশন', icon: Zap, group: 'ai_setup', ownerOnly: true },
  { id: 'billing', label: 'বিলিং', mobileLabel: 'বিলিং', icon: Wallet, group: 'account_team', ownerOnly: true },
  { id: 'reports', label: 'রিপোর্ট', mobileLabel: 'রিপোর্ট', icon: BarChart3, group: 'account_team', ownerOnly: true },
  { id: 'call-history', label: 'কল হিস্ট্রি', mobileLabel: 'হিস্ট্রি', icon: History, group: 'account_team' },
  { id: 'staff', label: 'স্টাফ', mobileLabel: 'স্টাফ', icon: Users, group: 'account_team' },
  { id: 'settings', label: 'সেটিংস', mobileLabel: 'সেটিংস', icon: Settings, group: 'account_team', ownerOnly: true },
];

const OWNER_PRIMARY_MOBILE_IDS: TenantTabId[] = [
  'dashboard',
  'live-calls',
  'inbox',
  'orders',
];

const STAFF_ALLOWED_TABS: TenantTabId[] = [
  'dashboard',
  'live-calls',
  'inbox',
  'call-history',
  'customers',
  'orders',
  'staff',
];

const AVAILABILITY_OPTIONS: {
  value: StaffAvailability;
  label: string;
  dotClass: string;
}[] = [
  { value: 'available', label: 'উপলব্ধ', dotClass: 'bg-[#2FBF71]' },
  { value: 'busy', label: 'ব্যস্ত', dotClass: 'bg-[#E4572E]' },
  { value: 'away', label: 'দূরে', dotClass: 'bg-[#F59E0B]' },
];

export function TenantPanel() {
  const { tab: paramTab, subtab: paramSubtab } = useParams<{ tab?: string; subtab?: string }>();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const pathSegments = useMemo(
    () =>
      location.pathname
        .replace(/^\/app\/?/, '')
        .split('/')
        .filter(Boolean)
        .map((seg) => {
          try {
            return decodeURIComponent(seg);
          } catch {
            return seg;
          }
        }),
    [location.pathname],
  );
  const tab = pathSegments[0] || paramTab;
  const subtab = pathSegments[1] || paramSubtab;

  const { user, tenant, userLink, staffProfile, isStaff, wrongPortalNotice, clearWrongPortalNotice, logOut } =
    useAuth();
  const { activePlans, plansLoaded, trialMinutes, launchSettings } = useSiteSettings();
  const loadingSiteSettings = !plansLoaded;

  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const [collapsedMobileGroups, setCollapsedMobileGroups] = useState<
    Record<TenantNavGroup, boolean>
  >({
    main: false,
    business: false,
    ai_setup: false,
    account_team: false,
  });
  const [availMenuOpen, setAvailMenuOpen] = useState(false);
  const [updatingAvail, setUpdatingAvail] = useState(false);

  // Live Staff + Incoming Call Queue
  const [staffList, setStaffList] = useState<StaffMemberRecord[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(true);
  const [incomingCalls, setIncomingCalls] = useState<IncomingCallRecord[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // 096 SIP Settings (private per-tenant credential doc) + SIM Gateway + Dialer prefill trigger
  const [sipSettings, setSipSettings] = useState<SipSettingsRecord | null>(null);
  const [loadingSip, setLoadingSip] = useState(true);
  const [simGatewayPointer, setSimGatewayPointer] = useState<SimGatewayPointerRecord | null>(null);
  const [simGatewayLink, setSimGatewayLink] = useState<SimGatewayLinkRecord | null>(null);
  const [loadingSimGateway, setLoadingSimGateway] = useState(true);
  const [prefillDial, setPrefillDial] = useState<{
    phone: string;
    name?: string | null;
    orderId?: string | null;
    mode?: 'staff' | 'sim' | 'ai';
    nonce: number;
  } | null>(null);

  // Call lock action states
  const [answeringCall, setAnsweringCall] = useState(false);
  const [decliningCall, setDecliningCall] = useState(false);
  const [endingCall, setEndingCall] = useState(false);
  const [pendingCallbackCount, setPendingCallbackCount] = useState(0);
  const [pendingOrderCount, setPendingOrderCount] = useState(0);
  const hasActivePlans = isStaff || loadingSiteSettings ? null : activePlans.length > 0;
  const [overlayRecognition, setOverlayRecognition] = useState<CustomerRecognitionInfo | null>(null);
  const [panelToast, setPanelToast] = useState<string | null>(null);

  const lastPopupCallIdRef = useRef<string | null>(null);
  const timeoutHandledIdsRef = useRef<Set<string>>(new Set());
  const prevMyActiveCallRef = useRef<IncomingCallRecord | null>(null);
  const endingLocallyRef = useRef(false);
  const micReleasingRef = useRef(false);
  const simLinkInitializedRef = useRef(false);
  const seenSimIncomingIdRef = useRef<string | null>(null);
  const seenSimMissedIdRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setPanelToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setPanelToast((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3800);
  };

  useEffect(() => {
    if (!wrongPortalNotice) return;
    showToast(wrongPortalNotice);
    clearWrongPortalNotice();
  }, [wrongPortalNotice, clearWrongPortalNotice]);

  const tenantId = tenant?.tenantId ?? '';
  const isDemoTenantAccount = useMemo(() => {
    if (!tenantId) return false;
    const configuredDemoId = launchSettings.demoTenantId?.trim();
    return (
      tenantId === DEMO_TENANT_ID ||
      tenantId === 'demo_xona_public' ||
      Boolean(configuredDemoId && tenantId === configuredDemoId)
    );
  }, [launchSettings.demoTenantId, tenantId]);

  // Clock tick every 5s to keep 60s presence & 45s ring expiration accurate
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to tenants/{tenantId}/staff
  useEffect(() => {
    if (!tenantId) {
      setStaffList([]);
      setLoadingStaff(false);
      return;
    }

    setLoadingStaff(true);
    const unsubscribe = onSnapshot(
      collection(db, 'tenants', tenantId, 'staff'),
      (snapshot) => {
        const list = snapshot.docs.map((d) => d.data() as StaffMemberRecord);
        setStaffList(list);
        setLoadingStaff(false);
      },
      (err) => {
        console.warn('Staff listener warning:', err);
        setLoadingStaff(false);
      },
    );

    return () => unsubscribe();
  }, [tenantId]);

  // Subscribe to tenants/{tenantId}/incomingCalls (dedicated ringing listener + recent 25 listener)
  useEffect(() => {
    if (!tenantId || isDemoTenantAccount) {
      setIncomingCalls([]);
      return;
    }

    const ringingMap = new Map<string, IncomingCallRecord>();
    const recentMap = new Map<string, IncomingCallRecord>();

    const syncMerged = () => {
      const merged = new Map<string, IncomingCallRecord>();
      for (const [id, rec] of recentMap) merged.set(id, rec);
      for (const [id, rec] of ringingMap) merged.set(id, rec);
      const list = Array.from(merged.values()).sort(
        (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt),
      );
      setIncomingCalls(list);
    };

    const ringingQuery = query(
      collection(db, 'tenants', tenantId, 'incomingCalls'),
      where('status', '==', 'ringing'),
    );
    const recentQuery = query(
      collection(db, 'tenants', tenantId, 'incomingCalls'),
      orderBy('createdAt', 'desc'),
      limit(25),
    );

    const unsubRinging = onSnapshot(
      ringingQuery,
      (snapshot) => {
        ringingMap.clear();
        for (const d of snapshot.docs) {
          ringingMap.set(d.id, {
            id: d.id,
            tenantId,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Ringing incomingCalls listener warning:', err);
      },
    );

    const unsubRecent = onSnapshot(
      recentQuery,
      (snapshot) => {
        recentMap.clear();
        for (const d of snapshot.docs) {
          recentMap.set(d.id, {
            id: d.id,
            tenantId,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Recent incomingCalls listener warning:', err);
      },
    );

    return () => {
      unsubRinging();
      unsubRecent();
    };
  }, [isDemoTenantAccount, tenantId]);

  // Subscribe to tenants/{tenantId}/private/sipSettings (owner & active staff only; never logged)
  useEffect(() => {
    if (!tenantId) {
      setSipSettings(null);
      setLoadingSip(false);
      return;
    }

    setLoadingSip(true);
    const unsubSip = onSnapshot(
      doc(db, 'tenants', tenantId, 'private', 'sipSettings'),
      (snap) => {
        if (snap.exists()) {
          setSipSettings(snap.data() as SipSettingsRecord);
        } else {
          setSipSettings(null);
        }
        setLoadingSip(false);
      },
      () => {
        setSipSettings(null);
        setLoadingSip(false);
      },
    );

    return () => unsubSip();
  }, [tenantId]);

  // Subscribe to tenants/{tenantId}/simGateway/current pointer
  useEffect(() => {
    if (!tenantId) {
      setSimGatewayPointer(null);
      setSimGatewayLink(null);
      setLoadingSimGateway(false);
      return;
    }

    setLoadingSimGateway(true);
    const unsubPointer = onSnapshot(
      doc(db, 'tenants', tenantId, 'simGateway', 'current'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as SimGatewayPointerRecord;
          setSimGatewayPointer(data);
        } else {
          setSimGatewayPointer(null);
          setSimGatewayLink(null);
          setLoadingSimGateway(false);
        }
      },
      () => {
        setSimGatewayPointer(null);
        setSimGatewayLink(null);
        setLoadingSimGateway(false);
      },
    );

    return () => unsubPointer();
  }, [tenantId]);

  // Subscribe to simGatewayLinks/{gatewayKey} live telemetry, commands, incoming & missed events
  useEffect(() => {
    const gatewayKey =
      simGatewayPointer?.status === 'active' ? simGatewayPointer.gatewayKey : null;
    if (!gatewayKey) {
      setSimGatewayLink(null);
      simLinkInitializedRef.current = false;
      seenSimIncomingIdRef.current = null;
      seenSimMissedIdRef.current = null;
      return;
    }

    simLinkInitializedRef.current = false;
    const unsubLink = onSnapshot(
      doc(db, 'simGatewayLinks', gatewayKey),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as SimGatewayLinkRecord;
          setSimGatewayLink(data);

          if (!simLinkInitializedRef.current) {
            simLinkInitializedRef.current = true;
            seenSimIncomingIdRef.current = data.liveIncomingCall?.eventId ?? null;
            seenSimMissedIdRef.current = data.lastMissedCall?.eventId ?? null;
          } else {
            const incoming = data.liveIncomingCall;
            if (
              incoming &&
              incoming.status === 'ringing' &&
              incoming.eventId &&
              incoming.eventId !== seenSimIncomingIdRef.current
            ) {
              seenSimIncomingIdRef.current = incoming.eventId;
              showToast(`SIM-এ কল আসছে: ${incoming.phone}`);
            }

            const missed = data.lastMissedCall;
            if (missed && missed.eventId && missed.eventId !== seenSimMissedIdRef.current) {
              seenSimMissedIdRef.current = missed.eventId;
              const occurredMs =
                typeof missed.occurredAt === 'string'
                  ? Date.parse(missed.occurredAt)
                  : getTimestampMs(missed.occurredAt);
              const timeStr =
                occurredMs > 0
                  ? new Date(occurredMs).toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })
                  : '';
              showToast(
                `SIM-এ মিসড কল: ${missed.phone}${timeStr ? ` (${timeStr})` : ''} — কলব্যাক টিকেট তৈরি হয়েছে`,
              );
            }
          }
        } else {
          setSimGatewayLink(null);
        }
        setLoadingSimGateway(false);
      },
      () => {
        setSimGatewayLink(null);
        setLoadingSimGateway(false);
      },
    );

    return () => unsubLink();
  }, [simGatewayPointer?.gatewayKey, simGatewayPointer?.status]);

  // Subscribe to pending callbackTickets count for Dashboard hero status line
  useEffect(() => {
    if (!tenantId) {
      setPendingCallbackCount(0);
      return;
    }

    const q = query(
      collection(db, 'tenants', tenantId, 'callbackTickets'),
      where('status', '==', 'pending'),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setPendingCallbackCount(snap.size),
      () => setPendingCallbackCount(0),
    );

    return () => unsub();
  }, [tenantId]);

  // Subscribe to new/pending orders count for sidebar badge
  useEffect(() => {
    if (!tenantId) {
      setPendingOrderCount(0);
      return;
    }

    const q = query(
      collection(db, 'tenants', tenantId, 'orders'),
      where('status', '==', 'new'),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setPendingOrderCount(snap.size),
      () => setPendingOrderCount(0),
    );

    return () => unsub();
  }, [tenantId]);

  // 20-second presence heartbeat while panel is open & active
  useEffect(() => {
    if (!tenantId || !user?.uid || !staffProfile || !staffProfile.active) return;

    const myStaffRef = doc(db, 'tenants', tenantId, 'staff', user.uid);
    const sendHeartbeat = () => {
      void updateDoc(myStaffRef, {
        lastSeenAt: serverTimestamp(),
      }).catch((err) => {
        console.warn('Presence heartbeat warning:', err);
      });
    };

    sendHeartbeat();
    const id = window.setInterval(sendHeartbeat, PRESENCE_HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [staffProfile?.active, tenantId, user?.uid]);

  // Active answered call currently held by me (never for landing demo tenant)
  const myActiveCall = useMemo(() => {
    if (!user?.uid || isDemoTenantAccount) return null;
    return (
      incomingCalls.find(
        (c) => c.status === 'answered' && c.answeredBy === user.uid,
      ) ?? null
    );
  }, [incomingCalls, isDemoTenantAccount, user?.uid]);

  // All ringing calls eligible for this merchant user (for Live tab badge + global popup)
  const eligibleRingingCalls = useMemo(() => {
    if (isDemoTenantAccount) return [];
    const ownerOpts = { isOwner: !isStaff, currentUid: user?.uid ?? null };
    return incomingCalls.filter((call) =>
      shouldShowIncomingPopup(call, staffProfile, false, nowTick, ownerOpts),
    );
  }, [incomingCalls, isDemoTenantAccount, isStaff, nowTick, staffProfile, user?.uid]);

  // Ringing call eligible to pop up for me right now (suppressed only while already holding a call)
  const activeRingingCall = useMemo(() => {
    if (myActiveCall !== null) return null;
    return eligibleRingingCalls[0] ?? null;
  }, [eligibleRingingCalls, myActiveCall]);

  const ringingBadgeCount = eligibleRingingCalls.length;

  // Lookup repeat-caller recognition for active incoming or answered call overlay
  const activeOverlayPhone = (myActiveCall || activeRingingCall)?.customerPhone || '';
  useEffect(() => {
    if (!tenantId || !activeOverlayPhone) {
      setOverlayRecognition(null);
      return;
    }
    let cancelled = false;
    void lookupCustomerRecognition(db, tenantId, activeOverlayPhone).then((info) => {
      if (!cancelled) setOverlayRecognition(info);
    });
    return () => {
      cancelled = true;
    };
  }, [activeOverlayPhone, tenantId]);

  // Handle customer ending call first: free staff busy status cleanly + toast
  useEffect(() => {
    const prev = prevMyActiveCallRef.current;
    prevMyActiveCallRef.current = myActiveCall;

    if (!prev || myActiveCall) return;
    if (endingLocallyRef.current || micReleasingRef.current) return;
    if (!tenantId || !user?.uid) return;

    const latestDoc = incomingCalls.find((c) => c.id === prev.id);
    if (latestDoc && (latestDoc.status === 'ended' || latestDoc.status === 'missed')) {
      showToast('কাস্টমার কলটি কেটেছেন');
      if (staffProfile?.active) {
        void updateDoc(doc(db, 'tenants', tenantId, 'staff', user.uid), {
          availability: 'available',
          lastSeenAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }
  }, [incomingCalls, myActiveCall, staffProfile?.active, tenantId, user?.uid]);

  // Notify loser immediately with "কলটি {name} ধরেছেন" when a ringing call is won by someone else
  useEffect(() => {
    if (activeRingingCall) {
      lastPopupCallIdRef.current = activeRingingCall.id;
      return;
    }

    const prevId = lastPopupCallIdRef.current;
    if (!prevId || !user?.uid) return;

    const prevCall = incomingCalls.find((c) => c.id === prevId);
    if (!prevCall) {
      lastPopupCallIdRef.current = null;
      return;
    }

    if (prevCall.status !== 'ringing') {
      lastPopupCallIdRef.current = null;
      if (prevCall.status === 'answered' && prevCall.answeredBy && prevCall.answeredBy !== user.uid) {
        const winnerName = prevCall.answeredByName?.trim() || 'অন্য স্টাফ';
        showToast(`কলটি ${winnerName} ধরেছেন`);
      }
    }
  }, [activeRingingCall, incomingCalls, user?.uid]);

  // 45-second timeout -> auto mark unanswered ringing call as missed
  useEffect(() => {
    if (!tenantId || isDemoTenantAccount) return;

    const timers: number[] = [];
    for (const call of incomingCalls) {
      if (call.status !== 'ringing') continue;
      if (timeoutHandledIdsRef.current.has(call.id)) continue;

      const createdMs = getTimestampMs(call.createdAt);
      if (createdMs <= 0) continue;

      const msLeft = Math.max(0, createdMs + INCOMING_RING_TIMEOUT_MS - Date.now());
      const timerId = window.setTimeout(() => {
        if (timeoutHandledIdsRef.current.has(call.id)) return;
        timeoutHandledIdsRef.current.add(call.id);
        void timeoutIncomingCallTx(db, tenantId, call.id).catch((err) => {
          console.warn('Could not mark timed-out call as missed:', err);
          timeoutHandledIdsRef.current.delete(call.id);
        });
      }, msLeft);
      timers.push(timerId);
    }

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [incomingCalls, isDemoTenantAccount, tenantId]);

  const handleSetAvailability = async (nextAvail: StaffAvailability) => {
    if (!tenantId || !user?.uid || !staffProfile || !staffProfile.active || updatingAvail) {
      return;
    }
    if (myActiveCall) {
      setAvailMenuOpen(false);
      return;
    }
    setAvailMenuOpen(false);
    setUpdatingAvail(true);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'staff', user.uid), {
        availability: nextAvail,
        lastSeenAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Could not update availability:', err);
      showToast('উপস্থিতি আপডেট করা যায়নি');
    } finally {
      setUpdatingAvail(false);
    }
  };

  const handleAnswerIncoming = async (call: IncomingCallRecord) => {
    if (!tenantId || !user?.uid || answeringCall || isDemoTenantAccount) return;
    setAnsweringCall(true);
    try {
      const myName =
        staffProfile?.name || userLink?.name || tenant?.ownerName || user.email || 'স্টাফ';
      const result = await answerIncomingCallTx(db, tenantId, call.id, user.uid, myName, {
        isOwner: !isStaff,
        skipStaffDocUpdate: !staffProfile,
      });
      if (!result.won) {
        if (result.status === 'answered') {
          showToast(`কলটি ${result.answeredByName || 'অন্য স্টাফ'} ধরেছেন`);
        } else if (result.status === 'missed') {
          showToast('কলটি মিস হয়েছে');
        }
      }
    } catch (err) {
      console.error('Answer call lock transaction error:', err);
      showToast('কলটি ধরা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setAnsweringCall(false);
    }
  };

  const handleDeclineIncoming = async (call: IncomingCallRecord) => {
    if (!tenantId || !user?.uid || decliningCall || isDemoTenantAccount) return;
    setDecliningCall(true);
    lastPopupCallIdRef.current = null;
    try {
      await declineIncomingCallTx(db, tenantId, call.id, user.uid, staffList, Date.now());
    } catch (err) {
      console.error('Decline call transaction error:', err);
      showToast('কল কাটতে সমস্যা হয়েছে');
    } finally {
      setDecliningCall(false);
    }
  };

  const handleEndAnsweredCall = async (call: IncomingCallRecord, durationSeconds: number) => {
    if (!tenantId || !user?.uid || endingCall) return;
    setEndingCall(true);
    endingLocallyRef.current = true;
    try {
      await endAnsweredCallTx(db, tenantId, call.id, user.uid, durationSeconds, {
        skipStaffDocUpdate: !staffProfile,
      });
      if (call.customerPhone) {
        void syncCustomerFromCall(db, tenantId, {
          callId: `inc_${call.id}`,
          customerPhone: call.customerPhone,
          customerName: call.customerName,
          status: 'ended',
          summary: call.summary,
          channel: call.source || 'staff',
          source: 'call',
        });
      }
      showToast('কল শেষ হয়েছে — আপনি এখন উপলব্ধ');
    } catch (err) {
      console.error('End call transaction error:', err);
      showToast('কল শেষ করতে সমস্যা হয়েছে');
    } finally {
      setEndingCall(false);
      window.setTimeout(() => {
        endingLocallyRef.current = false;
      }, 600);
    }
  };

  const handleMicDeniedReleaseLock = async (call: IncomingCallRecord) => {
    if (!tenantId || !user?.uid || micReleasingRef.current) return;
    micReleasingRef.current = true;
    try {
      const res = await releaseAnsweredCallLockTx(
        db,
        tenantId,
        call.id,
        user.uid,
        staffList,
        Date.now(),
        { skipStaffDocUpdate: !staffProfile },
      );
      showToast(
        res.markedMissed
          ? 'মাইক্রোফোনের অনুমতি না পাওয়ায় কলটি মিসড হয়েছে'
          : 'মাইক্রোফোন অনুমতি না পাওয়ায় কলটি রিং গ্রুপে ছেড়ে দেওয়া হয়েছে',
      );
    } catch (err) {
      console.warn('Could not release call lock after mic denied:', err);
      showToast('মাইক্রোফোনের অনুমতি মেলেনি');
    } finally {
      window.setTimeout(() => {
        micReleasingRef.current = false;
      }, 600);
    }
  };

  // Strict role filtering for tabs and URL routes (supports both /app/:tab and /app?tab=...)
  const visibleTabs = useMemo(() => {
    if (isStaff) {
      return TENANT_TABS.filter((t) => STAFF_ALLOWED_TABS.includes(t.id));
    }
    return TENANT_TABS;
  }, [isStaff]);

  const queryTab = searchParams.get('tab')?.trim() || undefined;
  const effectiveTabParam = tab ?? queryTab;
  const requestedTabValid = TENANT_TABS.some((t) => t.id === effectiveTabParam);
  const isStaffRestrictedRoute =
    isStaff &&
    Boolean(effectiveTabParam) &&
    !STAFF_ALLOWED_TABS.includes(effectiveTabParam as TenantTabId);

  // Canonicalize legacy/deep-link /app?tab=<validTab>&... URLs to /app/<validTab>?... without losing other params (e.g. ?plan=...)
  useEffect(() => {
    if (!tab && queryTab && requestedTabValid && !isStaffRestrictedRoute) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('tab');
      const qs = nextParams.toString();
      navigate(`/app/${queryTab}${qs ? `?${qs}` : ''}`, { replace: true });
      return;
    }
    // Redirect legacy /app/call-history/teach (or ?sub=teach) → /app/knowledge/unanswered for owners
    const querySub = searchParams.get('sub')?.trim();
    if (
      !isStaff &&
      effectiveTabParam === 'call-history' &&
      (subtab === 'teach' || querySub === 'teach')
    ) {
      navigate('/app/knowledge/unanswered', { replace: true });
    }
  }, [tab, queryTab, requestedTabValid, isStaffRestrictedRoute, searchParams, navigate, isStaff, effectiveTabParam, subtab]);

  if (isStaffRestrictedRoute) {
    return <Navigate to="/app" replace />;
  }

  const activeTab: TenantTabId =
    requestedTabValid && visibleTabs.some((t) => t.id === effectiveTabParam)
      ? (effectiveTabParam as TenantTabId)
      : 'dashboard';

  const billingPlanParam = searchParams.get('plan') || searchParams.get('planId') || null;
  const billingReturnOrderId =
    searchParams.get('orderId') || searchParams.get('order_id') || null;
  const billingReturnStatus =
    searchParams.get('payment') || searchParams.get('status') || null;

  const clearBillingQueryParams = useCallback(() => {
    if (!searchParams.toString()) return;
    navigate(subtab ? `/app/billing/${subtab}` : '/app/billing', { replace: true });
  }, [navigate, searchParams, subtab]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab, subtab]);

  const selectTab = (next: TenantTabId, nextSubtab?: string) => {
    if (isStaff && !STAFF_ALLOWED_TABS.includes(next)) {
      return;
    }
    setMoreDrawerOpen(false);
    if (next === 'dashboard') {
      navigate('/app');
      return;
    }
    navigate(nextSubtab ? `/app/${next}/${nextSubtab}` : `/app/${next}`);
  };

  const handleSignOut = async () => {
    setMoreDrawerOpen(false);
    await logOut();
    navigate('/login', { replace: true });
  };

  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const businessInitial = Array.from(businessName.trim())[0] || 'X';
  const minutesBalance = tenant?.minutesBalance ?? 0;
  const activeTabObj = visibleTabs.find((t) => t.id === activeTab) ?? visibleTabs[0];

  const primaryMobileTabs = visibleTabs.filter((t) => OWNER_PRIMARY_MOBILE_IDS.includes(t.id));
  const secondaryMobileTabs = visibleTabs.filter((t) => !OWNER_PRIMARY_MOBILE_IDS.includes(t.id));
  const isSecondaryActive = secondaryMobileTabs.some((t) => t.id === activeTab);

  // Mini circular gauge math for sidebar bottom (r = 16 -> circ ≈ 100.53)
  const miniRadius = 16;
  const miniCirc = 2 * Math.PI * miniRadius;
  const miniCap =
    tenant?.plan === 'business'
      ? Math.max(2000, minutesBalance)
      : tenant?.plan === 'growth'
        ? Math.max(500, minutesBalance)
        : tenant?.plan === 'starter'
          ? Math.max(100, minutesBalance)
          : Math.max(tenant?.trialMinutesCredited ?? trialMinutes ?? 5, minutesBalance, 5);
  const miniRatio = Math.min(Math.max(minutesBalance / miniCap, 0), 1);
  const miniOffset = miniCirc * (1 - miniRatio);

  // Live staff presence counts for dashboard hero (distinguish added team staff vs owner)
  const { onlineStaffCount, totalStaffCount, ownerOnline } = useMemo(() => {
    let onlineTeam = 0;
    let totalTeam = 0;
    let isOwnerOn = false;
    for (const s of staffList) {
      const on = getEffectivePresence(s, nowTick).isOnline;
      if (s.role === 'owner') {
        if (on) isOwnerOn = true;
      } else {
        totalTeam += 1;
        if (on) onlineTeam += 1;
      }
    }
    return {
      onlineStaffCount: onlineTeam,
      totalStaffCount: totalTeam,
      ownerOnline: isOwnerOn,
    };
  }, [nowTick, staffList]);

  const effectiveAvailability: StaffAvailability = myActiveCall
    ? 'busy'
    : staffProfile?.availability || 'available';
  const currentAvailMeta =
    AVAILABILITY_OPTIONS.find((opt) => opt.value === effectiveAvailability) ??
    AVAILABILITY_OPTIONS[0];

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex">
      {/* DESIGNED DESKTOP SIDEBAR (clears TEST banner height so wordmark is never clipped) */}
      <aside className="hidden lg:flex lg:w-[264px] lg:flex-col lg:fixed lg:top-[var(--xona-test-bar-h,0px)] lg:bottom-0 lg:left-0 border-r border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#F5EFE6]/92 dark:bg-[#0A2E27]/82 backdrop-blur-xl z-30">
        {/* Top Wordmark */}
        <div className="h-[72px] px-6 flex items-center border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 shrink-0">
          <Link
            to="/app"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md"
          >
            <BrandWordmark className="text-2xl" />
          </Link>
        </div>

        {/* Business / Staff Identity with Avatar Initial in Marigold Ring */}
        <div className="px-4 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-3 rounded-2xl bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/65 border border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 px-3.5 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] shadow-[0_0_16px_-4px_rgba(233,164,38,0.55)]">
              {businessInitial}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {businessName}
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {isStaff
                  ? `স্টাফ · Ext ${toBanglaNumber(staffProfile?.extension ?? '—')}`
                  : tenant
                    ? `${getPlanLabel(tenant.plan)}${tenant.plan === 'trial' ? '' : tenant.trialGranted ? ' · ট্রায়াল' : ' প্ল্যান'}`
                    : 'টেন্যান্ট প্যানেল'}
              </p>
            </div>
          </div>
        </div>

        {/* Grouped Nav Items: 4 Canonical Groups + distinct hover vs active state */}
        <nav
          className="flex-1 overflow-y-auto xona-scroll-clean px-3 py-2.5 space-y-3"
          aria-label="টেন্যান্ট নেভিগেশন"
        >
          {NAV_GROUP_ORDER.map((groupId) => {
            const groupItems = visibleTabs.filter((item) => item.group === groupId);
            if (groupItems.length === 0) return null;
            return (
              <div key={groupId} className="space-y-0.5">
                <p className="px-4 pt-1 pb-1 text-[10px] font-bold tracking-wider uppercase text-[#4C7169]/80 dark:text-[#9CB7B0]/75">
                  {NAV_GROUP_LABELS[groupId]}
                </p>
                {groupItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === activeTab;
                  const badgeCount =
                    item.id === 'live-calls'
                      ? ringingBadgeCount
                      : item.id === 'inbox'
                        ? pendingCallbackCount
                        : item.id === 'orders'
                          ? pendingOrderCount
                          : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`relative w-full flex items-center gap-3 rounded-2xl px-4 py-2 text-sm transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426]/18 dark:text-[#FAF6F0] font-semibold shadow-sm'
                          : 'text-[#2C4E47] hover:bg-[#0E6B5C]/[0.09] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/[0.06] dark:hover:text-[#FAF6F0] font-medium'
                      }`}
                    >
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1.5 bottom-1.5 w-[3.5px] rounded-r-full bg-[#E9A426] shadow-[0_0_12px_rgba(233,164,38,0.85)]"
                        />
                      )}
                      <Icon
                        className={`h-[18px] w-[18px] shrink-0 ${
                          isActive ? 'text-[#E9A426]' : ''
                        }`}
                        strokeWidth={1.8}
                      />
                      <span className="truncate">{item.label}</span>
                      {item.id === 'live-calls' && ringingBadgeCount > 0 ? (
                        <span
                          aria-label={`${toBanglaNumber(ringingBadgeCount)}টি কল রিং হচ্ছে`}
                          className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#E4572E] px-2 py-0.5 text-[11px] font-bold text-white tabular-nums shadow-[0_0_12px_rgba(228,87,46,0.65)] animate-pulse"
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          {toBanglaNumber(ringingBadgeCount)}
                        </span>
                      ) : badgeCount > 0 ? (
                        <span
                          className={`ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums xona-digits ${
                            isActive
                              ? 'bg-[#E9A426] text-[#06231E]'
                              : 'bg-[#E9A426]/20 text-[#9A650B] dark:text-[#F6CB73]'
                          }`}
                        >
                          {badgeCount > 99 ? '৯৯+' : toBanglaNumber(badgeCount)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Pinned Bottom Area: Owner Minute Balance Mini-Gauge + Sign Out */}
        <div className="p-3.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-2.5 shrink-0">

          {!isStaff && (
            <button
              type="button"
              onClick={() => selectTab('billing')}
              className="w-full flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/75 px-3.5 py-2.5 text-left transition-colors hover:border-[#E9A426]/55 cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative h-10 w-10 flex items-center justify-center shrink-0">
                  <svg viewBox="0 0 40 40" className="h-10 w-10 -rotate-90" aria-hidden="true">
                    <circle
                      cx="20"
                      cy="20"
                      r={miniRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                      className="text-[#0E6B5C]/15 dark:text-[#FAF6F0]/14"
                    />
                    {minutesBalance > 0 && (
                      <circle
                        cx="20"
                        cy="20"
                        r={miniRadius}
                        fill="none"
                        stroke="#E9A426"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={miniCirc}
                        strokeDashoffset={miniOffset}
                      />
                    )}
                  </svg>
                  <Wallet
                    className="absolute h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]"
                    strokeWidth={1.9}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums leading-tight whitespace-nowrap">
                    {toBanglaNumber(minutesBalance)} মিনিট
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate flex items-center gap-1.5 mt-0.5">
                    <span>ব্যালান্স বাকি</span>
                    {(tenant?.plan === 'trial' || tenant?.trialGranted) && (
                      <span className="rounded bg-[#E9A426]/20 px-1.5 py-0.2 text-[10px] font-bold text-[#8F5F09] dark:text-[#F6CB73] shrink-0">
                        ট্রায়াল
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <ArrowUpRight
                className="h-3.5 w-3.5 text-[#4C7169] dark:text-[#B9CFC9] shrink-0"
                strokeWidth={2}
              />
            </button>
          )}

          {/* Sign-out at the very bottom */}
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-3.5 py-2.5 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] transition-colors hover:border-[#E4572E]/55 hover:bg-[#E4572E]/10 hover:text-[#E4572E] cursor-pointer"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.8} />
            <span>লগআউট</span>
          </button>
        </div>
      </aside>

      {/* MAIN COLUMN */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[264px]">
        {/* Top Bar */}
        <header className="sticky top-[var(--xona-test-bar-h,0px)] z-20 h-16 sm:h-[72px] border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/88 dark:bg-[#06231E]/86 backdrop-blur-xl px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden shrink-0">
              <BrandWordmark className="text-xl" />
            </div>
            <span
              aria-hidden="true"
              className="lg:hidden h-4 w-[1px] bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="lg:hidden text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                {activeTabObj.label}
              </p>
              <p className="lg:hidden text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {businessName}
              </p>
              <p className="hidden lg:flex items-center gap-1.5 text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] truncate">
                <span>{NAV_GROUP_LABELS[activeTabObj.group]}</span>
                <span aria-hidden="true" className="opacity-50">/</span>
                <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {activeTabObj.label}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Live Staff Availability Header Toggle */}
            {staffProfile && staffProfile.active && (
              <ActionMenuPopover
                open={availMenuOpen && !myActiveCall}
                onOpenChange={(next) => {
                  if (!myActiveCall) setAvailMenuOpen(next);
                }}
                disabled={Boolean(myActiveCall) || updatingAvail}
                triggerAriaLabel="উপস্থিতি পরিবর্তন করুন"
                sheetTitle="উপস্থিতি নির্বাচন করুন"
                widthPx={176}
                menuClassName="border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14"
                triggerClassName="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/85 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer disabled:opacity-80"
                trigger={
                  <>
                    <span className={`h-2 w-2 rounded-full ${currentAvailMeta.dotClass}`} />
                    <span>{currentAvailMeta.label}</span>
                    {!myActiveCall && (
                      <ChevronDown className="h-3.5 w-3.5 opacity-65" strokeWidth={2} />
                    )}
                  </>
                }
              >
                {AVAILABILITY_OPTIONS.map((opt) => {
                  const selected = effectiveAvailability === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitem"
                      onClick={() => void handleSetAvailability(opt.value)}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 sm:py-2 text-xs sm:text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                          : 'text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/[0.06] dark:hover:bg-[#FAF6F0]/[0.06]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${opt.dotClass}`} />
                        <span>{opt.label}</span>
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2.4} />
                      )}
                    </button>
                  );
                })}
              </ActionMenuPopover>
            )}

            {!isStaff && tenant && (
              <OwnerAlertsCenter
                tenant={tenant}
                staffList={staffList}
                incomingCalls={incomingCalls}
                onNavigateTab={selectTab}
              />
            )}

            <ThemeToggle />
          </div>
        </header>

        {/* Main Viewport — extra bottom clearance so floating support pill never covers content */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-36 lg:pb-24 max-w-[1440px] w-full mx-auto">
          {tenant?.status === 'suspended' && (
            <div
              role="alert"
              className="mb-5 rounded-2xl border border-[#E4572E]/55 bg-[#E4572E]/14 px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]"
            >
              <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
              <div>
                <p className="font-bold">অ্যাকাউন্ট সাময়িকভাবে স্থগিত করা হয়েছে</p>
                <p className="opacity-95 mt-0.5">
                  {tenant.statusReason?.trim()
                    ? `কারণ: ${tenant.statusReason.trim()}`
                    : 'বিস্তারিত জানতে প্ল্যাটফর্ম সাপোর্ট বা সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।'}
                </p>
              </div>
            </div>
          )}

          {!isStaff && tenant && activeTab !== 'billing' && minutesBalance <= 0 && (
            <div className="mb-5 rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/12 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
                <div>
                  <p className="font-bold">মিনিট শেষ — AI কল বন্ধ আছে</p>
                  <p className="opacity-90">
                    {hasActivePlans === false
                      ? 'এই মুহূর্তে কোনো মিনিট প্যাকেজ সক্রিয় নেই — বিলিং ট্যাবে বিস্তারিত অবস্থা দেখুন।'
                      : 'পুনরায় AI কল চালু করতে দ্রুত মিনিট রিচার্জ করুন।'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => selectTab('billing')}
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#E4572E] text-white px-4 py-2 text-xs font-bold hover:brightness-110 cursor-pointer shrink-0"
              >
                <Wallet className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{hasActivePlans === false ? 'বিলিং দেখুন' : 'রিচার্জ করুন'}</span>
              </button>
            </div>
          )}

          <div key={activeTab}>
              {activeTab === 'dashboard' && (
                <TenantDashboardBento
                  tenant={tenant}
                  onNavigateTab={selectTab}
                  isStaff={isStaff}
                  onlineStaffCount={onlineStaffCount}
                  totalStaffCount={totalStaffCount}
                  ownerOnline={ownerOnline}
                  pendingCallbackCount={pendingCallbackCount}
                  sipSettings={sipSettings}
                  simGatewayLink={simGatewayLink}
                  incomingCalls={incomingCalls}
                />
              )}
              {activeTab === 'live-calls' && (
                <TenantLiveCallTab
                  tenant={tenant}
                  sipSettings={sipSettings}
                  simGatewayLink={simGatewayLink}
                  incomingCalls={incomingCalls}
                  staffList={staffList}
                  prefillDial={prefillDial}
                  onClearPrefillDial={() => setPrefillDial(null)}
                  onNavigateTab={selectTab}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) => selectTab('live-calls', nextSub)}
                  isStaff={isStaff}
                />
              )}
              {activeTab === 'inbox' && (
                <UnifiedInboxTab
                  tenant={tenant}
                  currentUid={user?.uid ?? ''}
                  staffList={staffList}
                  onDialInApp={(phone) => {
                    setPrefillDial({ phone, nonce: Date.now() });
                    selectTab('live-calls', 'dialer');
                  }}
                  onSavedToast={showToast}
                />
              )}
              {activeTab === 'call-history' && (
                <CallHistoryTabView
                  tenant={tenant}
                  onNavigateTab={selectTab}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) => selectTab('call-history', nextSub)}
                  isStaff={isStaff}
                  canDialInApp={
                    isSipSoftphoneReady(sipSettings).ready ||
                    evaluateSimGatewayStatus(simGatewayLink, nowTick).canDial
                  }
                  onDialInApp={(phone, name, orderId) => {
                    setPrefillDial({
                      phone,
                      name: name ?? null,
                      orderId: orderId ?? null,
                      mode: 'staff',
                      nonce: Date.now(),
                    });
                    selectTab('live-calls', 'dialer');
                  }}
                />
              )}
              {activeTab === 'customers' && tenant && (
                <CustomersTabView
                  tenantId={tenantId}
                  tenant={tenant}
                  actorUid={user?.uid || ''}
                  actorName={
                    staffProfile?.name || userLink?.name || tenant.ownerName || user?.email || 'ইউজার'
                  }
                  actorRole={isStaff ? 'staff' : 'owner'}
                  canExportCrm={!isStaff || Boolean(staffProfile?.permissions?.canExportCrm)}
                  onDialCustomer={(phone, name, mode) => {
                    setPrefillDial({ phone, name, mode, nonce: Date.now() });
                    selectTab('live-calls', 'dialer');
                  }}
                />
              )}
              {activeTab === 'orders' && (
                <OrdersPipelineTab
                  tenant={tenant}
                  currentUid={user?.uid ?? ''}
                  onDialInApp={(phone, name, orderId) => {
                    setPrefillDial({
                      phone,
                      name: name ?? null,
                      orderId: orderId ?? null,
                      mode: 'staff',
                      nonce: Date.now(),
                    });
                    selectTab('live-calls', 'dialer');
                  }}
                  onSavedToast={showToast}
                />
              )}
              {!isStaff && activeTab === 'campaigns' && (
                <CampaignControlRoomTab
                  tenant={tenant}
                  sipSettings={sipSettings}
                  urlCampaignId={subtab}
                  onSelectCampaignId={(nextId) => selectTab('campaigns', nextId ?? undefined)}
                  onNavigateTab={selectTab}
                />
              )}
              {!isStaff && activeTab === 'knowledge' && (
                <KnowledgeTabView
                  tenant={tenant}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) =>
                    selectTab('knowledge', nextSub === 'library' ? undefined : nextSub)
                  }
                />
              )}
              {!isStaff && activeTab === 'agents' && (
                <AiAgentsTab
                  tenant={tenant}
                  onSavedToast={showToast}
                  onNavigateTab={selectTab}
                />
              )}
              {!isStaff && activeTab === 'integrations' && (
                <TenantIntegrationsTab
                  tenant={tenant}
                  currentUid={user?.uid ?? ''}
                  initialSubTab={subtab}
                  onSubTabChange={(nextSub) =>
                    selectTab('integrations', nextSub === 'connectors' ? undefined : nextSub)
                  }
                  onSavedToast={showToast}
                />
              )}
              {!isStaff && activeTab === 'automations' && (
                <AutomationsTab tenant={tenant} onSavedToast={showToast} />
              )}
              {activeTab === 'staff' && (
                <StaffBoardTabView
                  tenant={tenant}
                  staffList={staffList}
                  loadingStaff={loadingStaff}
                  isStaff={isStaff}
                />
              )}
              {!isStaff && activeTab === 'numbers' && (
                <WidgetSetupStudio
                  tenant={tenant}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) => selectTab('numbers', nextSub)}
                  sipSettings={sipSettings}
                  loadingSip={loadingSip}
                  simGatewayPointer={simGatewayPointer}
                  simGatewayLink={simGatewayLink}
                  loadingSimGateway={loadingSimGateway}
                />
              )}
              {!isStaff && activeTab === 'billing' && (
                <TenantBillingTab
                  tenant={tenant}
                  onNavigateTab={selectTab}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) => selectTab('billing', nextSub)}
                  preselectedPlanId={billingPlanParam}
                  paymentReturnOrderId={billingReturnOrderId}
                  paymentReturnStatus={billingReturnStatus}
                  onClearBillingQueryParams={clearBillingQueryParams}
                />
              )}
              {!isStaff && activeTab === 'reports' && tenant && (
                <ReportsAnalyticsTab
                  tenant={tenant}
                  staffList={staffList}
                  onNavigateTab={selectTab}
                  urlRange={subtab}
                  onSelectRange={(nextRange) => selectTab('reports', nextRange)}
                />
              )}
              {!isStaff && activeTab === 'settings' && (
                <TenantSettingsView
                  tenant={tenant}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) =>
                    selectTab('settings', nextSub === 'business' ? undefined : nextSub)
                  }
                />
              )}
          </div>
          {activeTab !== 'billing' && (
            <footer className="mt-10 pt-5 pb-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
              <DevelopedByFooter />
            </footer>
          )}
        </main>
      </div>

      {/* MOBILE BOTTOM BAR */}
      <nav
        aria-label="মোবাইল নেভিগেশন"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/96 dark:bg-[#0A2E27]/96 backdrop-blur-xl px-1 pt-1.5 pb-2"
      >
        <div className="grid grid-cols-5 gap-0.5">
          {primaryMobileTabs.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                    : 'text-[#4C7169] dark:text-[#B9CFC9]'
                }`}
              >
                <span className="relative inline-flex">
                  <Icon
                    className={`h-5 w-5 shrink-0 ${
                      isActive ? 'text-[#E9A426] fill-[#E9A426]/22' : ''
                    }`}
                    strokeWidth={isActive ? 2.1 : 1.75}
                  />
                  {item.id === 'live-calls' && ringingBadgeCount > 0 && (
                    <span
                      aria-label={`${toBanglaNumber(ringingBadgeCount)}টি কল রিং হচ্ছে`}
                      className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#E4572E] text-[10px] font-bold text-white flex items-center justify-center tabular-nums animate-pulse"
                    >
                      {toBanglaNumber(ringingBadgeCount)}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full leading-tight">{item.mobileLabel}</span>
                <span
                  aria-hidden="true"
                  className={`h-1 w-1 rounded-full transition-opacity ${
                    isActive ? 'bg-[#E9A426] opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}

          {secondaryMobileTabs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (activeTabObj?.group) {
                  setCollapsedMobileGroups((prev) => ({
                    ...prev,
                    [activeTabObj.group]: false,
                  }));
                }
                setMoreDrawerOpen(true);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                isSecondaryActive || moreDrawerOpen
                  ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                  : 'text-[#4C7169] dark:text-[#B9CFC9]'
              }`}
            >
              <MoreHorizontal
                className={`h-5 w-5 shrink-0 ${
                  isSecondaryActive || moreDrawerOpen ? 'text-[#E9A426]' : ''
                }`}
                strokeWidth={1.9}
              />
              <span className="leading-tight">আরও</span>
              <span
                aria-hidden="true"
                className={`h-1 w-1 rounded-full transition-opacity ${
                  isSecondaryActive ? 'bg-[#E9A426] opacity-100' : 'opacity-0'
                }`}
              />
            </button>
          )}
        </div>
      </nav>

      {/* ANIMATED MOBILE "আরও" SHEET */}
      <AnimatePresence>
        {moreDrawerOpen && secondaryMobileTabs.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setMoreDrawerOpen(false)}
            className="lg:hidden fixed inset-0 z-40 flex items-end bg-[#06231E]/75 backdrop-blur-sm"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[82vh] overflow-y-auto xona-scroll-clean rounded-t-[24px] border-t border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 pb-8 space-y-5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 font-serif-bn text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {businessInitial}
                  </div>
                  <div className="min-w-0">
                    <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {businessName}
                    </p>
                    {!isStaff && (
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                        {toBanglaNumber(minutesBalance)} মিনিট বাকি
                        {tenant?.plan === 'trial' || tenant?.trialGranted ? ' · ট্রায়াল' : ''}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMoreDrawerOpen(false)}
                  aria-label="বন্ধ করুন"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer shrink-0"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <div className="space-y-2.5">
                {NAV_GROUP_ORDER.map((groupId) => {
                  const groupItems = secondaryMobileTabs.filter((item) => item.group === groupId);
                  if (groupItems.length === 0) return null;
                  const isCollapsed = collapsedMobileGroups[groupId];
                  const groupHasActive = groupItems.some((item) => item.id === activeTab);
                  return (
                    <div
                      key={groupId}
                      className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 overflow-hidden"
                    >
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        onClick={() =>
                          setCollapsedMobileGroups((prev) => ({
                            ...prev,
                            [groupId]: !prev[groupId],
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <span>{NAV_GROUP_LABELS[groupId]}</span>
                          <span className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                            ({toBanglaNumber(groupItems.length)})
                          </span>
                          {groupHasActive && (
                            <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426]" />
                          )}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${isCollapsed ? '-rotate-90' : 'rotate-0'}`}
                          strokeWidth={2}
                        />
                      </button>

                      {!isCollapsed && (
                        <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-0.5">
                          {groupItems.map((item) => {
                            const Icon = item.icon;
                            const isActive = item.id === activeTab;
                            const badgeCount =
                              item.id === 'live-calls'
                                ? ringingBadgeCount
                                : item.id === 'inbox'
                                  ? pendingCallbackCount
                                  : item.id === 'orders'
                                    ? pendingOrderCount
                                    : 0;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => selectTab(item.id)}
                                className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-medium border transition-colors cursor-pointer ${
                                  isActive
                                    ? 'border-[#E9A426] bg-[#E9A426]/15 text-[#06231E] dark:text-[#FAF6F0] font-semibold'
                                    : 'border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#0A2E27]/65 text-[#2C4E47] dark:text-[#B9CFC9]'
                                }`}
                              >
                                <Icon
                                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#E9A426]' : ''}`}
                                  strokeWidth={1.8}
                                />
                                <span className="truncate">{item.label}</span>
                                {badgeCount > 0 && (
                                  <span className="ml-auto inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#E9A426]/22 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73] xona-digits">
                                    {toBanglaNumber(badgeCount)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3">
                <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  {tenant ? `${getPlanLabel(tenant.plan)}` : ''}
                </span>

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E4572E]/40 px-4 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>লগআউট</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* GLOBAL FLOATING XADIK AI SUPPORT ASSISTANT (CHAT + FREE VOICE CALL) */}
      {tenant && user && !isDemoTenantAccount && tenantId !== SUPPORT_TENANT_ID && (
        <MerchantSupportAssistant
          tenant={tenant}
          userUid={user.uid}
          userEmail={user.email || tenant.ownerEmail || ''}
          userDisplayName={user.displayName || undefined}
          onGetIdToken={() => user.getIdToken()}
        />
      )}

      {/* GLOBAL INCOMING RING & CONNECTED CALL LOCK STAGE */}
      <IncomingCallOverlay
        tenantId={tenantId}
        ringingCall={activeRingingCall}
        answeredCall={myActiveCall}
        customerRecognition={overlayRecognition}
        recordingConsentEnabled={Boolean(tenant?.recordingConsentEnabled)}
        answering={answeringCall}
        declining={decliningCall}
        ending={endingCall}
        onAnswer={handleAnswerIncoming}
        onDecline={handleDeclineIncoming}
        onEndCall={handleEndAnsweredCall}
        onMicDeniedReleaseLock={handleMicDeniedReleaseLock}
      />

      {/* GLOBAL PANEL TOAST (e.g. "কলটি {name} ধরেছেন") */}
      <AnimatePresence>
        {panelToast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 left-4 right-4 sm:left-auto sm:right-6 z-[80] flex items-center justify-center sm:justify-start gap-2.5 rounded-full border border-[#E9A426]/50 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.8)]"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-[#E9A426] shrink-0" />
            <span>{panelToast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
