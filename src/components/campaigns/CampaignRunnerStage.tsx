import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Loader2,
  Pause,
  PhoneForwarded,
  PhoneOff,
  Play,
  ShieldAlert,
  Square,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  computeRetrySchedule,
  countQueueMetrics,
  getCampaignTypeLabel,
  getEffectiveDailyAttemptCount,
  getLocalDateKey,
  getQueueStatusMeta,
  getQueueTimestampMs,
  isWithinCallingWindow,
  pickNextEligibleQueueItem,
  postCampaignWebhookWithRetry,
} from '../../lib/campaignUtils';
import { fetchDoNotCallPhoneSet, syncCustomerFromCall } from '../../lib/customerCrmUtils';
import { db } from '../../lib/firebase';
import type { AudioLevels, TranscriptEntry } from '../../lib/geminiLiveSession';
import {
  computeTodayMinutesUsed,
  isPhoneBlocked,
  normalizeAbuseSettings,
  resolveEffectiveDurationCapSeconds,
} from '../../lib/securityUtils';
import {
  SipOutboundController,
  type OutboundCallFinishPayload,
  type OutboundDialPhase,
} from '../../lib/sipAiBridge';
import {
  checkChannelCapacity,
  claimOutboundLockTx,
  isSipSoftphoneReady,
  releaseOutboundLockTx,
} from '../../lib/sipUtils';
import {
  formatCallDuration,
  toBanglaNumber,
  type CampaignQueueItemRecord,
  type CampaignQueueStatus,
  type CampaignRecord,
  type CampaignWebhookSettings,
  type OutboundLockRecord,
  type SipSettingsRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';

interface CampaignRunnerStageProps {
  tenant: TenantRecord;
  campaign: CampaignRecord;
  queue: CampaignQueueItemRecord[];
  sipSettings: SipSettingsRecord | null;
  activeLocks: OutboundLockRecord[];
  webhookSettings: CampaignWebhookSettings | null;
  doNotCallPhones?: Set<string>;
  onExitStage: () => void;
}

type RunnerLoopState =
  | 'running'
  | 'paused'
  | 'waiting_window'
  | 'waiting_channel'
  | 'completed'
  | 'stopped';

interface RunnerFeedEvent {
  id: string;
  name: string;
  phone: string;
  orderId: string;
  outcomeLabel: string;
  tone: 'ok' | 'warn' | 'bad';
  detail?: string;
}

const WAVE_WEIGHTS = [0.28, 0.55, 0.85, 0.65, 1, 0.72, 0.9, 0.52, 0.3];

export function CampaignRunnerStage({
  tenant,
  campaign,
  queue,
  sipSettings,
  activeLocks,
  webhookSettings,
  doNotCallPhones,
  onExitStage,
}: CampaignRunnerStageProps) {
  const { user, userLink, staffProfile } = useAuth();
  const { workerUrl, siteName } = useSiteSettings();

  const tenantId = tenant.tenantId;
  const myUid = user?.uid ?? '';
  const myName =
    staffProfile?.name || userLink?.name || tenant.ownerName || user?.email || 'মালিক';
  const myExtension = staffProfile?.extension ?? 100;

  const [runnerState, setRunnerState] = useState<RunnerLoopState>('running');
  const [statusNotice, setStatusNotice] = useState<string>(
    'ক্যাম্পেইন কল কিউ প্রস্তুত হচ্ছে...',
  );
  const [activeItem, setActiveItem] = useState<CampaignQueueItemRecord | null>(null);
  const [dialPhase, setDialPhase] = useState<OutboundDialPhase>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [levels, setLevels] = useState<AudioLevels>({ customer: 0, ai: 0 });
  const [pendingStopAfterCall, setPendingStopAfterCall] = useState(false);
  const [pendingPauseAfterCall, setPendingPauseAfterCall] = useState(false);
  const [feedEvents, setFeedEvents] = useState<RunnerFeedEvent[]>([]);
  const [dncSkippedCount, setDncSkippedCount] = useState(0);
  const [resumeNonce, setResumeNonce] = useState(0);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const controllerRef = useRef<SipOutboundController | null>(null);
  const heldLockPhoneRef = useRef<string | null>(null);
  const isCallingNowRef = useRef(false);

  // Latest state refs so async loop always sees live Firestore values
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const campaignRef = useRef(campaign);
  campaignRef.current = campaign;
  const sipRef = useRef(sipSettings);
  sipRef.current = sipSettings;
  const locksRef = useRef(activeLocks);
  locksRef.current = activeLocks;
  const webhookRef = useRef(webhookSettings);
  webhookRef.current = webhookSettings;
  const balanceRef = useRef(tenant.minutesBalance ?? 0);
  balanceRef.current = tenant.minutesBalance ?? 0;
  const dncRef = useRef<Set<string>>(new Set(doNotCallPhones ?? []));
  useEffect(() => {
    if (doNotCallPhones) {
      dncRef.current = new Set(doNotCallPhones);
    }
  }, [doNotCallPhones]);

  // Control flags
  const pauseRequestedRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const unmountedRef = useRef(false);
  const skippedPhonesThisPassRef = useRef<Set<string>>(new Set());

  const pushFeed = (event: Omit<RunnerFeedEvent, 'id'>) => {
    setFeedEvents((prev) => [
      { ...event, id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` },
      ...prev.slice(0, 14),
    ]);
  };

  const effectiveAbuse = useMemo(
    () => normalizeAbuseSettings(tenant.abuseSettings),
    [tenant.abuseSettings],
  );
  const maxCallDurationSeconds = useMemo(
    () => resolveEffectiveDurationCapSeconds(effectiveAbuse.maxCallDurationMinutes),
    [effectiveAbuse.maxCallDurationMinutes],
  );
  const todayMinutesUsedRef = useRef(0);
  const maxDurationHangupTriggeredRef = useRef(false);

  // Live duration ticker while connected in a call
  const isLiveConnected =
    dialPhase === 'connected_staff' ||
    dialPhase === 'connecting_ai' ||
    dialPhase === 'connected_ai' ||
    dialPhase === 'supervisor_takeover';

  useEffect(() => {
    if (!isLiveConnected) {
      maxDurationHangupTriggeredRef.current = false;
      return;
    }
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isLiveConnected]);

  useEffect(() => {
    if (
      !isLiveConnected ||
      !maxCallDurationSeconds ||
      elapsedSeconds < maxCallDurationSeconds ||
      maxDurationHangupTriggeredRef.current
    ) {
      return;
    }
    maxDurationHangupTriggeredRef.current = true;
    setStatusNotice(
      `সর্বোচ্চ কল সীমা (${toBanglaNumber(effectiveAbuse.maxCallDurationMinutes)} মিনিট) পূর্ণ হওয়ায় কল শেষ করা হচ্ছে...`,
    );
    void controllerRef.current?.hangup();
  }, [
    effectiveAbuse.maxCallDurationMinutes,
    elapsedSeconds,
    isLiveConnected,
    maxCallDurationSeconds,
  ]);

  // Clean shutdown on unmount / tab close
  useEffect(() => {
    unmountedRef.current = false;
    const cleanupOnLeave = () => {
      stopRequestedRef.current = true;
      controllerRef.current?.disposeImmediately();
      if (heldLockPhoneRef.current && tenantId && myUid) {
        const phone = heldLockPhoneRef.current;
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, phone, myUid, true).catch(() => undefined);
      }
    };

    window.addEventListener('beforeunload', cleanupOnLeave);
    window.addEventListener('pagehide', cleanupOnLeave);

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('beforeunload', cleanupOnLeave);
      window.removeEventListener('pagehide', cleanupOnLeave);
      cleanupOnLeave();
    };
  }, [myUid, tenantId]);

  const sleepInterruptible = async (ms: number): Promise<boolean> => {
    const endAt = Date.now() + ms;
    while (Date.now() < endAt) {
      if (unmountedRef.current || stopRequestedRef.current || pauseRequestedRef.current) {
        return false;
      }
      await new Promise((r) => window.setTimeout(r, 350));
    }
    return true;
  };

  // Main sequential supervised campaign runner loop
  useEffect(() => {
    let cancelled = false;

    const runQueueLoop = async () => {
      pauseRequestedRef.current = false;
      stopRequestedRef.current = false;
      skippedPhonesThisPassRef.current.clear();
      setDncSkippedCount(0);

      try {
        const [latestDnc, recentSnap] = await Promise.all([
          fetchDoNotCallPhoneSet(db, tenantId),
          getDocs(
            query(
              collection(db, 'tenants', tenantId, 'calls'),
              orderBy('startedAt', 'desc'),
              limit(100),
            ),
          ),
        ]);
        dncRef.current = latestDnc;
        const recentRecords: TenantCallRecord[] = recentSnap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            tenantId,
            source: 'campaign',
            direction: 'outbound',
            status: 'completed',
            startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
            endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
            durationSeconds:
              typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
            minutesUsed: typeof data.minutesUsed === 'number' ? data.minutesUsed : 0,
            transcript: '',
            summary: '',
            unanswered: [],
          };
        });
        todayMinutesUsedRef.current = computeTodayMinutesUsed(recentRecords);
      } catch {
        // Keep prop snapshot if network read fails temporarily
      }

      await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', campaignRef.current.id), {
        status: 'running',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);

      while (!cancelled && !unmountedRef.current) {
        if (stopRequestedRef.current) {
          setRunnerState('stopped');
          setStatusNotice('ক্যাম্পেইন বন্ধ করা হয়েছে');
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', campaignRef.current.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        if (pauseRequestedRef.current) {
          setRunnerState('paused');
          setStatusNotice('ক্যাম্পেইন বিরতিতে আছে — যেকোনো সময় আবার শুরু করতে পারেন');
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', campaignRef.current.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        const currCampaign = campaignRef.current;
        const currSip = sipRef.current;

        // 1. Consent guardrail
        if (!currCampaign.consentChecked) {
          setRunnerState('paused');
          setStatusNotice('সম্মতি নিশ্চিত করা নেই — ক্যাম্পেইন চালানো যাবে না');
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        // 2. 096 SIP + Worker + Widget checks
        const sipCheck = isSipSoftphoneReady(currSip);
        if (!sipCheck.ready || !currSip) {
          setRunnerState('paused');
          setStatusNotice(sipCheck.ready ? '096 সংযোগ নেই' : sipCheck.reason);
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        if (!workerUrl || !tenant.widgetKey) {
          setRunnerState('paused');
          setStatusNotice('AI ভয়েস সার্ভিস বা ওয়েবসাইট উইজেট চালু নেই — নাম্বার ট্যাব দেখুন।');
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        // 3. Minute balance & daily minute cap check
        if (balanceRef.current <= 0) {
          setRunnerState('paused');
          setStatusNotice('মিনিট ব্যালান্স শেষ — বিলিং থেকে মিনিট যোগ করে আবার শুরু করুন।');
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        if (
          effectiveAbuse.dailyMinuteCap > 0 &&
          todayMinutesUsedRef.current >= effectiveAbuse.dailyMinuteCap
        ) {
          setRunnerState('paused');
          setStatusNotice(
            `আজকের দৈনিক মিনিট সীমা (${toBanglaNumber(effectiveAbuse.dailyMinuteCap)} মিনিট) পূর্ণ হয়েছে।`,
          );
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        // 4. Calling window check (e.g. 09:00–21:00)
        const nowDate = new Date();
        const windowStatus = isWithinCallingWindow(
          currCampaign.windowStart,
          currCampaign.windowEnd,
          nowDate,
        );
        if (!windowStatus.allowed) {
          setRunnerState('waiting_window');
          setStatusNotice(
            `এখন কলিং সময়ের বাইরে (${currCampaign.windowStart}–${currCampaign.windowEnd}) — ${windowStatus.nextResumeLabel} টায় আবার শুরু হবে`,
          );
          const ok = await sleepInterruptible(12_000);
          if (!ok) continue;
          continue;
        }

        // 5. Daily call limit check
        const todayKey = getLocalDateKey(nowDate);
        const attemptsToday = getEffectiveDailyAttemptCount(currCampaign, todayKey);
        if (attemptsToday >= currCampaign.dailyLimit) {
          setRunnerState('paused');
          setStatusNotice(
            `আজকের দৈনিক কল সীমা (${toBanglaNumber(currCampaign.dailyLimit)}টি) পূর্ণ হয়েছে — আগামীকাল আবার শুরু করতে পারবেন।`,
          );
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        // 6. Pick next eligible customer item (excluding skipped locked numbers from this pass)
        const candidateQueue = queueRef.current.filter(
          (item) => !skippedPhonesThisPassRef.current.has(item.phone),
        );
        const nextItem = pickNextEligibleQueueItem(
          candidateQueue,
          currCampaign.maxAttempts,
          Date.now(),
        );

        if (!nextItem) {
          // Check if anything else in full queue is pending or waiting retry
          const anyPendingOrRetryable = queueRef.current.some((it) => {
            if (it.status === 'pending') return true;
            if (
              (it.status === 'no-answer' || it.status === 'busy') &&
              it.attempts < currCampaign.maxAttempts
            ) {
              return true;
            }
            return false;
          });

          if (!anyPendingOrRetryable) {
            setRunnerState('completed');
            setStatusNotice('ক্যাম্পেইনের সব কল সম্পন্ন হয়েছে');
            await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
              status: 'completed',
              updatedAt: serverTimestamp(),
            }).catch(() => undefined);
            return;
          }

          // Only items waiting for retryGapHours OR locked by staff
          const waitingRetries = queueRef.current
            .filter(
              (it) =>
                (it.status === 'no-answer' || it.status === 'busy') &&
                it.attempts < currCampaign.maxAttempts,
            )
            .map((it) => getQueueTimestampMs(it.nextRetryAt))
            .filter((ms) => ms > Date.now())
            .sort((a, b) => a - b);

          setRunnerState('paused');
          if (waitingRetries.length > 0) {
            const nextMin = Math.max(1, Math.ceil((waitingRetries[0] - Date.now()) / 60_000));
            setStatusNotice(
              `বাকি কাস্টমারদের রিট্রাই গ্যাপ (${toBanglaNumber(nextMin)} মিনিট বাকি) শেষে আবার শুরু করুন।`,
            );
          } else {
            setStatusNotice(
              'চলমান কলগুলোর নাম্বারে বর্তমানে স্টাফ কথা বলছেন — একটু পরে আবার শুরু করুন।',
            );
          }
          await updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            status: 'paused',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
          return;
        }

        // 6b. Pre-dial Do-Not-Call (DNC) & Blocked Phone guardrail
        if (
          dncRef.current.has(nextItem.phone) ||
          isPhoneBlocked(nextItem.phone, effectiveAbuse.blockedPhones)
        ) {
          skippedPhonesThisPassRef.current.add(nextItem.phone);
          setDncSkippedCount((c) => c + 1);
          await updateDoc(
            doc(
              db,
              'tenants',
              tenantId,
              'campaigns',
              currCampaign.id,
              'queue',
              nextItem.id,
            ),
            {
              status: 'done',
              outcomeNote: 'কল করবেন না / ব্লক তালিকাভুক্ত — বাদ দেওয়া হয়েছে',
              updatedAt: serverTimestamp(),
            },
          ).catch(() => undefined);
          pushFeed({
            name: nextItem.name,
            phone: nextItem.phone,
            orderId: nextItem.orderId,
            outcomeLabel: 'ব্লক / কল করবেন না — বাদ',
            tone: 'warn',
            detail: 'ব্লক বা কল-নিষেধ তালিকায় যুক্ত আছে',
          });
          continue;
        }

        // 7. SIP channel capacity check
        const chCap = checkChannelCapacity(
          locksRef.current,
          currSip.channelCount,
          myUid,
          nextItem.phone,
        );
        if (!chCap.available) {
          setRunnerState('waiting_channel');
          setStatusNotice(
            `সবগুলো SIP চ্যানেল ব্যস্ত (${toBanglaNumber(chCap.activeCount)}/${toBanglaNumber(chCap.maxChannels)}) — চ্যানেল খালি হলেই কল যাবে`,
          );
          const ok = await sleepInterruptible(5000);
          if (!ok) continue;
          continue;
        }

        // 8. Outbound phone lock check — if staff talking, skip cleanly to next item
        let lockClaimed = false;
        try {
          const lockRes = await claimOutboundLockTx(
            db,
            tenantId,
            nextItem.phone,
            myUid,
            myName,
            'ai',
          );
          if (!lockRes.ok) {
            skippedPhonesThisPassRef.current.add(nextItem.phone);
            pushFeed({
              name: nextItem.name,
              phone: nextItem.phone,
              orderId: nextItem.orderId,
              outcomeLabel: 'স্কিপ করা হয়েছে',
              tone: 'warn',
              detail: `${lockRes.lockedByName} এই নাম্বারে কথা বলছেন`,
            });
            continue;
          }
          lockClaimed = true;
          heldLockPhoneRef.current = nextItem.phone;
        } catch (err) {
          console.warn('Lock claim error during campaign:', err);
          setRunnerState('paused');
          setStatusNotice('আউটবাউন্ড কল লক নেওয়া যায়নি — পুনরায় চেষ্টা করুন।');
          return;
        }

        // 9. Dial this customer one by one
        setRunnerState('running');
        setActiveItem(nextItem);
        setElapsedSeconds(0);
        setTranscript([]);
        setLevels({ customer: 0, ai: 0 });
        setDialPhase('registering');
        setStatusNotice(`${nextItem.name}-কে কল করা হচ্ছে...`);
        isCallingNowRef.current = true;

        const callStartedMs = Date.now();
        await Promise.all([
          updateDoc(
            doc(
              db,
              'tenants',
              tenantId,
              'campaigns',
              currCampaign.id,
              'queue',
              nextItem.id,
            ),
            {
              status: 'calling',
              lastAttemptAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          ).catch(() => undefined),
          updateDoc(doc(db, 'tenants', tenantId, 'campaigns', currCampaign.id), {
            callsAttemptedToday: attemptsToday + 1,
            lastRunDateKey: todayKey,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined),
        ]);

        const payload = await executeSingleCampaignCall(
          nextItem,
          currCampaign,
          currSip,
        );

        isCallingNowRef.current = false;
        const usedMin =
          typeof payload.workerEndResponse?.minutesUsed === 'number' &&
          payload.workerEndResponse.minutesUsed > 0
            ? payload.workerEndResponse.minutesUsed
            : payload.durationSeconds > 0
              ? Math.ceil(payload.durationSeconds / 60)
              : 0;
        todayMinutesUsedRef.current += usedMin;

        // Release outbound phone lock
        if (lockClaimed) {
          heldLockPhoneRef.current = null;
          await releaseOutboundLockTx(db, tenantId, nextItem.phone, myUid, true).catch(
            () => undefined,
          );
        }

        // Compute queue outcome & retry schedule
        let finalQueueStatus: CampaignQueueStatus = 'done';
        let finalNote: string | null = null;
        let nextRetryTs: Timestamp | null = null;
        let newAttempts = nextItem.attempts + 1;

        if (payload.status === 'no-answer' || payload.status === 'busy' || payload.status === 'failed') {
          const retryPlan = computeRetrySchedule(
            nextItem.attempts,
            currCampaign.maxAttempts,
            currCampaign.retryGapHours,
            payload.status,
          );
          finalQueueStatus = retryPlan.nextStatus;
          newAttempts = retryPlan.attempts;
          nextRetryTs = retryPlan.nextRetryAtMs
            ? Timestamp.fromMillis(retryPlan.nextRetryAtMs)
            : null;
          finalNote =
            payload.reasonMessage ||
            (retryPlan.exhausted ? 'সর্বোচ্চ চেষ্টা শেষ' : null);
        } else if (payload.recordedOutcome) {
          finalQueueStatus = payload.recordedOutcome.outcome;
          const parts = [
            payload.recordedOutcome.callbackTime
              ? `সময়: ${payload.recordedOutcome.callbackTime}`
              : '',
            payload.recordedOutcome.note || '',
          ].filter(Boolean);
          finalNote = parts.join(' · ') || null;
        } else {
          // Completed call without explicit outcome tool call: mark 'done' for human review, never guess confirmed
          finalQueueStatus = 'done';
          finalNote = 'ফলাফল স্পষ্ট নয় — স্টাফ দেখুন';
        }

        // Persist call log in tenants/{tenantId}/calls/{sessionId}
        const callDocId = await persistCampaignCallRecord({
          item: nextItem,
          campaign: currCampaign,
          startedMs: callStartedMs,
          payload,
          outcome: finalQueueStatus,
        });

        await syncCustomerFromCall(db, tenantId, {
          callId: callDocId || `camp_${callStartedMs}`,
          customerPhone: nextItem.phone,
          customerName: nextItem.name,
          status: payload.status,
          outcome: finalQueueStatus,
          orderValueBdt: nextItem.amount || null,
          summary:
            finalNote ||
            `${currCampaign.name}${nextItem.orderId ? ` · #${nextItem.orderId}` : ''}`,
          channel: 'campaign',
          source: 'campaign',
        }).catch(() => undefined);

        // Sync confirmed / cancelled / reschedule result back to the matching tenant order
        let orderSyncDetail = '';
        if (
          nextItem.orderId?.trim() &&
          (finalQueueStatus === 'confirmed' ||
            finalQueueStatus === 'cancelled' ||
            finalQueueStatus === 'callback')
        ) {
          try {
            const ordSnap = await getDocs(
              query(
                collection(db, 'tenants', tenantId, 'orders'),
                where('orderNumber', '==', nextItem.orderId.trim()),
                limit(1),
              ),
            );
            if (!ordSnap.empty) {
              const ordDoc = ordSnap.docs[0];
              const existingData = ordDoc.data() as Record<string, unknown>;
              const prevNote =
                typeof existingData.note === 'string' ? existingData.note.trim() : '';
              const outcomeTag =
                finalQueueStatus === 'confirmed'
                  ? 'AI কল কনফার্ম'
                  : finalQueueStatus === 'cancelled'
                    ? 'AI কল বাতিল'
                    : 'AI কল রিশিডিউল/কলব্যাক';
              const appended = finalNote ? `${outcomeTag}: ${finalNote}` : outcomeTag;
              const nextNote = [prevNote, appended].filter(Boolean).join(' | ').slice(0, 500);
              const nextStatus =
                finalQueueStatus === 'confirmed'
                  ? 'confirmed'
                  : finalQueueStatus === 'cancelled'
                    ? 'cancelled'
                    : typeof existingData.status === 'string'
                      ? existingData.status
                      : 'new';
              await updateDoc(doc(db, 'tenants', tenantId, 'orders', ordDoc.id), {
                status: nextStatus,
                note: nextNote,
                ...(callDocId ? { callId: callDocId } : {}),
                updatedAt: serverTimestamp(),
              });
              orderSyncDetail = `অর্ডার #${nextItem.orderId.trim()} আপডেট হয়েছে`;
            }
          } catch (err) {
            console.warn('Could not sync AI call outcome to order:', err);
          }
        }

        // Create callback ticket in লাইভ কল -> কলব্যাক if customer asked for callback
        if (finalQueueStatus === 'callback') {
          const cbId = `cb_${callStartedMs}_${Math.random().toString(36).slice(2, 7)}`;
          await setDoc(doc(db, 'tenants', tenantId, 'callbacks', cbId), {
            customerName: nextItem.name,
            customerPhone: nextItem.phone,
            reason:
              finalNote ||
              `${currCampaign.name} (${nextItem.orderId || 'অর্ডার'}) — কলব্যাক চেয়েছেন`,
            status: 'pending',
            createdAt: serverTimestamp(),
          }).catch((err) => console.warn('Could not create callback ticket:', err));
        }

        // Fire optional result webhook with retry once
        let webhookStatus: 'success' | 'failed' | null = null;
        let webhookCode: number | null = null;
        let webhookError: string | null = null;

        const wh = webhookRef.current;
        if (wh && wh.callbackUrl?.trim()) {
          const whResult = await postCampaignWebhookWithRetry(
            wh.callbackUrl,
            wh.secretValue || '',
            {
              campaignId: currCampaign.id,
              orderId: nextItem.orderId || '',
              phone: nextItem.phone,
              outcome: finalQueueStatus,
              attempts: newAttempts,
              callId: callDocId,
              at: new Date().toISOString(),
            },
          );
          webhookStatus = whResult.ok ? 'success' : 'failed';
          webhookCode = whResult.statusCode;
          webhookError = whResult.error;

          await updateDoc(doc(db, 'tenants', tenantId, 'private', 'campaignWebhook'), {
            lastStatus: webhookStatus,
            lastCode: webhookCode,
            lastError: webhookError,
            lastTestedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }

        // Update queue item with final status & linked callId
        await updateDoc(
          doc(
            db,
            'tenants',
            tenantId,
            'campaigns',
            currCampaign.id,
            'queue',
            nextItem.id,
          ),
          {
            status: finalQueueStatus,
            attempts: newAttempts,
            nextRetryAt: nextRetryTs,
            outcomeNote: finalNote,
            callId: callDocId,
            ...(webhookStatus
              ? {
                  webhookStatus,
                  webhookCode,
                  webhookError,
                }
              : {}),
            updatedAt: serverTimestamp(),
          },
        ).catch((err) => console.warn('Could not update queue item:', err));

        const statusMeta = getQueueStatusMeta(finalQueueStatus);
        pushFeed({
          name: nextItem.name,
          phone: nextItem.phone,
          orderId: nextItem.orderId,
          outcomeLabel: statusMeta.label,
          tone:
            finalQueueStatus === 'confirmed'
              ? 'ok'
              : finalQueueStatus === 'cancelled' || finalQueueStatus === 'failed'
                ? 'bad'
                : 'warn',
          detail: [finalNote, orderSyncDetail].filter(Boolean).join(' · ') || undefined,
        });

        setActiveItem(null);
        setDialPhase('idle');
        setPendingPauseAfterCall(false);
        setPendingStopAfterCall(false);

        // Cooldown gap before next outbound SIP registration
        const ok = await sleepInterruptible(1800);
        if (!ok) continue;
      }
    };

    void runQueueLoop();

    return () => {
      cancelled = true;
    };
  }, [resumeNonce]); // intentionally keyed by explicit start / resume cycles

  const executeSingleCampaignCall = (
    item: CampaignQueueItemRecord,
    currCampaign: CampaignRecord,
    currSip: SipSettingsRecord,
  ): Promise<OutboundCallFinishPayload> => {
    return new Promise<OutboundCallFinishPayload>((resolve) => {
      const controller = new SipOutboundController({
        onPhaseChange: (nextPhase) => {
          setDialPhase(nextPhase);
        },
        onTranscriptUpdate: (entries) => {
          setTranscript(entries);
        },
        onAudioLevels: (nextLevels) => {
          setLevels(nextLevels);
        },
        onHandoffTriggered: (reason) => {
          setStatusNotice(reason);
        },
        onFinished: (payload) => {
          controllerRef.current = null;
          setLevels({ customer: 0, ai: 0 });
          resolve(payload);
        },
      });

      controllerRef.current = controller;
      void controller
        .start({
          mode: 'ai',
          sip: currSip,
          targetPhone: item.phone,
          customerName: item.name,
          callPurpose: getCampaignTypeLabel(currCampaign.type),
          extraInstruction: currCampaign.instruction,
          campaignContext: {
            campaignId: currCampaign.id,
            campaignName: currCampaign.name,
            businessName: tenant.businessName,
            orderId: item.orderId || undefined,
            amount: item.amount || undefined,
            type: currCampaign.type,
          },
          workerUrl,
          widgetKey: tenant.widgetKey,
          remoteAudioElement: remoteAudioRef.current,
        })
        .catch((err) => {
          controllerRef.current = null;
          resolve({
            status: 'failed',
            durationSeconds: 0,
            aiDurationSeconds: 0,
            transcript: '',
            workerSessionId: null,
            workerEndResponse: null,
            recordedOutcome: null,
            reasonMessage:
              err instanceof Error ? err.message : 'কল সংযোগ ব্যর্থ হয়েছে',
          });
        });
    });
  };

  const persistCampaignCallRecord = async (params: {
    item: CampaignQueueItemRecord;
    campaign: CampaignRecord;
    startedMs: number;
    payload: OutboundCallFinishPayload;
    outcome: CampaignQueueStatus;
  }): Promise<string | null> => {
    const { item, campaign: camp, startedMs, payload, outcome } = params;
    if (!tenantId || !myUid) return null;
    const startedTs = Timestamp.fromDate(new Date(startedMs));
    const purpose = getCampaignTypeLabel(camp.type);

    try {
      if (payload.workerSessionId) {
        const ref = doc(db, 'tenants', tenantId, 'calls', payload.workerSessionId);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          await updateDoc(ref, {
            source: 'campaign',
            direction: 'outbound',
            customerPhone: item.phone,
            customerName: item.name,
            staffName: myName,
            staffExtension: myExtension,
            staffUid: myUid,
            callPurpose: purpose,
            campaignId: camp.id,
            campaignName: camp.name,
            orderId: item.orderId || null,
            outcome,
            status: payload.status,
          });
          return payload.workerSessionId;
        }

        await setDoc(ref, {
          tenantId,
          source: 'campaign',
          direction: 'outbound',
          status: payload.status,
          durationSeconds: payload.durationSeconds,
          minutesUsed: payload.workerEndResponse?.minutesUsed ?? 0,
          customerPhone: item.phone,
          customerName: item.name,
          staffName: myName,
          staffExtension: myExtension,
          staffUid: myUid,
          callPurpose: purpose,
          campaignId: camp.id,
          campaignName: camp.name,
          orderId: item.orderId || null,
          outcome,
          transcript: payload.transcript,
          summary: `${camp.name}${item.orderId ? ` · #${item.orderId}` : ''} · ${getQueueStatusMeta(outcome).label}`,
          startedAt: startedTs,
          endedAt: serverTimestamp(),
        });
        return payload.workerSessionId;
      }

      const callId = `camp_${startedMs}_${Math.random().toString(36).slice(2, 7)}`;
      await setDoc(doc(db, 'tenants', tenantId, 'calls', callId), {
        tenantId,
        source: 'campaign',
        direction: 'outbound',
        status: payload.status,
        durationSeconds: payload.durationSeconds,
        minutesUsed: 0,
        customerPhone: item.phone,
        customerName: item.name,
        staffName: myName,
        staffExtension: myExtension,
        staffUid: myUid,
        callPurpose: purpose,
        campaignId: camp.id,
        campaignName: camp.name,
        orderId: item.orderId || null,
        outcome,
        transcript: payload.transcript,
        summary: `${camp.name}${item.orderId ? ` · #${item.orderId}` : ''}`,
        startedAt: startedTs,
        endedAt: serverTimestamp(),
      });
      return callId;
    } catch (err) {
      console.warn('Could not save campaign call record:', err);
      return null;
    }
  };

  const handlePauseClick = () => {
    pauseRequestedRef.current = true;
    if (isCallingNowRef.current) {
      setPendingPauseAfterCall(true);
      setStatusNotice('চলমান কল শেষ হলে ক্যাম্পেইন বিরতি নেবে...');
    } else {
      setRunnerState('paused');
    }
  };

  const handleResumeClick = () => {
    setPendingPauseAfterCall(false);
    setPendingStopAfterCall(false);
    setRunnerState('running');
    setStatusNotice('ক্যাম্পেইন আবার শুরু হচ্ছে...');
    setResumeNonce((n) => n + 1);
  };

  const handleStopClick = () => {
    stopRequestedRef.current = true;
    if (isCallingNowRef.current) {
      setPendingStopAfterCall(true);
      setStatusNotice('চলমান কল শেষ করে ক্যাম্পেইন থামবে...');
    } else {
      setRunnerState('stopped');
    }
  };

  const handleSupervisorTakeover = async () => {
    await controllerRef.current?.handoffToSupervisor('আপনি কলটির দায়িত্ব নিয়েছেন');
  };

  const handleHangupCurrent = async () => {
    await controllerRef.current?.hangup();
  };

  const metrics = useMemo(() => countQueueMetrics(queue), [queue]);
  const completedCount =
    metrics.confirmed + metrics.cancelled + metrics.callback + metrics.failed + metrics.done;

  const lastCustomerLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'customer') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const lastAiLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'ai') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const phaseLabel = useMemo(() => {
    switch (dialPhase) {
      case 'registering':
        return 'SIP লাইন প্রস্তুত হচ্ছে...';
      case 'ringing':
        return 'কাস্টমারের ফোনে রিং হচ্ছে...';
      case 'connecting_ai':
        return `${siteName} AI সংযুক্ত হচ্ছে...`;
      case 'connected_ai':
        return 'AI কথা বলছে';
      case 'supervisor_takeover':
        return 'আপনি কলটি নিয়েছেন';
      case 'ending':
        return 'কল শেষ হচ্ছে...';
      default:
        return statusNotice;
    }
  }, [dialPhase, siteName, statusNotice]);

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Back / Campaign Progress Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => {
            if (isCallingNowRef.current) {
              handleStopClick();
              return;
            }
            onExitStage();
          }}
          className="inline-flex items-center gap-2 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 px-4 py-2 text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} />
          <span>{isCallingNowRef.current ? 'কল শেষ করে ফিরে যান' : 'ক্যাম্পেইনে ফিরুন'}</span>
        </button>

        <div className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
          সম্পন্ন: {toBanglaNumber(completedCount)} / {toBanglaNumber(metrics.total)} · বাকি:{' '}
          {toBanglaNumber(metrics.pending + metrics.unreachable)}
        </div>
      </div>

      {/* DARK SUPERVISED RUNNER STAGE */}
      <section className="relative overflow-hidden rounded-[26px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/14 px-4 py-6 sm:px-8 sm:py-8 shadow-[0_28px_72px_-20px_rgba(6,35,30,0.88)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 55% at 50% 20%, rgba(14, 107, 92, 0.38) 0%, rgba(6, 35, 30, 0.96) 76%)',
          }}
        />

        <div className="relative z-10 flex flex-col items-center text-center space-y-5">
          {/* Mandatory Honest Supervised Tab Notice */}
          <div className="w-full max-w-xl rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/14 px-4 py-2.5 flex items-center justify-center gap-2 text-xs font-semibold text-[#FFE5A8]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#E9A426]" strokeWidth={2} />
            <span>
              কল চলাকালীন এই ব্রাউজার ট্যাব খোলা রাখতে হবে — আনঅ্যাটেন্ডেড অটো-কলিং নয়
            </span>
          </div>

          {dncSkippedCount > 0 && (
            <div className="w-full max-w-xl rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/16 px-4 py-2 flex items-center justify-center gap-2 text-xs font-semibold text-[#FFB09A]">
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>
                {toBanglaNumber(dncSkippedCount)}টি নাম্বার "কল করবেন না" তালিকায় থাকায় কল বাদ দেওয়া হয়েছে
              </span>
            </div>
          )}

          {/* Campaign Name & Phase */}
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#6EE7C8]">{campaign.name}</p>
            {activeItem ? (
              <>
                <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
                  {activeItem.name}
                </h2>
                <p className="font-mono text-sm sm:text-base text-[#E9A426] xona-digits">
                  {activeItem.phone}
                  {activeItem.orderId ? ` · #${activeItem.orderId}` : ''}
                  {activeItem.amount > 0 ? ` · ৳${toBanglaNumber(activeItem.amount)}` : ''}
                </p>
              </>
            ) : (
              <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0]">
                {runnerState === 'completed'
                  ? 'ক্যাম্পেইন সম্পন্ন হয়েছে'
                  : runnerState === 'waiting_window'
                    ? 'কলিং সময়ের অপেক্ষায়'
                    : runnerState === 'paused'
                      ? 'ক্যাম্পেইন বিরতিতে আছে'
                      : runnerState === 'stopped'
                        ? 'ক্যাম্পেইন বন্ধ করা হয়েছে'
                        : 'পরবর্তী কলের প্রস্তুতি চলছে'}
              </h2>
            )}
            <p className="text-xs sm:text-sm font-medium text-[#FFE5A8]">{phaseLabel}</p>
          </div>

          <VoiceOrb
            size="stage"
            mode={isLiveConnected ? 'active' : 'silent'}
            showWaveform={false}
          />

          {/* Timer & Audio Waveform */}
          {activeItem && (
            <div className="space-y-2.5">
              <p className="font-mono text-2xl font-bold text-[#FAF6F0] tabular-nums">
                {formatCallDuration(elapsedSeconds)}
              </p>

              {isLiveConnected && (
                <div className="flex items-center justify-center gap-1.5 h-7" aria-hidden="true">
                  {WAVE_WEIGHTS.map((w, idx) => {
                    const activeAmp = Math.max(levels.ai, levels.customer);
                    const heightPx = Math.max(5, Math.round(5 + activeAmp * w * 22));
                    return (
                      <span
                        key={idx}
                        className="w-1.5 rounded-full bg-[#E9A426] transition-all duration-100"
                        style={{ height: `${heightPx}px` }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Live Captions */}
          {activeItem && (lastCustomerLine || lastAiLine) && (
            <div className="w-full max-w-lg rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/78 p-4 text-left space-y-2">
              {lastCustomerLine && (
                <p className="text-xs sm:text-sm">
                  <span className="font-bold text-[#6EE7C8]">কাস্টমার: </span>
                  <span className="text-[#FAF6F0]">{lastCustomerLine}</span>
                </p>
              )}
              {lastAiLine && (
                <p className="text-xs sm:text-sm">
                  <span className="font-bold text-[#E9A426]">AI: </span>
                  <span className="text-[#FAF6F0]/92">{lastAiLine}</span>
                </p>
              )}
            </div>
          )}

          {/* Thumb-Sized Runner Controls (360px ready) */}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1 w-full">
            {(dialPhase === 'connecting_ai' || dialPhase === 'connected_ai') && (
              <button
                type="button"
                onClick={() => void handleSupervisorTakeover()}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full bg-[#E9A426] text-[#06231E] px-5 py-2.5 text-sm font-extrabold shadow-lg hover:brightness-105 cursor-pointer"
              >
                <PhoneForwarded className="h-4 w-4" strokeWidth={2.2} />
                <span>আমি কলটি নিচ্ছি</span>
              </button>
            )}

            {activeItem && dialPhase !== 'idle' && dialPhase !== 'ended' && (
              <button
                type="button"
                onClick={() => void handleHangupCurrent()}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full border border-[#E4572E]/60 bg-[#E4572E]/18 text-[#FFB09A] px-5 py-2.5 text-sm font-bold hover:bg-[#E4572E]/30 cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" strokeWidth={2.1} />
                <span>এই কল কাটুন</span>
              </button>
            )}

            {runnerState === 'running' ||
            runnerState === 'waiting_window' ||
            runnerState === 'waiting_channel' ? (
              <button
                type="button"
                disabled={pendingPauseAfterCall || pendingStopAfterCall}
                onClick={handlePauseClick}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full border border-[#FAF6F0]/25 bg-[#0A2E27] text-[#FAF6F0] px-5 py-2.5 text-sm font-bold hover:border-[#E9A426] cursor-pointer disabled:opacity-50"
              >
                {pendingPauseAfterCall ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                ) : (
                  <Pause className="h-4 w-4" strokeWidth={2} />
                )}
                <span>{pendingPauseAfterCall ? 'বিরতি নিচ্ছে...' : 'বিরতি'}</span>
              </button>
            ) : runnerState === 'paused' ? (
              <button
                type="button"
                onClick={handleResumeClick}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full bg-[#2FBF71] text-[#06231E] px-6 py-2.5 text-sm font-extrabold hover:brightness-105 cursor-pointer"
              >
                <Play className="h-4 w-4" strokeWidth={2.2} />
                <span>আবার শুরু</span>
              </button>
            ) : null}

            {runnerState !== 'stopped' && runnerState !== 'completed' && (
              <button
                type="button"
                disabled={pendingStopAfterCall}
                onClick={handleStopClick}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2.5 text-sm font-bold shadow-lg hover:brightness-110 cursor-pointer disabled:opacity-55"
              >
                <Square className="h-4 w-4" strokeWidth={2.2} />
                <span>{pendingStopAfterCall ? 'কল শেষ করে থামবে...' : 'বন্ধ করুন'}</span>
              </button>
            )}

            {(runnerState === 'stopped' || runnerState === 'completed') && (
              <button
                type="button"
                onClick={onExitStage}
                className="min-h-[48px] xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
              >
                <span>ফলাফল দেখুন</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* LIVE OUTCOME FEED */}
      {feedEvents.length > 0 && (
        <section className="xona-glass p-4 sm:p-5 space-y-3">
          <h3 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
            লাইভ কল ফলাফল ফিড
          </h3>
          <div className="space-y-2">
            {feedEvents.map((evt) => (
              <div
                key={evt.id}
                className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {evt.tone === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={2} />
                  ) : evt.tone === 'bad' ? (
                    <XCircle className="h-4 w-4 text-[#E4572E] shrink-0" strokeWidth={2} />
                  ) : (
                    <Clock className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={2} />
                  )}
                  <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                    {evt.name}
                  </span>
                  <span className="font-mono text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {evt.phone}
                  </span>
                  {evt.orderId && (
                    <span className="font-mono text-[#0E6B5C] dark:text-[#E9A426]">
                      #{evt.orderId}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    {evt.outcomeLabel}
                  </span>
                  {evt.detail && (
                    <span className="text-[#4C7169] dark:text-[#B9CFC9] truncate max-w-[220px]">
                      · {evt.detail}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
