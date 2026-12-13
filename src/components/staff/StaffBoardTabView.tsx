import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BellRing,
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  Loader2,
  MessageCircle,
  Pencil,
  PhoneIncoming,
  QrCode,
  Radio,
  Smartphone,
  Trash2,
  Unlink,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { evaluateOfficeHours } from '../../lib/handoffUtils';
import {
  buildInviteUrl,
  buildWhatsAppShareUrl,
  ensureOwnerStaffRecord,
  getEffectivePresence,
  getStaffInitials,
  getStaffMobileAppStatus,
} from '../../lib/staffUtils';
import {
  formatBanglaDate,
  type StaffInviteRecord,
  type StaffMemberRecord,
  type TenantRecord,
} from '../../types/xona';
import { InviteStaffSheet } from './InviteStaffSheet';
import { StaffAppInviteModal, type StaffAppQrTarget } from './StaffAppInviteModal';
import { StaffEditModal } from './StaffEditModal';

interface StaffBoardTabViewProps {
  tenant: TenantRecord | null;
  staffList: StaffMemberRecord[];
  loadingStaff: boolean;
  isStaff: boolean;
}

export function StaffBoardTabView({
  tenant,
  staffList,
  loadingStaff,
  isStaff,
}: StaffBoardTabViewProps) {
  const { user, userLink } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const isOwner = !isStaff && tenant?.ownerUid === user?.uid;

  const [invites, setInvites] = useState<StaffInviteRecord[]>([]);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMemberRecord | null>(null);
  const [appQrTarget, setAppQrTarget] = useState<StaffAppQrTarget | null>(null);
  const [confirmRemoveDeviceUid, setConfirmRemoveDeviceUid] = useState<string | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [sendingTestRing, setSendingTestRing] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  // Re-evaluate 60s heartbeat staleness every 10 seconds
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  // Ensure tenant owner extension 100 exists when first opening স্টাফ tab (create only if missing)
  useEffect(() => {
    if (!tenantId || !user || !isOwner) return;
    const ownerExists = staffList.some((s) => s.uid === user.uid);
    if (!loadingStaff && !ownerExists) {
      void ensureOwnerStaffRecord(
        db,
        tenantId,
        user.uid,
        tenant?.ownerName || userLink?.name || 'মালিক',
        tenant?.ownerEmail || user.email || '',
      ).catch((err) => console.warn('Could not backfill owner ext 100:', err));
    }
  }, [
    isOwner,
    loadingStaff,
    staffList,
    tenant?.ownerEmail,
    tenant?.ownerName,
    tenantId,
    user,
    userLink?.name,
  ]);

  // Owner listener on pending invites
  useEffect(() => {
    if (!tenantId || !isOwner) {
      setInvites([]);
      return;
    }

    const invitesQuery = query(
      collection(db, 'tenants', tenantId, 'staffInvites'),
      orderBy('createdAt', 'desc'),
    );

    const unsubscribe = onSnapshot(
      invitesQuery,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          tenantId,
          ...(d.data() as Omit<StaffInviteRecord, 'id' | 'tenantId'>),
        }));
        setInvites(list);
      },
      (err) => {
        console.warn('Could not load staffInvites:', err);
      },
    );

    return () => unsubscribe();
  }, [isOwner, tenantId]);

  const sortedStaff = useMemo(
    () => [...staffList].sort((a, b) => a.extension - b.extension),
    [staffList],
  );

  const { onlineMembers, offlineMembers, ringGroupMembers } = useMemo(() => {
    const online: StaffMemberRecord[] = [];
    const offline: StaffMemberRecord[] = [];
    const ringMembers: StaffMemberRecord[] = [];

    for (const member of sortedStaff) {
      const presence = getEffectivePresence(member, nowTick);
      if (presence.isOnline) {
        online.push(member);
      } else {
        offline.push(member);
      }
      if (member.active && member.ringGroup) {
        ringMembers.push(member);
      }
    }

    return {
      onlineMembers: online,
      offlineMembers: offline,
      ringGroupMembers: ringMembers,
    };
  }, [nowTick, sortedStaff]);

  const pendingInvites = useMemo(
    () => invites.filter((inv) => inv.status === 'pending'),
    [invites],
  );

  const hasAddedStaff = useMemo(
    () => sortedStaff.some((s) => s.role === 'staff'),
    [sortedStaff],
  );

  const officeStatus = useMemo(
    () => evaluateOfficeHours(tenant?.officeHours, new Date(nowTick)),
    [nowTick, tenant?.officeHours],
  );

  const handleToggleRingGroup = async (member: StaffMemberRecord) => {
    if (!isOwner || !tenantId || busyUid) return;
    setBusyUid(member.uid);
    try {
      const nextVal = !member.ringGroup;
      await updateDoc(doc(db, 'tenants', tenantId, 'staff', member.uid), {
        ringGroup: nextVal,
      });
      showToast(
        nextVal
          ? `${member.name}-কে রিং গ্রুপে যুক্ত করা হয়েছে`
          : `${member.name}-কে রিং গ্রুপ থেকে সরানো হয়েছে`,
      );
    } catch (err) {
      console.error('Could not toggle ringGroup:', err);
      showToast('রিং গ্রুপ আপডেট করা যায়নি');
    } finally {
      setBusyUid(null);
    }
  };

  const handleToggleActive = async (member: StaffMemberRecord) => {
    if (!isOwner || !tenantId || busyUid || member.role === 'owner') return;
    setBusyUid(member.uid);
    try {
      const nextActive = !member.active;
      await updateDoc(doc(db, 'tenants', tenantId, 'staff', member.uid), {
        active: nextActive,
      });
      showToast(
        nextActive
          ? `${member.name}-কে পুনরায় সক্রিয় করা হয়েছে`
          : `${member.name}-কে নিষ্ক্রিয় করা হয়েছে`,
      );
    } catch (err) {
      console.error('Could not toggle active status:', err);
      showToast('অবস্থা পরিবর্তন করা যায়নি');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRemoveMobileDevice = async (member: StaffMemberRecord) => {
    if (!isOwner || !tenantId || busyUid || !member.mobileApp) return;
    setBusyUid(member.uid);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'staff', member.uid), {
        mobileApp: {
          installed: false,
          deviceId: member.mobileApp.deviceId,
          deviceModel: member.mobileApp.deviceModel,
          platform: 'android',
          appVersion: member.mobileApp.appVersion ?? null,
          fcmToken: null,
          status: 'revoked',
          pairedAt: member.mobileApp.pairedAt ?? null,
          lastSeenAt: member.mobileApp.lastSeenAt ?? null,
        },
      });
      setConfirmRemoveDeviceUid(null);
      showToast(`${member.name}-এর মোবাইল ডিভাইস সরানো হয়েছে`);
    } catch (err) {
      console.error('Could not remove mobile device:', err);
      showToast('ডিভাইস সরানো যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRevokeInvite = async (invite: StaffInviteRecord) => {
    if (!isOwner || !tenantId) return;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tenants', tenantId, 'staffInvites', invite.id), {
        status: 'revoked',
      });
      batch.update(doc(db, 'publicInvites', invite.token), {
        status: 'revoked',
      });
      await batch.commit();
      showToast('আমন্ত্রণ বাতিল করা হয়েছে');
    } catch (err) {
      console.error('Could not revoke invite:', err);
      showToast('আমন্ত্রণ বাতিল করা যায়নি');
    }
  };

  const handleCopyInviteLink = async (token: string) => {
    const url = buildInviteUrl(window.location.origin, token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedToken(token);
      window.setTimeout(() => setCopiedToken(null), 2000);
      showToast('আমন্ত্রণ লিংক কপি হয়েছে');
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSendTestRing = async () => {
    if (!isOwner || !tenantId || sendingTestRing) return;
    setSendingTestRing(true);
    try {
      await addDoc(collection(db, 'tenants', tenantId, 'incomingCalls'), {
        status: 'ringing',
        source: 'test',
        customerName: 'টেস্ট কল',
        customerPhone: '01700-000000',
        summary: 'এটি টেস্ট রিং — স্টাফদের স্ক্রিনে পপআপ আসছে কিনা যাচাই করুন।',
        createdAt: serverTimestamp(),
        declinedBy: [],
        isTest: true,
      });
      showToast('রিং গ্রুপের উপলব্ধ সদস্যদের কাছে টেস্ট রিং পাঠানো হয়েছে');
    } catch (err) {
      console.error('Could not send test ring:', err);
      showToast('টেস্ট রিং পাঠানো যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSendingTestRing(false);
    }
  };

  const renderStaffCard = (member: StaffMemberRecord) => {
    const presence = getEffectivePresence(member, nowTick);
    const appStatus = getStaffMobileAppStatus(member, nowTick);
    const initials = getStaffInitials(member.name, member.email);
    const isMe = member.uid === user?.uid;
    const isBusy = busyUid === member.uid;
    const isConfirmingDeviceRemoval = confirmRemoveDeviceUid === member.uid;

    return (
      <article
        key={member.uid}
        className={`xona-glass xona-card-lift p-5 flex flex-col justify-between gap-4 transition-all ${
          !member.active ? 'opacity-65' : ''
        }`}
      >
        {/* Top Row: Avatar Circle with Live Presence Ring + Extension Marigold Badge */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative shrink-0">
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-full bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/50 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] transition-all ${presence.ringClass}`}
              >
                {initials}
              </div>
              <span
                aria-hidden="true"
                className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#FAF6F0] dark:border-[#0A2E27] ${presence.dotClass}`}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {member.name}
                </h3>
                {isMe && (
                  <span className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                    (আপনি)
                  </span>
                )}
              </div>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {member.email}
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9]">
                {member.role === 'owner' ? 'মালিক' : 'স্টাফ'}
              </p>
            </div>
          </div>

          <span className="rounded-full bg-[#E9A426] text-[#06231E] px-2.5 py-1 text-xs font-extrabold tabular-nums shrink-0 shadow-[0_6px_16px_-6px_rgba(233,164,38,0.8)]">
            {member.extension}
          </span>
        </div>

        {/* Presence & Ring Group Status Line */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${presence.badgeClass}`}
          >
            <span className={`h-2 w-2 rounded-full ${presence.dotClass}`} />
            <span>{presence.label}</span>
          </span>

          <span
            className={`inline-flex items-center gap-1 text-xs font-medium ${
              member.active && member.ringGroup
                ? 'text-[#0E6B5C] dark:text-[#7CEAD0]'
                : 'text-[#6A847D] dark:text-[#98B2AB]'
            }`}
          >
            <BellRing className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>
              {member.active && member.ringGroup ? 'রিং গ্রুপে যুক্ত' : 'রিং গ্রুপের বাইরে'}
            </span>
          </span>
        </div>

        {member.role === 'staff' && member.permissions?.canExportCrm && (
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#7CEAD0]">
            <Download className="h-3 w-3 shrink-0" strokeWidth={2} />
            <span>কাস্টমার CSV এক্সপোর্ট অনুমতি চালু</span>
          </div>
        )}

        {/* Mobile Staff App Status Row */}
        <div className="flex flex-col gap-2 pt-2.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#355952] dark:text-[#B9CFC9] min-w-0">
              <Smartphone
                className={`h-3.5 w-3.5 shrink-0 ${
                  appStatus.installed
                    ? appStatus.online
                      ? 'text-[#2FBF71]'
                      : 'text-[#E9A426]'
                    : 'text-[#6A847D] dark:text-[#98B2AB]'
                }`}
                strokeWidth={2}
              />
              {appStatus.installed ? (
                <span className="truncate">
                  <strong className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    {appStatus.online ? 'অ্যাপ অনলাইন' : 'অ্যাপ ইনস্টলড'}
                  </strong>
                  {' · '}
                  <span>{appStatus.deviceModel}</span>
                  {' · '}
                  <span className="tabular-nums">{appStatus.lastSeenLabel}</span>
                </span>
              ) : (
                <span className="text-[#6A847D] dark:text-[#98B2AB]">
                  {appStatus.revoked ? 'অ্যাপ ডিভাইস সরানো হয়েছে' : 'মোবাইল অ্যাপ যুক্ত নয়'}
                </span>
              )}
            </span>

            {(isOwner || isMe) && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setAppQrTarget({
                      mode: 'member',
                      name: member.name,
                      email: member.email,
                      extension: member.extension,
                    })
                  }
                  aria-label="অ্যাপ QR দেখুন"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer px-1.5 py-1"
                >
                  <QrCode className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>QR</span>
                </button>

                {isOwner && appStatus.installed && !isConfirmingDeviceRemoval && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmRemoveDeviceUid(member.uid)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E4572E] hover:underline cursor-pointer px-1.5 py-1 disabled:opacity-50"
                  >
                    <Unlink className="h-3 w-3" strokeWidth={2} />
                    <span>ডিভাইস সরান</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {isOwner && isConfirmingDeviceRemoval && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E4572E]/35 bg-[#E4572E]/10 px-3 py-2 text-[11px]">
              <span className="text-[#B53714] dark:text-[#FFB09A] font-medium">
                এই ফোন থেকে লগআউট করবেন?
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setConfirmRemoveDeviceUid(null)}
                  className="px-2 py-1 font-semibold text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
                >
                  না
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRemoveMobileDevice(member)}
                  className="rounded-full bg-[#E4572E] text-[#FAF6F0] px-2.5 py-1 font-bold cursor-pointer disabled:opacity-55"
                >
                  সরান
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Owner Controls on Card (read-only hidden for staff) */}
        {isOwner && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setEditingStaff(member)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
            >
              <Pencil className="h-3 w-3" strokeWidth={2} />
              <span>এডিট</span>
            </button>

            <button
              type="button"
              disabled={isBusy || !member.active}
              onClick={() => void handleToggleRingGroup(member)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 ${
                member.ringGroup
                  ? 'border-[#0E6B5C] bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#7CEAD0]'
                  : 'border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 text-[#4C7169] dark:text-[#B9CFC9]'
              }`}
            >
              <BellRing className="h-3 w-3" strokeWidth={2} />
              <span>{member.ringGroup ? 'রিং চালু' : 'রিং বন্ধ'}</span>
            </button>

            {member.role !== 'owner' && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleToggleActive(member)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ml-auto ${
                  member.active
                    ? 'border-[#E4572E]/35 text-[#E4572E] hover:bg-[#E4572E]/10'
                    : 'border-[#2FBF71]/40 text-[#1D884F] dark:text-[#6EE7A8] hover:bg-[#2FBF71]/12'
                }`}
              >
                {member.active ? (
                  <>
                    <UserX className="h-3 w-3" strokeWidth={2} />
                    <span>নিষ্ক্রিয়</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="h-3 w-3" strokeWidth={2} />
                    <span>সক্রিয় করুন</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Users className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>টিম ও রিং গ্রুপ</span>
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            স্টাফ ও এক্সটেনশন
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              setAppQrTarget(
                isOwner
                  ? { mode: 'team' }
                  : {
                      mode: 'member',
                      name: userLink?.name || undefined,
                      email: user?.email || undefined,
                      extension: sortedStaff.find((s) => s.uid === user?.uid)?.extension,
                    },
              )
            }
            className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
          >
            <QrCode className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2} />
            <span>অ্যাপ লিংক / QR</span>
          </button>

          {isOwner ? (
            <>
              <button
                type="button"
                disabled={sendingTestRing}
                onClick={() => void handleSendTestRing()}
                className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {sendingTestRing ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                ) : (
                  <PhoneIncoming className="h-4 w-4 text-[#E9A426]" strokeWidth={2} />
                )}
                <span>টেস্ট রিং পাঠান</span>
              </button>

              <button
                type="button"
                onClick={() => setInviteSheetOpen(true)}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                <UserPlus className="h-4 w-4" strokeWidth={2.1} />
                <span>স্টাফ যোগ করুন</span>
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 px-3.5 py-1.5 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
              <Eye className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
              <span>রিড-অনলি বোর্ড</span>
            </span>
          )}
        </div>
      </header>

      {/* RING-GROUP LANE */}
      <section className="xona-glass p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <Radio className="h-4 w-4 text-[#E9A426]" strokeWidth={2} />
            <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              রিং গ্রুপ লেন ({ringGroupMembers.length})
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                officeStatus.isOpen
                  ? 'bg-[#2FBF71]/16 text-[#197B47] dark:text-[#7CE8AB]'
                  : 'bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426]'
              }`}
            >
              <Clock className="h-3 w-3" strokeWidth={2} />
              <span>{officeStatus.label}</span>
            </span>
          </div>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            {officeStatus.isOpen
              ? 'ইনকামিং কল এলে রিং গ্রুপের অনলাইন ও উপলব্ধ সদস্যদের স্ক্রিনে একসাথে রিং যাবে।'
              : officeStatus.detail}
          </p>
        </div>

        {ringGroupMembers.length === 0 ? (
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] py-2">
            এখনো কোনো সক্রিয় সদস্য রিং গ্রুপে যুক্ত নেই।
          </p>
        ) : (
          <div className="flex items-center gap-3 overflow-x-auto pb-1">
            {ringGroupMembers.map((m) => {
              const p = getEffectivePresence(m, nowTick);
              return (
                <div
                  key={m.uid}
                  className="flex items-center gap-2.5 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-3 py-2 shrink-0"
                >
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-full bg-[#0E6B5C]/18 dark:bg-[#0E6B5C]/50 font-serif-bn text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] ${p.ringClass}`}
                  >
                    {getStaffInitials(m.name, m.email)}
                  </div>
                  <div>
                    <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] whitespace-nowrap">
                      {m.name}
                    </p>
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] whitespace-nowrap">
                      Ext {m.extension} · {p.label}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* PENDING INVITES STRIP (Owner only) */}
      {isOwner && pendingInvites.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
            অপেক্ষমাণ আমন্ত্রণ ({pendingInvites.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {pendingInvites.map((inv) => {
              const url = buildInviteUrl(
                typeof window !== 'undefined' ? window.location.origin : '',
                inv.token,
              );
              const isCopied = copiedToken === inv.token;
              return (
                <div
                  key={inv.id}
                  className="xona-glass px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                        {inv.name}
                      </p>
                      <span className="rounded-full bg-[#E9A426] text-[#06231E] px-2 py-0.5 text-[11px] font-bold tabular-nums shrink-0">
                        Ext {inv.extension}
                      </span>
                    </div>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                      {inv.email}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80">
                      মেয়াদ: {formatBanglaDate(inv.expiresAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setAppQrTarget({
                          mode: 'invite',
                          name: inv.name,
                          email: inv.email,
                          extension: inv.extension,
                          inviteToken: inv.token,
                        })
                      }
                      aria-label="অ্যাপ QR কোড"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 text-[#0E6B5C] dark:text-[#E9A426] hover:border-[#E9A426] cursor-pointer"
                    >
                      <QrCode className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyInviteLink(inv.token)}
                      className="inline-flex items-center gap-1 rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
                    >
                      {isCopied ? (
                        <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.2} />
                      ) : (
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                      )}
                      <span>{isCopied ? 'কপি হয়েছে' : 'লিংক'}</span>
                    </button>

                    <a
                      href={buildWhatsAppShareUrl(
                        tenant?.businessName || 'Xona',
                        inv.name,
                        inv.extension,
                        url,
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="WhatsApp-এ শেয়ার করুন"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8] hover:bg-[#2FBF71]/25 transition-colors"
                    >
                      <MessageCircle className="h-4 w-4" strokeWidth={2} />
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleRevokeInvite(inv)}
                      aria-label="আমন্ত্রণ বাতিল করুন"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4572E]/30 text-[#E4572E] hover:bg-[#E4572E]/10 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* PRESENCE BOARD BODY */}
      {loadingStaff ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <div className="h-44 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
          <div className="h-44 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Online Section */}
          <section className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#2FBF71] shadow-[0_0_10px_#2FBF71]" />
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অনলাইন ({onlineMembers.length})
              </h2>
              <div className="h-[1px] flex-1 bg-gradient-to-r from-[#0E6B5C]/25 dark:from-[#FAF6F0]/14 to-transparent" />
            </div>

            {onlineMembers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 px-5 py-6 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                এই মুহূর্তে কোনো সদস্য অনলাইনে নেই।
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {onlineMembers.map((member) => renderStaffCard(member))}
              </div>
            )}
          </section>

          {/* Offline Section (hidden cleanly if nobody is offline AND no added staff yet) */}
          {offlineMembers.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#7D928C]" />
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অফলাইন ({offlineMembers.length})
                </h2>
                <div className="h-[1px] flex-1 bg-gradient-to-r from-[#0E6B5C]/20 dark:from-[#FAF6F0]/10 to-transparent" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {offlineMembers.map((member) => renderStaffCard(member))}
              </div>
            </section>
          )}

          {/* FIRST-RUN EMPTY STATE WHEN ONLY OWNER EXISTS (Distinct greyed avatar-circle constellation scene) */}
          {!hasAddedStaff && (
            <section className="xona-glass px-5 py-9 sm:px-10 sm:py-12 text-center space-y-6">
              <div className="flex items-center justify-center gap-3 sm:gap-5" aria-hidden="true">
                {[101, 102, 103].map((ext, idx) => (
                  <div
                    key={ext}
                    className={`relative flex flex-col items-center gap-2 ${
                      idx === 1 ? 'scale-110' : 'opacity-65'
                    }`}
                  >
                    <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-full border-2 border-dashed border-[#0E6B5C]/30 dark:border-[#B9CFC9]/25 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/60 flex items-center justify-center">
                      <Users
                        className="h-5 w-5 text-[#4C7169]/55 dark:text-[#B9CFC9]/45"
                        strokeWidth={1.6}
                      />
                    </div>
                    <span className="rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-2 py-0.5 text-[10px] font-bold text-[#4C7169] dark:text-[#B9CFC9]/70 tabular-nums">
                      {ext}
                    </span>
                  </div>
                ))}
              </div>

              <div className="max-w-md mx-auto space-y-2">
                <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  আপনার টিমে এখনো কোনো স্টাফ নেই
                </h2>
                <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                  স্টাফ যোগ করলে প্রত্যেকের আলাদা এক্সটেনশন (101, 102...) তৈরি হবে, লাইভ উপস্থিতি দেখা যাবে এবং কাস্টমারের কল রিং গ্রুপে ভাগ করে দেওয়া যাবে।
                </p>
              </div>

              {isOwner && (
                <button
                  type="button"
                  onClick={() => setInviteSheetOpen(true)}
                  className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
                >
                  <UserPlus className="h-4 w-4" strokeWidth={2.1} />
                  <span>স্টাফ যোগ করুন</span>
                </button>
              )}
            </section>
          )}
        </div>
      )}

      {/* INVITE SHEET */}
      <InviteStaffSheet
        open={inviteSheetOpen}
        tenantId={tenantId}
        businessName={tenant?.businessName || 'Xona'}
        staffList={staffList}
        invites={invites}
        onClose={() => setInviteSheetOpen(false)}
      />

      {/* EDIT MODAL */}
      <StaffEditModal
        staff={editingStaff}
        tenantId={tenantId}
        staffList={staffList}
        invites={invites}
        onClose={() => setEditingStaff(null)}
        onSaved={(msg) => showToast(msg)}
      />

      {/* MOBILE APP INVITE / QR MODAL */}
      <StaffAppInviteModal
        target={appQrTarget}
        tenantId={tenantId}
        businessName={tenant?.businessName || 'Xona'}
        onClose={() => setAppQrTarget(null)}
      />

      {/* FLOATING BANGLA TOAST */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
