import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  ExternalLink,
  Info,
  Settings,
  ShieldAlert,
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
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  buildWhatsAppAlertHref,
  evaluateOwnerAlerts,
  markAlertFired,
  resolveAlertSettings,
  shouldFireAlertWithCooldown,
} from '../../lib/alertsUtils';
import { formatBanglaDateTimeWithSeparator, parseDateValue } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import {
  toBanglaNumber,
  type CampaignRecord,
  type IncomingCallRecord,
  type StaffMemberRecord,
  type TenantAlertRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';

interface OwnerAlertsCenterProps {
  tenant: TenantRecord;
  staffList: StaffMemberRecord[];
  incomingCalls: IncomingCallRecord[];
  onNavigateTab: (tab: TenantTabId) => void;
}

export function OwnerAlertsCenter({
  tenant,
  staffList,
  incomingCalls,
  onNavigateTab,
}: OwnerAlertsCenterProps) {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<TenantAlertRecord[]>([]);
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  const [recentCalls, setRecentCalls] = useState<TenantCallRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [optimisticAckIds, setOptimisticAckIds] = useState<Set<string>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const [ackError, setAckError] = useState<string | null>(null);
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  const tenantId = tenant.tenantId;
  const alertCfg = useMemo(() => resolveAlertSettings(tenant.alertSettings), [tenant.alertSettings]);

  // Re-evaluate office-hours & time-window conditions every 60s
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to owner alerts log (persisted across reloads)
  useEffect(() => {
    setAlertsLoaded(false);
    const q = query(
      collection(db, 'tenants', tenantId, 'alerts'),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nextAlerts = snap.docs.map((d) => {
          const data = d.data() as Omit<TenantAlertRecord, 'id' | 'createdAtMs'>;
          const ms =
            data.createdAt && typeof data.createdAt.toMillis === 'function'
              ? data.createdAt.toMillis()
              : Date.now();
          return {
            id: d.id,
            ...data,
            createdAtMs: ms,
          };
        });
        setAlerts(nextAlerts);
        setAlertsLoaded(true);
        setOptimisticAckIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(prev);
          for (const a of nextAlerts) {
            if (a.acknowledged) next.delete(a.id);
          }
          return next;
        });
      },
      () => {
        setAlerts([]);
        setAlertsLoaded(true);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // Subscribe to recent calls (for 1-hour missed-call spike detection)
  useEffect(() => {
    const q = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(40),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setRecentCalls(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              tenantId,
              source: (data.source as string) || 'widget',
              status: (data.status as string) || 'completed',
              outcome: (data.outcome as string | null) ?? null,
              startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
              durationSeconds: Number(data.durationSeconds) || 0,
            };
          }),
        );
      },
      () => {
        setRecentCalls([]);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // Subscribe to campaigns (for campaign_finished alert)
  useEffect(() => {
    const q = query(
      collection(db, 'tenants', tenantId, 'campaigns'),
      orderBy('updatedAt', 'desc'),
      limit(15),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCampaigns(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CampaignRecord, 'id'>),
          })),
        );
      },
      () => {
        setCampaigns([]);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // Evaluate alert rules & trigger once per cooldown window (never before Firestore snapshot loads!)
  useEffect(() => {
    if (!alertCfg.enabled || !alertsLoaded) return;

    const candidates = evaluateOwnerAlerts({
      tenant,
      staffList,
      recentCalls,
      incomingCalls,
      campaigns,
      nowMs: nowTick,
    });

    if (candidates.length === 0) return;

    for (const cand of candidates) {
      if (inFlightKeysRef.current.has(cand.dedupeKey)) continue;

      // Never duplicate while an unread alert of the same type already exists
      const hasActiveUnread = alerts.some(
        (a) =>
          !a.acknowledged &&
          a.type === cand.type &&
          (cand.type !== 'campaign_finished' || a.title === cand.title),
      );
      if (hasActiveUnread) continue;

      // Check existing Firestore alerts (including acknowledged ones) within cooldown window
      const cooldownMs = alertCfg.cooldownMinutes * 60 * 1000;
      const recentlySaved = alerts.some(
        (a) =>
          a.type === cand.type &&
          (cand.type !== 'campaign_finished' || a.title === cand.title) &&
          nowTick - a.createdAtMs < cooldownMs,
      );
      if (recentlySaved) continue;

      if (!shouldFireAlertWithCooldown(tenantId, cand.dedupeKey, alertCfg.cooldownMinutes, nowTick)) {
        continue;
      }

      inFlightKeysRef.current.add(cand.dedupeKey);
      markAlertFired(tenantId, cand.dedupeKey, nowTick);

      void addDoc(collection(db, 'tenants', tenantId, 'alerts'), {
        tenantId,
        type: cand.type,
        title: cand.title.slice(0, 160),
        message: cand.message.slice(0, 600),
        severity: cand.severity,
        actionTab: cand.actionTab ?? null,
        actionLabel: cand.actionLabel ?? null,
        acknowledged: false,
        createdAt: serverTimestamp(),
      }).finally(() => {
        inFlightKeysRef.current.delete(cand.dedupeKey);
      });
    }
  }, [tenant, staffList, recentCalls, incomingCalls, campaigns, nowTick, alertCfg, alerts, alertsLoaded, tenantId]);

  const effectiveAlerts = useMemo(
    () =>
      alerts.map((a) =>
        optimisticAckIds.has(a.id) ? { ...a, acknowledged: true } : a,
      ),
    [alerts, optimisticAckIds],
  );

  // Collapse legacy duplicate alerts of the same type+title+ack state so users never see 8x identical rows
  const groupedAlerts = useMemo(() => {
    const groups: { primary: TenantAlertRecord; ids: string[]; count: number }[] = [];
    const keyMap = new Map<string, number>();

    for (const al of effectiveAlerts) {
      const groupKey = `${al.type}::${al.title}::${al.acknowledged ? 'ack' : 'unread'}`;
      const existingIdx = keyMap.get(groupKey);
      if (existingIdx !== undefined) {
        groups[existingIdx].ids.push(al.id);
        groups[existingIdx].count += 1;
      } else {
        keyMap.set(groupKey, groups.length);
        groups.push({ primary: al, ids: [al.id], count: 1 });
      }
    }
    return groups;
  }, [effectiveAlerts]);

  const unreadAlerts = useMemo(
    () => effectiveAlerts.filter((a) => !a.acknowledged),
    [effectiveAlerts],
  );

  const unreadGroupCount = useMemo(
    () => groupedAlerts.filter((g) => !g.primary.acknowledged).length,
    [groupedAlerts],
  );

  const handleAcknowledgeGroup = async (alertIds: string[]) => {
    if (alertIds.length === 0) return;
    setAckError(null);
    setOptimisticAckIds((prev) => {
      const next = new Set(prev);
      for (const id of alertIds) next.add(id);
      return next;
    });
    try {
      if (alertIds.length === 1) {
        await updateDoc(doc(db, 'tenants', tenantId, 'alerts', alertIds[0]), {
          acknowledged: true,
        });
      } else {
        const batch = writeBatch(db);
        for (const id of alertIds) {
          batch.update(doc(db, 'tenants', tenantId, 'alerts', id), {
            acknowledged: true,
          });
        }
        await batch.commit();
      }
    } catch {
      setOptimisticAckIds((prev) => {
        const next = new Set(prev);
        for (const id of alertIds) next.delete(id);
        return next;
      });
      setAckError('অ্যালার্ট পঠিত হিসেবে সংরক্ষণ করা যায়নি। পুনরায় চেষ্টা করুন।');
    }
  };

  const handleAcknowledgeAll = async () => {
    if (unreadAlerts.length === 0 || markingAll) return;
    setAckError(null);
    setMarkingAll(true);
    const targetIds = unreadAlerts.map((a) => a.id);
    setOptimisticAckIds((prev) => {
      const next = new Set(prev);
      for (const id of targetIds) next.add(id);
      return next;
    });
    try {
      const batch = writeBatch(db);
      for (const id of targetIds) {
        batch.update(doc(db, 'tenants', tenantId, 'alerts', id), {
          acknowledged: true,
        });
      }
      await batch.commit();
    } catch {
      setOptimisticAckIds((prev) => {
        const next = new Set(prev);
        for (const id of targetIds) next.delete(id);
        return next;
      });
      setAckError('সব অ্যালার্ট পঠিত করতে ব্যর্থ হয়েছে। পুনরায় চেষ্টা করুন।');
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="অ্যালার্ট নোটিফিকেশন"
        aria-expanded={open}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/85 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
      >
        <Bell className="h-4 w-4" strokeWidth={1.9} />
        {unreadGroupCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E4572E] px-1 text-[10px] font-bold text-white xona-digits">
            {unreadGroupCount > 9 ? '৯+' : toBanglaNumber(unreadGroupCount)}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.97 }}
              transition={{ duration: 0.16 }}
              className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-auto sm:mt-2.5 z-40 w-[calc(100vw-24px)] sm:w-96 max-h-[76vh] flex flex-col rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="px-4 py-3.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    অ্যালার্ট সেন্টার
                  </h3>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    কুলডাউন: {toBanglaNumber(alertCfg.cooldownMinutes)} মিনিট · অপঠিত{' '}
                    {toBanglaNumber(unreadGroupCount)}টি
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {unreadAlerts.length > 0 && (
                    <button
                      type="button"
                      disabled={markingAll}
                      onClick={() => void handleAcknowledgeAll()}
                      className="rounded-lg px-2 py-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer disabled:opacity-50"
                    >
                      {markingAll ? 'সেভ হচ্ছে...' : 'সব পঠিত'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onNavigateTab('settings');
                    }}
                    aria-label="অ্যালার্ট সেটিংস"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#E9A426] cursor-pointer"
                  >
                    <Settings className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="বন্ধ করুন"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#4C7169] dark:text-[#B9CFC9] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {ackError && (
                <div className="px-4 py-2 bg-[#E4572E]/12 border-b border-[#E4572E]/25 text-[11px] font-semibold text-[#A93111] dark:text-[#FCA58B] shrink-0">
                  {ackError}
                </div>
              )}

              {/* Alerts List — single clean scroll container */}
              <div className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                {groupedAlerts.length === 0 ? (
                  <div className="px-5 py-10 text-center space-y-1.5">
                    <CheckCircle2
                      className="mx-auto h-6 w-6 text-[#2FBF71]"
                      strokeWidth={1.8}
                    />
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      সব স্বাভাবিক আছে
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      মিসড-কল স্পাইক, লো ব্যালান্স, সব স্টাফ অফলাইন বা ক্যাম্পেইন শেষ হলে এখানে জানানো হবে।
                    </p>
                  </div>
                ) : (
                  groupedAlerts.map(({ primary: al, ids, count }) => {
                    const waHref = alertCfg.whatsappNumber
                      ? buildWhatsAppAlertHref(
                          alertCfg.whatsappNumber,
                          `[Xona Alert - ${tenant.businessName}]\n${al.title}\n${al.message}`,
                        )
                      : null;

                    return (
                      <div
                        key={al.id}
                        className={`px-4 py-3.5 space-y-2 transition-opacity ${
                          al.acknowledged ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 shrink-0">
                            {al.severity === 'critical' ? (
                              <ShieldAlert className="h-4 w-4 text-[#E4572E]" />
                            ) : al.severity === 'warning' ? (
                              <AlertTriangle className="h-4 w-4 text-[#E9A426]" />
                            ) : (
                              <Info className="h-4 w-4 text-[#0E6B5C] dark:text-[#6EE7C8]" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                {toBanglaNumber(al.title)}
                              </p>
                              {count > 1 && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-bold bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 text-[#355952] dark:text-[#B9CFC9] xona-digits">
                                  ×{toBanglaNumber(count)}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                              {toBanglaNumber(al.message)}
                            </p>
                            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80 xona-digits">
                              {formatBanglaDateTimeWithSeparator(parseDateValue(al.createdAt))}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-2.5 py-1 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#7CEAD0]"
                            >
                              <span>WhatsApp</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}

                          {al.actionTab && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!al.acknowledged) void handleAcknowledgeGroup(ids);
                                setOpen(false);
                                onNavigateTab(al.actionTab!);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#E9A426]/18 px-2.5 py-1 text-[11px] font-bold text-[#8A5906] dark:text-[#E9A426] cursor-pointer"
                            >
                              <span>{al.actionLabel || 'দেখুন'}</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          )}

                          {al.acknowledged ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2FBF71]">
                              <Check className="h-3 w-3" />
                              <span>পঠিত</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleAcknowledgeGroup(ids)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 px-2.5 py-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] hover:border-[#2FBF71] cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              <span>পঠিত করুন</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
