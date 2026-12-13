import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Ear,
  Headphones,
  Loader2,
  Lock,
  MessageSquare,
  PhoneForwarded,
  PhoneOff,
  Radio,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { formatDurationDigits, formatSourceLabel, parseDateValue } from '../../lib/callHistoryUtils';
import { formatBdtCompact, lookupCustomerRecognition } from '../../lib/customerCrmUtils';
import { db } from '../../lib/firebase';
import { evaluateSimGatewayStatus } from '../../lib/simGatewayUtils';
import { normalizeBdPhone } from '../../lib/sipUtils';
import { answerIncomingCallTx, getEffectivePresence, getTimestampMs } from '../../lib/staffUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type CustomerRecognitionInfo,
  type IncomingCallRecord,
  type SimGatewayLinkRecord,
  type StaffMemberRecord,
  type SupervisorActionType,
  type SupervisorLogRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';

interface SupervisorLiveViewProps {
  tenant: TenantRecord | null;
  staffList: StaffMemberRecord[];
  incomingCalls: IncomingCallRecord[];
  simGatewayLink?: SimGatewayLinkRecord | null;
  isStaff?: boolean;
  onNavigateTab: (tab: TenantTabId) => void;
}

interface UnifiedLiveCallItem {
  id: string;
  kind: 'incoming' | 'worker_ai' | 'sim';
  customerName: string;
  customerPhone?: string | null;
  channelLabel: string;
  status: 'ringing' | 'staff_talking' | 'ai_talking' | 'sim_active';
  statusLabel: string;
  startedAtMs: number;
  summary: string;
  transcript?: string;
  assignedStaffName?: string | null;
  assignedStaffUid?: string | null;
  incomingDoc?: IncomingCallRecord;
  workerCallDoc?: TenantCallRecord;
}

const ACTION_LABELS: Record<SupervisorActionType, string> = {
  listen: 'নীরবে শ্রবণ',
  whisper: 'স্টাফকে ফিসফিস',
  takeover: 'কল টেকওভার',
  end: 'কল সমাপ্ত',
};

export function SupervisorLiveView({
  tenant,
  staffList,
  incomingCalls,
  simGatewayLink = null,
  isStaff = false,
  onNavigateTab,
}: SupervisorLiveViewProps) {
  const { user, userLink, staffProfile } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const isOwner = !isStaff && Boolean(tenant && user?.uid === tenant.ownerUid);
  const actorName =
    staffProfile?.name || userLink?.name || tenant?.ownerName || user?.email || 'মালিক';

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [activeWorkerCalls, setActiveWorkerCalls] = useState<TenantCallRecord[]>([]);
  const [recentLogs, setRecentLogs] = useState<SupervisorLogRecord[]>([]);

  const [busyCallId, setBusyCallId] = useState<string | null>(null);
  const [whisperOpenId, setWhisperOpenId] = useState<string | null>(null);
  const [whisperDraft, setWhisperDraft] = useState('');
  const [listeningItem, setListeningItem] = useState<UnifiedLiveCallItem | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [recognitionByPhone, setRecognitionByPhone] = useState<
    Record<string, CustomerRecognitionInfo | null>
  >({});

  // Live 1-second timer for duration & longest wait
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Listen to live AI calls (`status == 'in_progress'`) from tenants/{tenantId}/calls
  useEffect(() => {
    if (!tenantId) {
      setActiveWorkerCalls([]);
      return;
    }

    const q = query(
      collection(db, 'tenants', tenantId, 'calls'),
      where('status', '==', 'in_progress'),
      limit(25),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: TenantCallRecord[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            tenantId,
            source: (data.source as string) || 'widget',
            direction: (data.direction as string) || 'inbound',
            status: (data.status as string) || 'in_progress',
            startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
            durationSeconds: Number(data.durationSeconds) || 0,
            transcript: (data.transcript as string) || '',
            summary: (data.summary as string) || '',
            customerName: (data.customerName as string | null) ?? null,
            customerPhone: (data.customerPhone as string | null) ?? null,
            staffName: (data.staffName as string | null) ?? null,
            staffUid: (data.staffUid as string | null) ?? null,
          };
        });
        setActiveWorkerCalls(list);
      },
      () => {
        setActiveWorkerCalls([]);
      },
    );

    return () => unsub();
  }, [tenantId]);

  // Listen to recent supervisor audit logs
  useEffect(() => {
    if (!tenantId) {
      setRecentLogs([]);
      return;
    }
    const q = query(
      collection(db, 'tenants', tenantId, 'supervisorLogs'),
      orderBy('createdAt', 'desc'),
      limit(15),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRecentLogs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SupervisorLogRecord, 'id'>),
          })),
        );
      },
      () => {
        setRecentLogs([]);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const showNotice = (type: 'ok' | 'err', text: string) => {
    setFeedbackMsg({ type, text });
    window.setTimeout(() => setFeedbackMsg(null), 4000);
  };

  const logSupervisorAction = async (
    callId: string,
    action: SupervisorActionType,
    customerName?: string | null,
    customerPhone?: string | null,
    note?: string | null,
  ) => {
    if (!tenantId || !user || !isOwner) return;
    try {
      await addDoc(collection(db, 'tenants', tenantId, 'supervisorLogs'), {
        tenantId,
        callId: callId.slice(0, 128),
        customerName: customerName ? customerName.slice(0, 120) : null,
        customerPhone: customerPhone ? customerPhone.slice(0, 40) : null,
        action,
        note: note ? note.slice(0, 500) : null,
        actorUid: user.uid,
        actorName: actorName.slice(0, 100),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit fallback if rule denies
    }
  };

  // Queue health metrics from real staffList + incomingCalls
  const queueHealth = useMemo(() => {
    const activeMembers = staffList.filter((s) => s.active);
    let available = 0;
    let busy = 0;
    let offline = 0;
    for (const s of activeMembers) {
      const p = getEffectivePresence(s, nowMs);
      if (p.status === 'available') available += 1;
      else if (p.status === 'busy' || p.status === 'away') busy += 1;
      else offline += 1;
    }

    const ringingCalls = incomingCalls.filter((c) => c.status === 'ringing');
    let longestWaitSec = 0;
    for (const c of ringingCalls) {
      const createdMs = getTimestampMs(c.createdAt);
      if (createdMs > 0) {
        const wait = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
        if (wait > longestWaitSec) longestWaitSec = wait;
      }
    }

    return {
      waitingCount: ringingCalls.length,
      longestWaitSec,
      available,
      busy,
      offline,
      totalActiveStaff: activeMembers.length,
    };
  }, [staffList, incomingCalls, nowMs]);

  // Unified real-time live calls list
  const liveCalls = useMemo<UnifiedLiveCallItem[]>(() => {
    const items: UnifiedLiveCallItem[] = [];

    for (const inc of incomingCalls) {
      if (inc.status !== 'ringing' && inc.status !== 'answered') continue;
      const startedAtMs =
        inc.status === 'answered'
          ? getTimestampMs(inc.answeredAt) || getTimestampMs(inc.createdAt) || nowMs
          : getTimestampMs(inc.createdAt) || nowMs;

      items.push({
        id: inc.id,
        kind: 'incoming',
        customerName: inc.customerName || 'কাস্টমার',
        customerPhone: inc.customerPhone ?? null,
        channelLabel: formatSourceLabel(inc.source, inc.isTest),
        status: inc.status === 'ringing' ? 'ringing' : 'staff_talking',
        statusLabel: inc.status === 'ringing' ? 'রিং হচ্ছে (অপেক্ষমাণ)' : 'স্টাফ কথা বলছে',
        startedAtMs,
        summary: inc.summary || 'AI হ্যান্ডঅফ কল',
        assignedStaffName: inc.answeredByName ?? null,
        assignedStaffUid: inc.answeredBy ?? null,
        incomingDoc: inc,
      });
    }

    const coveredIds = new Set(items.map((i) => i.id));
    for (const call of activeWorkerCalls) {
      if (coveredIds.has(call.id) || coveredIds.has(`takeover_${call.id}`)) continue;
      const d = parseDateValue(call.startedAt);
      items.push({
        id: call.id,
        kind: 'worker_ai',
        customerName: call.customerName || 'ওয়েব/ফোন কাস্টমার',
        customerPhone: call.customerPhone ?? null,
        channelLabel: formatSourceLabel(call.source, call.isTest),
        status: 'ai_talking',
        statusLabel: 'AI কথা বলছে',
        startedAtMs: d ? d.getTime() : nowMs,
        summary: call.summary || 'AI কাস্টমারের সাথে কথা বলছে…',
        transcript: call.transcript || '',
        workerCallDoc: call,
      });
    }

    const simStatus = evaluateSimGatewayStatus(simGatewayLink, nowMs);
    if (simGatewayLink && simStatus.isOnline && simGatewayLink.callState !== 'idle') {
      const cmd = simGatewayLink.activeCommand;
      const liveInc = simGatewayLink.liveIncomingCall;
      const startedParsed = parseDateValue(
        (cmd?.createdAt as string | undefined) || (liveInc?.startedAt as string | undefined),
      );
      items.push({
        id: cmd?.commandId || liveInc?.eventId || 'sim_live',
        kind: 'sim',
        customerName: cmd?.customerName || 'SIM কল',
        customerPhone: cmd?.phone || liveInc?.phone || null,
        channelLabel: 'SIM গেটওয়ে',
        status: 'sim_active',
        statusLabel:
          simGatewayLink.callState === 'incoming_ringing'
            ? 'SIM ইনকামিং রিং'
            : 'SIM হ্যান্ডসেটে কল চালু',
        startedAtMs: startedParsed ? startedParsed.getTime() : nowMs,
        summary: cmd?.note || `${simGatewayLink.deviceModel} ডিভাইসে সরাসরি SIM কল চলছে।`,
        assignedStaffName: cmd?.requestedByName || null,
      });
    }

    return items.sort((a, b) => a.startedAtMs - b.startedAtMs);
  }, [incomingCalls, activeWorkerCalls, simGatewayLink, nowMs]);

  // Repeat-caller recognition lookup for phones appearing in liveCalls
  useEffect(() => {
    if (!tenantId || liveCalls.length === 0) return;
    let cancelled = false;

    const missingPhones = Array.from(
      new Set(
        liveCalls
          .map((item) => {
            if (!item.customerPhone) return '';
            const norm = normalizeBdPhone(item.customerPhone);
            return norm.valid ? norm.normalized : '';
          })
          .filter((p) => p && !(p in recognitionByPhone)),
      ),
    );

    if (missingPhones.length === 0) return;

    Promise.all(
      missingPhones.map(async (phone) => {
        const info = await lookupCustomerRecognition(db, tenantId, phone);
        return [phone, info] as const;
      }),
    )
      .then((entries) => {
        if (cancelled) return;
        setRecognitionByPhone((prev) => {
          const next = { ...prev };
          for (const [phone, info] of entries) {
            next[phone] = info;
          }
          return next;
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [liveCalls, recognitionByPhone, tenantId]);

  const recordingConsentAllowed = Boolean(tenant?.recordingConsentEnabled);

  const handleSilentListen = async (item: UnifiedLiveCallItem) => {
    if (!isOwner) return;
    if (!recordingConsentAllowed) {
      showNotice(
        'err',
        'নীরবে শোনার আগে সেটিংস থেকে কল মনিটরিং ও রেকর্ডিং সম্মতি নীতি চালু করতে হবে।',
      );
      return;
    }
    setListeningItem(item);
    await logSupervisorAction(
      item.id,
      'listen',
      item.customerName,
      item.customerPhone,
      `সুপারভাইজার নীরব মনিটর চালু করেছেন (${item.statusLabel})`,
    );
  };

  const handleSendWhisper = async (item: UnifiedLiveCallItem) => {
    if (!isOwner || item.kind !== 'incoming' || !item.incomingDoc || !tenantId) return;
    const text = whisperDraft.trim().slice(0, 500);
    if (!text) return;

    setBusyCallId(item.id);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'incomingCalls', item.id), {
        supervisorWhisper: text,
        supervisorWhisperAt: serverTimestamp(),
        supervisorWhisperBy: actorName.slice(0, 100),
      });
      await logSupervisorAction(item.id, 'whisper', item.customerName, item.customerPhone, text);
      setWhisperDraft('');
      setWhisperOpenId(null);
      showNotice('ok', 'গোপন ফিসফিস বার্তা স্টাফের স্ক্রিনে পাঠানো হয়েছে (কাস্টমার শুনবে না)।');
    } catch {
      showNotice('err', 'ফিসফিস বার্তা পাঠানো যায়নি। কলটি এখনো চালু আছে কিনা দেখুন।');
    } finally {
      setBusyCallId(null);
    }
  };

  const handleTakeover = async (item: UnifiedLiveCallItem) => {
    if (!isOwner || !user || !tenantId) return;
    setBusyCallId(item.id);
    try {
      if (item.kind === 'incoming' && item.incomingDoc) {
        if (item.incomingDoc.status === 'ringing') {
          const res = await answerIncomingCallTx(db, tenantId, item.id, user.uid, actorName);
          if (!res.won) {
            showNotice(
              'err',
              res.answeredByName
                ? `${res.answeredByName} ইতিমধ্যে কলটি ধরেছেন।`
                : 'কলটি আর রিং হচ্ছে না।',
            );
            return;
          }
        } else if (item.incomingDoc.status === 'answered') {
          const ref = doc(db, 'tenants', tenantId, 'incomingCalls', item.id);
          await runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists() || snap.data().status !== 'answered') {
              throw new Error('call_not_active');
            }
            tx.update(ref, {
              answeredBy: user.uid,
              answeredByName: actorName.slice(0, 100),
              answeredAt: serverTimestamp(),
            });
          });
        }
        await logSupervisorAction(
          item.id,
          'takeover',
          item.customerName,
          item.customerPhone,
          item.assignedStaffName
            ? `${item.assignedStaffName}-এর কাছ থেকে কল টেকওভার করেছেন`
            : 'রিং কল সরাসরি টেকওভার করেছেন',
        );
        showNotice('ok', 'কলটি আপনার নিয়ন্ত্রণে টেকওভার হয়েছে।');
      } else if (item.kind === 'worker_ai') {
        const takeoverId = `takeover_${item.id}`.slice(0, 128);
        await setDoc(doc(db, 'tenants', tenantId, 'incomingCalls', takeoverId), {
          status: 'answered',
          source: 'ai-takeover',
          customerName: item.customerName.slice(0, 120),
          customerPhone: item.customerPhone ? item.customerPhone.slice(0, 40) : null,
          summary: (item.summary || 'লাইভ AI কল টেকওভার').slice(0, 2000),
          createdAt: serverTimestamp(),
          answeredBy: user.uid,
          answeredByName: actorName.slice(0, 100),
          answeredAt: serverTimestamp(),
          declinedBy: [],
          isTest: false,
        });
        await logSupervisorAction(
          item.id,
          'takeover',
          item.customerName,
          item.customerPhone,
          'AI কল থেকে সুপারভাইজার সরাসরি টেকওভার করেছেন',
        );
        showNotice('ok', 'লাইভ AI কল টেকওভার লক নেওয়া হয়েছে।');
      }
    } catch {
      showNotice('err', 'কল টেকওভার করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    } finally {
      setBusyCallId(null);
    }
  };

  const handleEndLiveCall = async (item: UnifiedLiveCallItem) => {
    if (!isOwner || item.kind !== 'incoming' || !tenantId) return;
    setBusyCallId(item.id);
    try {
      const durSec = Math.max(0, Math.floor((nowMs - item.startedAtMs) / 1000));
      await updateDoc(doc(db, 'tenants', tenantId, 'incomingCalls', item.id), {
        status: 'ended',
        endedAt: serverTimestamp(),
        durationSeconds: durSec,
      });
      await logSupervisorAction(
        item.id,
        'end',
        item.customerName,
        item.customerPhone,
        `সুপারভাইজার কল শেষ করেছেন (${formatDurationDigits(durSec)})`,
      );
      if (listeningItem?.id === item.id) setListeningItem(null);
      showNotice('ok', 'লাইভ কলটি শেষ করা হয়েছে এবং কল হিস্ট্রিতে লগ হয়েছে।');
    } catch {
      showNotice('err', 'কলটি শেষ করা যায়নি।');
    } finally {
      setBusyCallId(null);
    }
  };

  return (
    <div className="space-y-5">
      {feedbackMsg && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center gap-2 ${
            feedbackMsg.type === 'ok'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#157543] dark:text-[#7CEAD0]'
              : 'border-[#E4572E]/40 bg-[#E4572E]/12 text-[#B53714] dark:text-[#FF9E82]'
          }`}
        >
          {feedbackMsg.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* QUEUE HEALTH RIBBON */}
      <section className="xona-glass overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Headphones className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
            <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কিউ হেলথ ও লাইভ মনিটর
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0E6B5C] dark:text-[#7CEAD0] xona-digits">
              <Radio className={`h-3.5 w-3.5 ${liveCalls.length > 0 ? 'animate-pulse' : ''}`} />
              <span>{toBanglaNumber(liveCalls.length)}টি কল চালু</span>
            </span>
            {isOwner ? (
              <button
                type="button"
                onClick={() => onNavigateTab('settings')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  recordingConsentAllowed
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#1A7D48] dark:text-[#6EE7A8]'
                    : 'border-[#E9A426]/45 bg-[#E9A426]/12 text-[#8F5F09] dark:text-[#F6CB73]'
                }`}
              >
                {recordingConsentAllowed ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                <span>
                  {recordingConsentAllowed ? 'শ্রবণ সম্মতি চালু · লগড' : 'শ্রবণ সম্মতি বন্ধ · সেটিংস'}
                </span>
              </button>
            ) : (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                  recordingConsentAllowed
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#1A7D48] dark:text-[#6EE7A8]'
                    : 'border-[#E9A426]/40 bg-[#E9A426]/10 text-[#8F5F09] dark:text-[#F6CB73]'
                }`}
              >
                {recordingConsentAllowed ? (
                  <ShieldCheck className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                <span>{recordingConsentAllowed ? 'শ্রবণ সম্মতি চালু' : 'শ্রবণ সম্মতি বন্ধ'}</span>
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 divide-x divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">অপেক্ষমাণ / রিং</p>
            <p
              className={`mt-1 text-2xl font-bold xona-digits ${
                queueHealth.waitingCount > 0
                  ? 'text-[#E9A426]'
                  : 'text-[#06231E] dark:text-[#FAF6F0]'
              }`}
            >
              {toBanglaNumber(queueHealth.waitingCount)}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">সর্বোচ্চ অপেক্ষা</p>
            <p className="mt-1 text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {formatDurationDigits(queueHealth.longestWaitSec)}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">উপলব্ধ স্টাফ</p>
            <p className="mt-1 text-2xl font-bold text-[#1A7D48] dark:text-[#6EE7A8] xona-digits">
              {toBanglaNumber(queueHealth.available)}
            </p>
          </div>

          <div className="px-4 py-3.5">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">ব্যস্ত / দূরে</p>
            <p className="mt-1 text-2xl font-bold text-[#9A650B] dark:text-[#E9A426] xona-digits">
              {toBanglaNumber(queueHealth.busy)}
            </p>
          </div>

          <div className="px-4 py-3.5 col-span-2 sm:col-span-1">
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">অফলাইন স্টাফ</p>
            <p className="mt-1 text-2xl font-bold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              {toBanglaNumber(queueHealth.offline)}
            </p>
          </div>
        </div>
      </section>

      {!isOwner && (
        <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#0A2E27]/65 px-4 py-3 text-xs text-[#355952] dark:text-[#B9CFC9] flex items-center gap-2">
          <Lock className="h-4 w-4 text-[#E9A426] shrink-0" />
          <span>
            সুপারভাইজার অ্যাকশন (নীরবে শোনা, ফিসফিস বার্তা, কল টেকওভার ও কল শেষ) শুধুমাত্র ব্যবসার মালিকের জন্য সংরক্ষিত।
          </span>
        </div>
      )}

      {/* LIVE CALLS LIST */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            এই মুহূর্তে চলমান কল
          </h3>
          <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {toBanglaNumber(liveCalls.length)}টি সক্রিয় কল
          </span>
        </div>

        {liveCalls.length === 0 ? (
          <div className="xona-glass px-5 py-8 sm:px-7 text-center space-y-4">
            <Users
              className="mx-auto h-7 w-7 text-[#0E6B5C]/65 dark:text-[#E9A426]/75"
              strokeWidth={1.7}
            />
            <div className="space-y-1">
              <p className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                এখন কোনো লাইভ কল চলছে না
              </p>
              <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
                কাস্টমার উইজেট, ০৯৬, ক্যাম্পেইন বা SIM-এ কল করলেই তাৎক্ষণিকভাবে এখানে সুপারভাইজার কন্ট্রোল চালু হবে।
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-left text-xs">
              <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3 py-2.5">
                <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-1.5">
                  <Ear className="h-3.5 w-3.5 text-[#E9A426]" />
                  <span>নীরবে শুনুন</span>
                </p>
                <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  {recordingConsentAllowed
                    ? 'সম্মতি চালু — অডিট লগসহ লাইভ শ্রবণ সক্রিয়।'
                    : 'সেটিংস থেকে শ্রবণ সম্মতি চালু করলে সক্রিয় হবে।'}
                </p>
              </div>
              <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3 py-2.5">
                <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5 text-[#E9A426]" />
                  <span>ফিসফিস নির্দেশনা</span>
                </p>
                <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  স্টাফ কলে থাকলে কেবল স্টাফকে গোপন গাইড পাঠান।
                </p>
              </div>
              <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3 py-2.5">
                <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-1.5">
                  <PhoneForwarded className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#7CEAD0]" />
                  <span>কল টেকওভার</span>
                </p>
                <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  AI বা স্টাফের কাছ থেকে এক ক্লিকে কল নিজের হাতে নিন।
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {liveCalls.map((item) => {
              const elapsedSec = Math.max(0, Math.floor((nowMs - item.startedAtMs) / 1000));
              const isBusy = busyCallId === item.id;
              const isWhisperOpen = whisperOpenId === item.id;
              const canWhisper =
                isOwner && item.kind === 'incoming' && item.status === 'staff_talking';
              const canTakeover =
                isOwner &&
                (item.kind === 'worker_ai' ||
                  (item.kind === 'incoming' && item.assignedStaffUid !== user?.uid));
              const canEnd = isOwner && item.kind === 'incoming';

              return (
                <article
                  key={`${item.kind}_${item.id}`}
                  className="xona-glass p-4 sm:p-5 space-y-3.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            item.status === 'ringing'
                              ? 'bg-[#E9A426]/20 text-[#9A650B] dark:text-[#E9A426]'
                              : item.status === 'staff_talking'
                                ? 'bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8]'
                                : 'bg-[#0E6B5C]/16 text-[#0E6B5C] dark:text-[#7CEAD0]'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              item.status === 'ringing'
                                ? 'bg-[#E9A426] animate-ping'
                                : 'bg-current'
                            }`}
                          />
                          <span>{item.statusLabel}</span>
                        </span>
                        <span className="rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 px-2.5 py-0.5 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9]">
                          {item.channelLabel}
                        </span>
                        {item.assignedStaffName && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#274640] dark:text-[#D3E3DE]">
                            <User className="h-3.5 w-3.5 text-[#E9A426]" />
                            <span>{item.assignedStaffName}</span>
                          </span>
                        )}
                      </div>

                      <h4 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                        {(() => {
                          const norm = item.customerPhone
                            ? normalizeBdPhone(item.customerPhone)
                            : { valid: false, normalized: '' };
                          const rec = norm.valid ? recognitionByPhone[norm.normalized] : null;
                          return rec?.name?.trim() || item.customerName;
                        })()}
                        {item.customerPhone && (
                          <span className="ml-2 text-xs font-sans font-medium text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                            {item.customerPhone}
                          </span>
                        )}
                      </h4>
                    </div>

                    <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-3 py-1.5 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums self-start shrink-0">
                      <Clock className="h-3.5 w-3.5 text-[#E9A426]" />
                      <span>{formatDurationDigits(elapsedSec)}</span>
                    </span>
                  </div>

                  {/* Repeat-Caller Recognition Strip */}
                  {(() => {
                    const norm = item.customerPhone
                      ? normalizeBdPhone(item.customerPhone)
                      : { valid: false, normalized: '' };
                    const rec = norm.valid ? recognitionByPhone[norm.normalized] : null;
                    if (!rec) return null;
                    return (
                      <div className="rounded-xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-3.5 py-2.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-extrabold text-[#187A45] dark:text-[#6EE7A8]">
                            রিপিট কলার · {rec.operator} · {toBanglaNumber(rec.totalCalls)} কল
                          </span>
                          <span className="font-bold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                            {toBanglaNumber(rec.confirmedOrders)} অর্ডার কনফার্ম
                            {rec.totalValueBdt > 0
                              ? ` · ${formatBdtCompact(rec.totalValueBdt)}`
                              : ''}
                          </span>
                        </div>
                        {rec.lastCallSummary && (
                          <p className="text-[#274640] dark:text-[#D3E3DE] line-clamp-1">
                            শেষ কল: {rec.lastCallSummary}
                          </p>
                        )}
                        {(rec.tags.length > 0 || rec.doNotCall) && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                            {rec.doNotCall && (
                              <span className="text-[#B53714] dark:text-[#FF9E82]">
                                কল করবেন না চিহ্নিত
                              </span>
                            )}
                            {rec.tags.length > 0 && (
                              <span className="text-[#0E6B5C] dark:text-[#7CEAD0]">
                                {rec.tags.map((t) => `#${t}`).join('  ')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* AI Summary So Far */}
                  <div className="rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3.5 py-2.5 flex items-start gap-2">
                    <Sparkles className="h-4 w-4 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <p className="text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                        এখন পর্যন্ত AI সারাংশ
                      </p>
                      <p className="text-xs sm:text-sm text-[#274640] dark:text-[#FAF6F0] leading-relaxed">
                        {item.summary}
                      </p>
                    </div>
                  </div>

                  {/* Owner-Only Supervisor Actions */}
                  {isOwner && (
                    <div className="pt-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSilentListen(item)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer ${
                          recordingConsentAllowed
                            ? 'border-[#0E6B5C]/30 dark:border-[#FAF6F0]/20 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426]'
                            : 'border-dashed border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 text-[#4C7169] dark:text-[#B9CFC9]/70'
                        }`}
                      >
                        <Ear className="h-3.5 w-3.5 text-[#E9A426]" />
                        <span>নীরবে শুনুন</span>
                      </button>

                      {canWhisper && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setWhisperOpenId((prev) => (prev === item.id ? null : item.id));
                            setWhisperDraft('');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-3 py-2 text-xs font-bold text-[#8F5F09] dark:text-[#E9A426] hover:bg-[#E9A426]/22 transition-colors cursor-pointer"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>স্টাফকে ফিসফিস</span>
                        </button>
                      )}

                      {canTakeover && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleTakeover(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-3.5 py-2 text-xs font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <PhoneForwarded className="h-3.5 w-3.5" />
                          )}
                          <span>কল টেকওভার</span>
                        </button>
                      )}

                      {canEnd && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleEndLiveCall(item)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3 py-2 text-xs font-bold text-[#B53714] dark:text-[#FF9E82] hover:bg-[#E4572E]/20 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <PhoneOff className="h-3.5 w-3.5" />
                          <span>কল শেষ</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Inline Whisper Composer */}
                  {isOwner && isWhisperOpen && (
                    <div className="rounded-xl border border-[#E9A426]/40 bg-[#E9A426]/[0.08] p-3 space-y-2">
                      <p className="text-[11px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                        শুধুমাত্র স্টাফ ({item.assignedStaffName || 'স্টাফ'}) দেখতে পাবেন — কাস্টমার শুনবে না
                      </p>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={500}
                          value={whisperDraft}
                          onChange={(e) => setWhisperDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSendWhisper(item);
                            }
                          }}
                          placeholder="যেমন: ১০% ডিসকাউন্ট অফার করো বা অর্ডার আইডি যাচাই করো..."
                          className="xona-input py-2 text-xs flex-1"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !whisperDraft.trim()}
                          onClick={() => void handleSendWhisper(item)}
                          className="xona-btn-primary px-4 py-2 text-xs cursor-pointer shrink-0"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>পাঠান</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Silent Listen Drawer (Consent-Gated Honest Live Monitor) */}
      {listeningItem && (
        <section className="rounded-2xl border border-[#E9A426]/50 bg-[#06231E] text-[#FAF6F0] p-5 space-y-3 shadow-xl">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E9A426]">
                <Ear className="h-3.5 w-3.5" />
                <span>নীরব মনিটর চালু (অ্যাকশন কল হিস্ট্রিতে লগ হয়েছে)</span>
              </p>
              <h4 className="font-serif-bn text-lg font-bold">
                {listeningItem.customerName} · {listeningItem.channelLabel}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => setListeningItem(null)}
              aria-label="মনিটর বন্ধ করুন"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#FAF6F0]/20 text-[#FAF6F0] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <p className="text-xs text-[#B9CFC9] leading-relaxed">
            কাস্টমার ও স্টাফ কেউ আপনার উপস্থিতি টের পাবেন না। সরাসরি ব্রাউজার অডিও ফরোয়ার্ডিং কেবল মিডিয়া রিলে/রেকর্ডিং চ্যানেলে সক্রিয় থাকে; নিচে লাইভ সারাংশ ও কথোপকথনের আপডেট দেখাচ্ছে:
          </p>

          <div className="rounded-xl border border-[#FAF6F0]/12 bg-[#0A2E27] p-3.5 text-xs sm:text-sm text-[#FAF6F0] space-y-2 max-h-48 overflow-y-auto whitespace-pre-wrap">
            <p>{listeningItem.summary}</p>
            {listeningItem.transcript && (
              <p className="pt-2 border-t border-[#FAF6F0]/10 text-[#B9CFC9]">
                {listeningItem.transcript}
              </p>
            )}
          </div>
        </section>
      )}

      {/* RECENT SUPERVISOR AUDIT LOGS */}
      {recentLogs.length > 0 && (
        <section className="xona-glass p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>সাম্প্রতিক সুপারভাইজার অ্যাকশন লগ</span>
            </h3>
            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
              কল হিস্ট্রিতেও স্থায়ীভাবে সংরক্ষিত
            </span>
          </div>

          <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
            {recentLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    {ACTION_LABELS[log.action]}
                  </span>
                  <span className="mx-1.5 opacity-45">·</span>
                  <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    {log.customerName || log.callId}
                  </span>
                  {log.note && (
                    <p className="mt-0.5 text-[#4C7169] dark:text-[#B9CFC9] truncate">
                      {log.note}
                    </p>
                  )}
                </div>
                <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums shrink-0">
                  {log.actorName} · {formatBanglaDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {isOwner && !recordingConsentAllowed && (
        <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          <span>নীরবে কল মনিটর চালু করতে সেটিংসে রেকর্ডিং ও শ্রবণ সম্মতি নীতি সক্রিয় করুন।</span>
          <button
            type="button"
            onClick={() => onNavigateTab('settings')}
            className="inline-flex items-center gap-1 font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>সেটিংস খুলুন</span>
          </button>
        </div>
      )}
    </div>
  );
}
