import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  linkWithCredential,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type AuthCredential,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  adminAuth,
  adminDb,
  auth,
  db,
  handleFirestoreError,
  OperationType,
  withTimeout,
} from '../lib/firebase';
import {
  DEFAULT_TRIAL_MINUTES,
  hashSecretCode,
  OWNER_BOOTSTRAP_ADMIN_EMAIL,
  verifyTotpCode,
} from '../lib/securityUtils';
import { createGoogleProvider } from '../lib/authLinking';
import { ensureOwnerStaffRecord } from '../lib/staffUtils';
import type { StaffMemberRecord, TenantRecord, UserLinkRecord, UserTotpRecord } from '../types/xona';
import { useSiteSettings } from './SiteSettingsContext';

const LEGACY_PORTAL_STORAGE_KEY = 'xona-portal-session';
const MERCHANT_TOTP_SESSION_KEY = 'xona-totp-verified';
const ADMIN_TOTP_SESSION_KEY = 'xona-admin-totp-verified';

function readStoredTotpVerified(storageKey: string, uid?: string | null): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(storageKey) === uid;
  } catch {
    return false;
  }
}

function writeStoredTotpVerified(
  storageKey: string,
  uid: string | null | undefined,
  verified: boolean,
) {
  if (typeof window === 'undefined') return;
  try {
    if (!uid || !verified) {
      window.sessionStorage.removeItem(storageKey);
      return;
    }
    window.sessionStorage.setItem(storageKey, uid);
  } catch {
    // Ignore storage unavailability
  }
}

async function resolveConfiguredTrialMinutes(): Promise<number> {
  try {
    const siteSnap = await withTimeout(getDoc(doc(db, 'settings', 'site')), 4000);
    if (siteSnap.exists()) {
      const configured = Number(siteSnap.data()?.trialMinutes);
      if (Number.isFinite(configured) && configured >= 0 && configured <= 60) {
        return Math.round(configured);
      }
    }
  } catch {
    // Fall through to launch doc / default
  }

  try {
    const launchSnap = await withTimeout(getDoc(doc(db, 'settings', 'launch')), 4000);
    if (launchSnap.exists()) {
      const configured = Number(launchSnap.data()?.trialMinutes);
      if (Number.isFinite(configured) && configured >= 0 && configured <= 60) {
        return Math.round(configured);
      }
    }
  } catch {
    // Fall through to default
  }

  return DEFAULT_TRIAL_MINUTES;
}

interface SignUpInput {
  name: string;
  businessName: string;
  phone: string;
  businessType: string;
  email: string;
  password: string;
}

interface CompleteProfileInput {
  name: string;
  businessName: string;
  phone: string;
  businessType: string;
}

interface MerchantAuthResult {
  totpRequired?: boolean;
  needsProfileSetup?: boolean;
}

interface AdminAuthResult {
  isSuperAdmin: boolean;
  deniedAdmin?: boolean;
  totpRequired?: boolean;
}

interface AuthContextValue {
  // Merchant / Staff session (strictly bound to default Firebase App `auth` + `db`)
  user: User | null;
  authReady: boolean;
  profileLoading: boolean;
  isStaff: boolean;
  userLink: UserLinkRecord | null;
  tenant: TenantRecord | null;
  staffProfile: StaffMemberRecord | null;
  firestoreError: string | null;
  totpEnabled: boolean;
  totpVerified: boolean;
  totpRequired: boolean;
  totpConfigLoading: boolean;
  verifyTotpForSession: (code: string) => Promise<boolean>;
  markTotpVerifiedForSession: (uid: string) => void;
  retryProfile: () => void;
  sendPasswordReset: (email: string) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<MerchantAuthResult>;
  completeMerchantProfile: (input: CompleteProfileInput) => Promise<MerchantAuthResult>;
  signIn: (email: string, password: string) => Promise<MerchantAuthResult>;
  signInWithGoogle: () => Promise<MerchantAuthResult>;
  completeGoogleLinkWithPassword: (
    email: string,
    password: string,
    googleCredential: AuthCredential,
  ) => Promise<MerchantAuthResult>;
  authVersion: number;
  refreshAuthUser: () => Promise<void>;
  logOut: () => Promise<void>;

  // Isolated Super Admin session (strictly bound to secondary `adminAuth` + `adminDb`)
  adminUser: User | null;
  adminAuthReady: boolean;
  adminProfileLoading: boolean;
  isSuperAdmin: boolean;
  adminLoginNotice: string | null;
  adminTotpEnabled: boolean;
  adminTotpVerified: boolean;
  adminTotpRequired: boolean;
  adminTotpConfigLoading: boolean;
  verifyAdminTotpForSession: (code: string) => Promise<boolean>;
  markAdminTotpVerifiedForSession: (uid: string) => void;
  clearAdminLoginNotice: () => void;
  rejectUnauthorizedAdmin: (msg?: string) => Promise<void>;
  signInAdmin: (email: string, password: string) => Promise<AdminAuthResult>;
  signInAdminWithGoogle: () => Promise<AdminAuthResult>;
  completeAdminGoogleLinkWithPassword: (
    email: string,
    password: string,
    googleCredential: AuthCredential,
  ) => Promise<AdminAuthResult>;
  adminAuthVersion: number;
  refreshAdminAuthUser: () => Promise<void>;
  sendAdminPasswordReset: (email: string) => Promise<void>;
  logOutAdmin: () => Promise<void>;

  // Cross-portal notice (for informational display only; never triggers redirects or logouts)
  wrongPortalNotice: string | null;
  clearWrongPortalNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function generateTenantId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `tn_${Date.now().toString(36)}_${rand}`;
}

async function checkIsSuperAdminOnDb(
  targetDb: Firestore,
  email?: string | null,
): Promise<boolean> {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const ref = doc(targetDb, 'settings', 'superAdmins');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    const data = snap.data();
    if (!Array.isArray(data?.emails)) return false;
    return data.emails.some(
      (entry: unknown) => typeof entry === 'string' && entry.trim().toLowerCase() === normalized,
    );
  } catch {
    // On a fresh xonacall database where settings/superAdmins does not exist yet,
    // Firestore rules allow one-time initial seed strictly for OWNER_BOOTSTRAP_ADMIN_EMAIL.
    if (normalized === OWNER_BOOTSTRAP_ADMIN_EMAIL) {
      try {
        await setDoc(ref, { emails: [OWNER_BOOTSTRAP_ADMIN_EMAIL] });
        const verifySnap = await getDoc(ref);
        if (verifySnap.exists()) {
          const data = verifySnap.data();
          if (Array.isArray(data?.emails)) {
            return data.emails.some(
              (entry: unknown) =>
                typeof entry === 'string' && entry.trim().toLowerCase() === normalized,
            );
          }
        }
      } catch {
        // Doc already exists without this email or rules not yet published
      }
    }
    // Non-admin users receive permission-denied on settings/superAdmins by design (PII isolation)
    return false;
  }
}

async function verifyTotpRecord(params: {
  targetDb: Firestore;
  uid: string;
  rawCode: string;
}): Promise<{ ok: boolean; disabledInDb?: boolean }> {
  const totpRef = doc(params.targetDb, 'users', params.uid, 'private', 'totp');
  const snap = await getDoc(totpRef);
  if (!snap.exists()) {
    return { ok: true, disabledInDb: true };
  }
  const data = snap.data() as Partial<UserTotpRecord>;
  if (data.enabled !== true || !data.secret) {
    return { ok: true, disabledInDb: true };
  }

  const clean = params.rawCode.trim();
  const okTotp = await verifyTotpCode(data.secret, clean, Date.now(), 1);
  if (okTotp) {
    return { ok: true };
  }

  const hashedList = Array.isArray(data.hashedBackupCodes) ? data.hashedBackupCodes : [];
  if (hashedList.length > 0 && clean.length >= 6) {
    const candidateHash = await hashSecretCode(clean);
    const matchIdx = hashedList.indexOf(candidateHash);
    if (matchIdx !== -1) {
      const remaining = hashedList.filter((_, idx) => idx !== matchIdx);
      await updateDoc(totpRef, {
        hashedBackupCodes: remaining,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    }
  }
  return { ok: false };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { ensureSiteSettingsExists } = useSiteSettings();

  // ---- Merchant / Staff State ----
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [userLink, setUserLink] = useState<UserLinkRecord | null>(null);
  const [tenant, setTenant] = useState<TenantRecord | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffMemberRecord | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpVerified, setTotpVerified] = useState(false);
  const [totpConfigLoading, setTotpConfigLoading] = useState(false);
  const [authVersion, setAuthVersion] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);

  // ---- Isolated Super Admin State ----
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [adminAuthReady, setAdminAuthReady] = useState(false);
  const [adminProfileLoading, setAdminProfileLoading] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [adminLoginNotice, setAdminLoginNotice] = useState<string | null>(null);
  const [adminTotpEnabled, setAdminTotpEnabled] = useState(false);
  const [adminTotpVerified, setAdminTotpVerified] = useState(false);
  const [adminTotpConfigLoading, setAdminTotpConfigLoading] = useState(false);
  const [adminAuthVersion, setAdminAuthVersion] = useState(0);

  const [wrongPortalNotice, setWrongPortalNotice] = useState<string | null>(null);

  const adminCheckInFlightRef = useRef(false);

  // Clean up any legacy shared-portal session flag so stale browser state never loops
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(LEGACY_PORTAL_STORAGE_KEY);
    } catch {
      // Ignore storage unavailability
    }
  }, []);

  const retryProfile = useCallback(() => {
    setFirestoreError(null);
    setReloadTick((prev) => prev + 1);
  }, []);

  const markTotpVerifiedForSession = useCallback((uid: string) => {
    writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, uid, true);
    setTotpVerified(true);
  }, []);

  const markAdminTotpVerifiedForSession = useCallback((uid: string) => {
    writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, uid, true);
    setAdminTotpVerified(true);
  }, []);

  const clearWrongPortalNotice = useCallback(() => {
    setWrongPortalNotice(null);
  }, []);

  const clearAdminLoginNotice = useCallback(() => {
    setAdminLoginNotice(null);
  }, []);

  // Rejects an unauthorized user from ONLY adminAuth — NEVER touches merchant `auth`
  const rejectUnauthorizedAdmin = useCallback(async (msg?: string) => {
    const notice =
      msg ||
      'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।';
    setAdminLoginNotice(notice);
    adminCheckInFlightRef.current = false;
    writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, null, false);
    setIsSuperAdmin(false);
    setAdminTotpEnabled(false);
    setAdminTotpVerified(false);
    await signOut(adminAuth);
  }, []);

  // 1) Merchant / Staff Firebase Auth Listener (`auth` + `db`)
  useEffect(() => {
    let unsubscribeUserDoc: (() => void) | null = null;
    let unsubscribeTenant: (() => void) | null = null;
    let unsubscribeStaffSelf: (() => void) | null = null;
    let unsubscribeTotp: (() => void) | null = null;
    let retryTimerId: number | null = null;
    let currentTenantId: string | null = null;
    let setupCheckedForTenantId: string | null = null;
    let trialBackfillCheckedForTenantId: string | null = null;
    let ownerStaffEnsuredForTenantId: string | null = null;
    let active = true;

    const cleanupProfileListeners = () => {
      if (retryTimerId !== null) {
        window.clearTimeout(retryTimerId);
        retryTimerId = null;
      }
      if (unsubscribeUserDoc) {
        unsubscribeUserDoc();
        unsubscribeUserDoc = null;
      }
      if (unsubscribeTenant) {
        unsubscribeTenant();
        unsubscribeTenant = null;
      }
      if (unsubscribeStaffSelf) {
        unsubscribeStaffSelf();
        unsubscribeStaffSelf = null;
      }
      currentTenantId = null;
      setupCheckedForTenantId = null;
      trialBackfillCheckedForTenantId = null;
      ownerStaffEnsuredForTenantId = null;
    };

    const cleanupListeners = () => {
      cleanupProfileListeners();
      if (unsubscribeTotp) {
        unsubscribeTotp();
        unsubscribeTotp = null;
      }
    };

    const reportListenerError = (error: unknown, path: string) => {
      if (!active) return;
      const errCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: string }).code).toLowerCase()
          : '';
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Firestore listener error on ${path}:`, message);
      const lower = message.toLowerCase();
      if (
        lower.includes('permission denied on the service') ||
        errCode === 'unavailable' ||
        lower.includes('offline')
      ) {
        setFirestoreError(
          'ডাটাবেস সার্ভারে সংযোগ পাওয়া যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
        );
      } else if (
        errCode === 'permission-denied' ||
        lower.includes('missing or insufficient permissions')
      ) {
        setFirestoreError(
          'আপনার অ্যাকাউন্টের প্রোফাইল তথ্য লোড করা যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন অথবা পুনরায় লগইন করুন।',
        );
      } else {
        setFirestoreError('ডাটাবেস থেকে আপনার প্রোফাইল লোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
      setProfileLoading(false);
      setAuthReady(true);
    };

    const isTransientListenerError = (error: unknown): boolean => {
      const errCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: string }).code).toLowerCase()
          : '';
      const lower = (error instanceof Error ? error.message : String(error)).toLowerCase();
      return (
        errCode === 'permission-denied' ||
        errCode === 'unavailable' ||
        errCode === 'deadline-exceeded' ||
        errCode === 'aborted' ||
        errCode === 'internal' ||
        lower.includes('missing or insufficient permissions') ||
        lower.includes('permission denied') ||
        lower.includes('offline')
      );
    };

    const attachProfileListeners = (firebaseUser: User, attempt = 0) => {
      if (!active) return;

      const handleSnapshotFailure = (error: unknown, path: string) => {
        if (!active) return;
        if (attempt < 2 && isTransientListenerError(error)) {
          cleanupProfileListeners();
          setFirestoreError(null);
          setProfileLoading(true);
          const delayMs = attempt === 0 ? 700 : 1500;
          retryTimerId = window.setTimeout(() => {
            retryTimerId = null;
            if (!active || auth.currentUser?.uid !== firebaseUser.uid) return;
            void firebaseUser
              .getIdToken(true)
              .catch(() => undefined)
              .finally(() => {
                if (!active || auth.currentUser?.uid !== firebaseUser.uid) return;
                attachProfileListeners(firebaseUser, attempt + 1);
              });
          }, delayMs);
          return;
        }
        reportListenerError(error, path);
      };

      const userDocPath = `users/${firebaseUser.uid}`;
      unsubscribeUserDoc = onSnapshot(
        doc(db, 'users', firebaseUser.uid),
        (userSnap) => {
          if (!active) return;
          setFirestoreError(null);
          if (!userSnap.exists()) {
            setUserLink(null);
            if (unsubscribeTenant) {
              unsubscribeTenant();
              unsubscribeTenant = null;
              currentTenantId = null;
            }
            if (unsubscribeStaffSelf) {
              unsubscribeStaffSelf();
              unsubscribeStaffSelf = null;
            }
            setTenant(null);
            setStaffProfile(null);
            setProfileLoading(false);
            setAuthReady(true);
            return;
          }

          const linkData = userSnap.data() as UserLinkRecord;
          setUserLink(linkData);

          if (linkData.tenantId && linkData.tenantId !== currentTenantId) {
            if (unsubscribeTenant) {
              unsubscribeTenant();
              unsubscribeTenant = null;
            }
            if (unsubscribeStaffSelf) {
              unsubscribeStaffSelf();
              unsubscribeStaffSelf = null;
            }
            currentTenantId = linkData.tenantId;

            const staffPath = `tenants/${linkData.tenantId}/staff/${firebaseUser.uid}`;
            unsubscribeStaffSelf = onSnapshot(
              doc(db, 'tenants', linkData.tenantId, 'staff', firebaseUser.uid),
              (staffSnap) => {
                if (!active) return;
                if (staffSnap.exists()) {
                  const sData = staffSnap.data() as StaffMemberRecord;
                  setStaffProfile(sData);
                  if (linkData.role === 'staff' && sData.active === false) {
                    setFirestoreError(
                      'আপনার স্টাফ অ্যাকাউন্টটি ব্যবসার মালিক নিষ্ক্রিয় করেছেন। পুনরায় প্রবেশ করতে মালিকের সাথে যোগাযোগ করুন।',
                    );
                  }
                } else {
                  setStaffProfile(null);
                  if (
                    linkData.role === 'owner' &&
                    ownerStaffEnsuredForTenantId !== linkData.tenantId
                  ) {
                    ownerStaffEnsuredForTenantId = linkData.tenantId;
                    void ensureOwnerStaffRecord(
                      db,
                      linkData.tenantId,
                      firebaseUser.uid,
                      linkData.name || 'মালিক',
                      linkData.email || firebaseUser.email || '',
                    ).catch((err) =>
                      console.warn('Could not initialize owner extension 100 record:', err),
                    );
                  }
                }
              },
              (err) => {
                console.warn(`Staff self listener warning on ${staffPath}:`, err);
              },
            );

            const tenantPath = `tenants/${linkData.tenantId}`;
            unsubscribeTenant = onSnapshot(
              doc(db, 'tenants', linkData.tenantId),
              (tenantSnap) => {
                if (!active) return;
                setFirestoreError(null);
                if (tenantSnap.exists()) {
                  const raw = tenantSnap.data() as TenantRecord;
                  const data: TenantRecord = {
                    ...raw,
                    tenantId: raw.tenantId || tenantSnap.id,
                  };
                  setTenant(data);

                  // Create setup booleans default false ONLY if missing; never overwrite true back to false
                  if (
                    setupCheckedForTenantId !== data.tenantId &&
                    data.ownerUid === firebaseUser.uid
                  ) {
                    setupCheckedForTenantId = data.tenantId;
                    const missingUpdates: Record<string, boolean> = {};
                    if (typeof data.setup?.websiteConnected !== 'boolean') {
                      missingUpdates['setup.websiteConnected'] = false;
                    }
                    if (typeof data.setup?.knowledgeAdded !== 'boolean') {
                      missingUpdates['setup.knowledgeAdded'] = false;
                    }
                    if (typeof data.setup?.numberConfigured !== 'boolean') {
                      missingUpdates['setup.numberConfigured'] = false;
                    }
                    if (Object.keys(missingUpdates).length > 0) {
                      void updateDoc(doc(db, 'tenants', data.tenantId), missingUpdates).catch(
                        (err) => console.warn('Could not backfill missing setup flags:', err),
                      );
                    }
                  }

                  // Idempotent one-time trial credit for existing 0-minute tenants with no billing orders
                  if (
                    trialBackfillCheckedForTenantId !== data.tenantId &&
                    data.ownerUid === firebaseUser.uid &&
                    data.trialGranted !== true &&
                    Math.max(0, Number(data.minutesBalance) || 0) === 0
                  ) {
                    trialBackfillCheckedForTenantId = data.tenantId;
                    void (async () => {
                      try {
                        const ordersSnap = await getDocs(
                          query(collection(db, 'tenants', data.tenantId, 'billingOrders'), limit(1)),
                        );
                        if (!ordersSnap.empty) return;
                        const trialMins = await resolveConfiguredTrialMinutes();
                        if (trialMins <= 0) return;

                        const tRef = doc(db, 'tenants', data.tenantId);
                        await runTransaction(db, async (tx) => {
                          const latestSnap = await tx.get(tRef);
                          if (!latestSnap.exists()) return;
                          const latest = latestSnap.data() as TenantRecord;
                          if (latest.trialGranted === true) return;
                          if (Math.max(0, Number(latest.minutesBalance) || 0) > 0) return;
                          tx.update(tRef, {
                            minutesBalance: trialMins,
                            trialGranted: true,
                            trialGrantedAt: serverTimestamp(),
                            trialMinutesCredited: trialMins,
                            plan: latest.plan || 'trial',
                          });
                        });
                      } catch (err) {
                        console.warn('Trial minute idempotent backfill skipped:', err);
                      }
                    })();
                  }
                } else {
                  setTenant(null);
                }
                setProfileLoading(false);
                setAuthReady(true);
              },
              (error) => {
                handleSnapshotFailure(error, tenantPath);
              },
            );
          } else if (!linkData.tenantId) {
            setTenant(null);
            setStaffProfile(null);
            setProfileLoading(false);
            setAuthReady(true);
          }
        },
        (error) => {
          handleSnapshotFailure(error, userDocPath);
        },
      );
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      cleanupListeners();

      if (!active) return;
      setUser(firebaseUser);
      setFirestoreError(null);

      if (!firebaseUser) {
        writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, null, false);
        setTotpEnabled(false);
        setTotpVerified(false);
        setTotpConfigLoading(false);
        setUserLink(null);
        setTenant(null);
        setStaffProfile(null);
        setProfileLoading(false);
        setAuthReady(true);
        return;
      }

      setProfileLoading(true);
      setTotpConfigLoading(true);
      setTotpVerified(readStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, firebaseUser.uid));

      unsubscribeTotp = onSnapshot(
        doc(db, 'users', firebaseUser.uid, 'private', 'totp'),
        (totpSnap) => {
          if (!active) return;
          if (totpSnap.exists()) {
            const tData = totpSnap.data() as Partial<UserTotpRecord>;
            const enabled = tData.enabled === true && Boolean(tData.secret);
            setTotpEnabled(enabled);
          } else {
            setTotpEnabled(false);
          }
          setTotpConfigLoading(false);
        },
        () => {
          if (!active) return;
          setTotpEnabled(false);
          setTotpConfigLoading(false);
        },
      );

      try {
        void ensureSiteSettingsExists();
        attachProfileListeners(firebaseUser, 0);
      } catch (err) {
        console.warn('Merchant auth profile load error:', err);
        if (active) {
          setProfileLoading(false);
          setAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      unsubscribeAuth();
      cleanupListeners();
    };
  }, [ensureSiteSettingsExists, reloadTick]);

  // 2) Completely Separate Super Admin Firebase Auth Listener (`adminAuth` + `adminDb`)
  useEffect(() => {
    let unsubscribeAdminTotp: (() => void) | null = null;
    let active = true;

    const cleanupAdminListeners = () => {
      if (unsubscribeAdminTotp) {
        unsubscribeAdminTotp();
        unsubscribeAdminTotp = null;
      }
    };

    const unsubscribeAdminAuth = onAuthStateChanged(adminAuth, async (firebaseAdmin) => {
      cleanupAdminListeners();
      if (!active) return;

      setAdminUser(firebaseAdmin);

      if (!firebaseAdmin) {
        writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, null, false);
        setIsSuperAdmin(false);
        setAdminTotpEnabled(false);
        setAdminTotpVerified(false);
        setAdminTotpConfigLoading(false);
        setAdminProfileLoading(false);
        setAdminAuthReady(true);
        return;
      }

      setAdminProfileLoading(true);
      setAdminTotpConfigLoading(true);
      setAdminTotpVerified(readStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, firebaseAdmin.uid));

      unsubscribeAdminTotp = onSnapshot(
        doc(adminDb, 'users', firebaseAdmin.uid, 'private', 'totp'),
        (totpSnap) => {
          if (!active) return;
          if (totpSnap.exists()) {
            const tData = totpSnap.data() as Partial<UserTotpRecord>;
            setAdminTotpEnabled(tData.enabled === true && Boolean(tData.secret));
          } else {
            setAdminTotpEnabled(false);
          }
          setAdminTotpConfigLoading(false);
        },
        () => {
          if (!active) return;
          setAdminTotpEnabled(false);
          setAdminTotpConfigLoading(false);
        },
      );

      try {
        const superAdmin = await checkIsSuperAdminOnDb(adminDb, firebaseAdmin.email);
        if (!active) return;

        if (adminCheckInFlightRef.current && !superAdmin) {
          setIsSuperAdmin(false);
          setAdminProfileLoading(false);
          setAdminAuthReady(true);
          return;
        }

        setIsSuperAdmin(superAdmin);
        setAdminProfileLoading(false);
        setAdminAuthReady(true);
      } catch {
        if (active) {
          setIsSuperAdmin(false);
          setAdminProfileLoading(false);
          setAdminAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      unsubscribeAdminAuth();
      cleanupAdminListeners();
    };
  }, []);

  const createOwnerTenantAndUserLink = useCallback(
    async ({
      uid,
      email,
      name,
      businessName,
      phone,
      businessType,
    }: {
      uid: string;
      email: string;
      name: string;
      businessName: string;
      phone: string;
      businessType: string;
    }) => {
      const cleanName = name.trim().slice(0, 100);
      const cleanBusiness = businessName.trim().slice(0, 120);
      const cleanPhone = phone.trim().slice(0, 30);
      const cleanBusinessType = businessType.trim().slice(0, 80);
      const cleanEmail = email.trim().toLowerCase().slice(0, 254);

      const initialTrialMinutes = await resolveConfiguredTrialMinutes();
      const tenantId = generateTenantId();

      const batch = writeBatch(db);
      const tenantRef = doc(db, 'tenants', tenantId);
      const userRef = doc(db, 'users', uid);

      const tenantPayload = {
        tenantId,
        businessName: cleanBusiness,
        ...(cleanBusinessType ? { businessType: cleanBusinessType } : {}),
        ownerUid: uid,
        ownerName: cleanName,
        ownerEmail: cleanEmail,
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        plan: 'trial' as const,
        minutesBalance: initialTrialMinutes,
        trialGranted: initialTrialMinutes > 0,
        ...(initialTrialMinutes > 0
          ? {
              trialGrantedAt: serverTimestamp(),
              trialMinutesCredited: initialTrialMinutes,
            }
          : {}),
        status: 'active' as const,
        todayCalls: 0,
        totalCalls: 0,
        setup: {
          websiteConnected: false,
          knowledgeAdded: false,
          numberConfigured: false,
        },
        createdAt: serverTimestamp(),
      };

      const userPayload = {
        uid,
        name: cleanName,
        email: cleanEmail,
        tenantId,
        role: 'owner' as const,
        createdAt: serverTimestamp(),
      };

      batch.set(tenantRef, tenantPayload);
      batch.set(userRef, userPayload);

      try {
        await withTimeout(batch.commit(), 18000, 'operation_timeout');
      } catch (error) {
        const errCode =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: string }).code)
            : '';
        if (errCode === 'operation_timeout') {
          throw error;
        }
        handleFirestoreError(error, OperationType.CREATE, `tenants/${tenantId}`);
      }

      void ensureSiteSettingsExists();
      writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, uid, true);
      setTotpVerified(true);
    },
    [ensureSiteSettingsExists],
  );

  const signUp = useCallback(
    async ({
      name,
      businessName,
      phone,
      businessType,
      email,
      password,
    }: SignUpInput): Promise<MerchantAuthResult> => {
      const cleanEmail = email.trim().toLowerCase().slice(0, 254);

      const credential = await withTimeout(
        createUserWithEmailAndPassword(auth, cleanEmail, password),
        20000,
        'operation_timeout',
      );

      await createOwnerTenantAndUserLink({
        uid: credential.user.uid,
        email: credential.user.email || cleanEmail,
        name,
        businessName,
        phone,
        businessType,
      });

      return { totpRequired: false, needsProfileSetup: false };
    },
    [createOwnerTenantAndUserLink],
  );

  const completeMerchantProfile = useCallback(
    async ({
      name,
      businessName,
      phone,
      businessType,
    }: CompleteProfileInput): Promise<MerchantAuthResult> => {
      const activeUser = auth.currentUser;
      if (!activeUser) {
        const err = new Error('আপনার সেশন পাওয়া যায়নি — অনুগ্রহ করে পুনরায় লগইন করুন।') as Error & {
          code?: string;
        };
        err.code = 'auth/requires-recent-login';
        throw err;
      }

      const existingSnap = await withTimeout(
        getDoc(doc(db, 'users', activeUser.uid)),
        10000,
        'operation_timeout',
      );
      if (existingSnap.exists()) {
        setReloadTick((prev) => prev + 1);
        return { totpRequired: false, needsProfileSetup: false };
      }

      const fallbackEmail = activeUser.email || `${activeUser.uid}@merchant.xonacall.web.app`;
      await createOwnerTenantAndUserLink({
        uid: activeUser.uid,
        email: fallbackEmail,
        name: name.trim() || activeUser.displayName || fallbackEmail.split('@')[0] || 'মালিক',
        businessName,
        phone,
        businessType,
      });

      setReloadTick((prev) => prev + 1);
      return { totpRequired: false, needsProfileSetup: false };
    },
    [createOwnerTenantAndUserLink],
  );

  const verifyTotpForSession = useCallback(async (rawCode: string): Promise<boolean> => {
    const activeUser = auth.currentUser;
    if (!activeUser) return false;
    const res = await verifyTotpRecord({
      targetDb: db,
      uid: activeUser.uid,
      rawCode,
    });
    if (res.disabledInDb) {
      setTotpEnabled(false);
    }
    if (res.ok) {
      setTotpVerified(true);
      writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, activeUser.uid, true);
    }
    return res.ok;
  }, []);

  const verifyAdminTotpForSession = useCallback(async (rawCode: string): Promise<boolean> => {
    const activeAdmin = adminAuth.currentUser;
    if (!activeAdmin) return false;
    const res = await verifyTotpRecord({
      targetDb: adminDb,
      uid: activeAdmin.uid,
      rawCode,
    });
    if (res.disabledInDb) {
      setAdminTotpEnabled(false);
    }
    if (res.ok) {
      setAdminTotpVerified(true);
      writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, activeAdmin.uid, true);
    }
    return res.ok;
  }, []);

  const refreshAuthUser = useCallback(async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload().catch(() => undefined);
      setUser(auth.currentUser);
    }
    setAuthVersion((v) => v + 1);
  }, []);

  const refreshAdminAuthUser = useCallback(async () => {
    if (adminAuth.currentUser) {
      await adminAuth.currentUser.reload().catch(() => undefined);
      setAdminUser(adminAuth.currentUser);
    }
    setAdminAuthVersion((v) => v + 1);
  }, []);

  const finalizeMerchantSignIn = useCallback(async (signedInUser: User): Promise<MerchantAuthResult> => {
    writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, null, false);
    setTotpVerified(false);
    setAuthVersion((v) => v + 1);

    const userSnap = await withTimeout(
      getDoc(doc(db, 'users', signedInUser.uid)),
      12000,
      'operation_timeout',
    );
    const needsProfileSetup = !userSnap.exists();

    let requiresTotp = false;
    try {
      const totpSnap = await withTimeout(
        getDoc(doc(db, 'users', signedInUser.uid, 'private', 'totp')),
        6000,
      );
      if (totpSnap.exists()) {
        const tData = totpSnap.data() as Partial<UserTotpRecord>;
        requiresTotp = tData.enabled === true && Boolean(tData.secret);
      }
    } catch {
      requiresTotp = false;
    }

    setTotpEnabled(requiresTotp);
    if (!requiresTotp) {
      setTotpVerified(true);
      writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, signedInUser.uid, true);
    }

    return { totpRequired: requiresTotp, needsProfileSetup };
  }, []);

  // Merchant Sign-In (never touches adminAuth; keeps orphan users signed in so onboarding can complete)
  const signIn = useCallback(
    async (email: string, password: string): Promise<MerchantAuthResult> => {
      const cleanEmail = email.trim().toLowerCase();
      setWrongPortalNotice(null);

      const cred = await withTimeout(
        signInWithEmailAndPassword(auth, cleanEmail, password),
        20000,
        'operation_timeout',
      );
      return finalizeMerchantSignIn(cred.user);
    },
    [finalizeMerchantSignIn],
  );

  // Merchant Google Sign-In (reuses existing account/tenant if UID matches; never creates duplicate tenant)
  const signInWithGoogle = useCallback(async (): Promise<MerchantAuthResult> => {
    setWrongPortalNotice(null);
    const provider = createGoogleProvider();
    const cred = await signInWithPopup(auth, provider);
    return finalizeMerchantSignIn(cred.user);
  }, [finalizeMerchantSignIn]);

  // Merchant conflict resolution: sign in with existing password, then link pending Google credential to same UID
  const completeGoogleLinkWithPassword = useCallback(
    async (
      email: string,
      password: string,
      googleCredential: AuthCredential,
    ): Promise<MerchantAuthResult> => {
      const cleanEmail = email.trim().toLowerCase();
      setWrongPortalNotice(null);
      const cred = await withTimeout(
        signInWithEmailAndPassword(auth, cleanEmail, password),
        20000,
        'operation_timeout',
      );
      try {
        await linkWithCredential(cred.user, googleCredential);
        await cred.user.reload().catch(() => undefined);
      } catch (linkErr) {
        const code = (linkErr as { code?: string })?.code ?? '';
        if (code !== 'auth/provider-already-linked') {
          throw linkErr;
        }
      }
      return finalizeMerchantSignIn(cred.user);
    },
    [finalizeMerchantSignIn],
  );

  const finalizeAdminSignIn = useCallback(
    async (signedInAdmin: User, emailForCheck?: string | null): Promise<AdminAuthResult> => {
      const cleanEmail = (emailForCheck || signedInAdmin.email || '').trim().toLowerCase();
      writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, null, false);
      setAdminTotpVerified(false);
      setAdminAuthVersion((v) => v + 1);

      const superAdmin = await checkIsSuperAdminOnDb(adminDb, cleanEmail);
      if (!superAdmin) {
        await rejectUnauthorizedAdmin(
          'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।',
        );
        return { isSuperAdmin: false, deniedAdmin: true };
      }

      setIsSuperAdmin(true);

      let requiresTotp = false;
      try {
        const totpSnap = await getDoc(doc(adminDb, 'users', signedInAdmin.uid, 'private', 'totp'));
        if (totpSnap.exists()) {
          const tData = totpSnap.data() as Partial<UserTotpRecord>;
          requiresTotp = tData.enabled === true && Boolean(tData.secret);
        }
      } catch {
        requiresTotp = false;
      }

      setAdminTotpEnabled(requiresTotp);
      if (!requiresTotp) {
        setAdminTotpVerified(true);
        writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, signedInAdmin.uid, true);
      }

      adminCheckInFlightRef.current = false;
      return { isSuperAdmin: true, deniedAdmin: false, totpRequired: requiresTotp };
    },
    [rejectUnauthorizedAdmin],
  );

  // Super Admin Sign-In (uses ONLY isolated adminAuth/adminDb; never signs out merchant `auth`)
  const signInAdmin = useCallback(
    async (email: string, password: string): Promise<AdminAuthResult> => {
      const cleanEmail = email.trim().toLowerCase();
      adminCheckInFlightRef.current = true;
      setAdminLoginNotice(null);

      try {
        const cred = await signInWithEmailAndPassword(adminAuth, cleanEmail, password);
        return await finalizeAdminSignIn(cred.user, cleanEmail);
      } catch (err) {
        adminCheckInFlightRef.current = false;
        throw err;
      }
    },
    [finalizeAdminSignIn],
  );

  // Super Admin Google Sign-In (strictly isolated on adminAuth/adminDb)
  const signInAdminWithGoogle = useCallback(async (): Promise<AdminAuthResult> => {
    adminCheckInFlightRef.current = true;
    setAdminLoginNotice(null);
    try {
      const provider = createGoogleProvider();
      const cred = await signInWithPopup(adminAuth, provider);
      return await finalizeAdminSignIn(cred.user, cred.user.email);
    } catch (err) {
      adminCheckInFlightRef.current = false;
      throw err;
    }
  }, [finalizeAdminSignIn]);

  // Super Admin conflict resolution: verify existing password, then link pending Google credential to same UID
  const completeAdminGoogleLinkWithPassword = useCallback(
    async (
      email: string,
      password: string,
      googleCredential: AuthCredential,
    ): Promise<AdminAuthResult> => {
      const cleanEmail = email.trim().toLowerCase();
      adminCheckInFlightRef.current = true;
      setAdminLoginNotice(null);
      try {
        const cred = await signInWithEmailAndPassword(adminAuth, cleanEmail, password);
        try {
          await linkWithCredential(cred.user, googleCredential);
          await cred.user.reload().catch(() => undefined);
        } catch (linkErr) {
          const code = (linkErr as { code?: string })?.code ?? '';
          if (code !== 'auth/provider-already-linked') {
            throw linkErr;
          }
        }
        return await finalizeAdminSignIn(cred.user, cleanEmail);
      } catch (err) {
        adminCheckInFlightRef.current = false;
        throw err;
      }
    },
    [finalizeAdminSignIn],
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    await sendPasswordResetEmail(auth, cleanEmail);
  }, []);

  const sendAdminPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    await sendPasswordResetEmail(adminAuth, cleanEmail);
  }, []);

  // Merchant Sign-Out (isolated — never signs out adminAuth)
  const logOut = useCallback(async () => {
    writeStoredTotpVerified(MERCHANT_TOTP_SESSION_KEY, null, false);
    await signOut(auth);
    setTotpEnabled(false);
    setTotpVerified(false);
    setWrongPortalNotice(null);
    setUserLink(null);
    setTenant(null);
    setStaffProfile(null);
    setFirestoreError(null);
  }, []);

  // Admin Sign-Out (isolated — never signs out merchant auth)
  const logOutAdmin = useCallback(async () => {
    adminCheckInFlightRef.current = false;
    writeStoredTotpVerified(ADMIN_TOTP_SESSION_KEY, null, false);
    await signOut(adminAuth);
    setIsSuperAdmin(false);
    setAdminTotpEnabled(false);
    setAdminTotpVerified(false);
    setAdminLoginNotice(null);
  }, []);

  const isStaff = userLink?.role === 'staff';
  const totpRequired = Boolean(user && totpEnabled && !totpVerified);
  const adminTotpRequired = Boolean(adminUser && isSuperAdmin && adminTotpEnabled && !adminTotpVerified);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        profileLoading,
        isStaff,
        userLink,
        tenant,
        staffProfile,
        firestoreError,
        totpEnabled,
        totpVerified,
        totpRequired,
        totpConfigLoading,
        verifyTotpForSession,
        markTotpVerifiedForSession,
        retryProfile,
        sendPasswordReset,
        signUp,
        completeMerchantProfile,
        signIn,
        signInWithGoogle,
        completeGoogleLinkWithPassword,
        authVersion,
        refreshAuthUser,
        logOut,

        adminUser,
        adminAuthReady,
        adminProfileLoading,
        isSuperAdmin,
        adminLoginNotice,
        adminTotpEnabled,
        adminTotpVerified,
        adminTotpRequired,
        adminTotpConfigLoading,
        verifyAdminTotpForSession,
        markAdminTotpVerifiedForSession,
        clearAdminLoginNotice,
        rejectUnauthorizedAdmin,
        signInAdmin,
        signInAdminWithGoogle,
        completeAdminGoogleLinkWithPassword,
        adminAuthVersion,
        refreshAdminAuthUser,
        sendAdminPasswordReset,
        logOutAdmin,

        wrongPortalNotice,
        clearWrongPortalNotice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
