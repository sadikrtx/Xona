import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { ensureOwnerStaffRecord } from '../lib/staffUtils';
import type { StaffMemberRecord, TenantRecord, UserLinkRecord } from '../types/xona';
import { useSiteSettings } from './SiteSettingsContext';

export type PortalMode = 'merchant' | 'admin';

const PORTAL_STORAGE_KEY = 'xona-portal-session';

function readStoredPortalMode(uid?: string | null): PortalMode | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PORTAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: unknown; mode?: unknown };
    if (parsed.uid === uid && (parsed.mode === 'merchant' || parsed.mode === 'admin')) {
      return parsed.mode;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredPortalMode(uid: string | null | undefined, mode: PortalMode | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!uid || !mode) {
      window.sessionStorage.removeItem(PORTAL_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(PORTAL_STORAGE_KEY, JSON.stringify({ uid, mode }));
  } catch {
    // Ignore storage unavailability
  }
}

interface SignUpInput {
  name: string;
  businessName: string;
  phone: string;
  businessType: string;
  email: string;
  password: string;
}

interface AuthResult {
  isSuperAdmin: boolean;
  deniedAdmin?: boolean;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profileLoading: boolean;
  isSuperAdmin: boolean;
  portalMode: PortalMode | null;
  wrongPortalNotice: string | null;
  adminLoginNotice: string | null;
  isStaff: boolean;
  userLink: UserLinkRecord | null;
  tenant: TenantRecord | null;
  staffProfile: StaffMemberRecord | null;
  firestoreError: string | null;
  retryProfile: () => void;
  setPortalModeForSession: (mode: PortalMode) => void;
  showWrongPortalNotice: (msg: string) => void;
  clearWrongPortalNotice: () => void;
  clearAdminLoginNotice: () => void;
  rejectUnauthorizedAdmin: (msg?: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<AuthResult>;
  signIn: (email: string, password: string, targetPortal?: PortalMode) => Promise<AuthResult>;
  logOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function generateTenantId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `tn_${Date.now().toString(36)}_${rand}`;
}

async function checkIsSuperAdmin(email?: string | null): Promise<boolean> {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  try {
    const snap = await getDoc(doc(db, 'settings', 'superAdmins'));
    if (!snap.exists()) return false;
    const data = snap.data();
    if (!Array.isArray(data?.emails)) return false;
    return data.emails.some(
      (entry: unknown) => typeof entry === 'string' && entry.trim().toLowerCase() === normalized,
    );
  } catch {
    // Non-admin users receive permission-denied on settings/superAdmins by design (PII isolation)
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { ensureSiteSettingsExists } = useSiteSettings();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [portalMode, setPortalMode] = useState<PortalMode | null>(null);
  const [wrongPortalNotice, setWrongPortalNotice] = useState<string | null>(null);
  const [adminLoginNotice, setAdminLoginNotice] = useState<string | null>(null);
  const [userLink, setUserLink] = useState<UserLinkRecord | null>(null);
  const [tenant, setTenant] = useState<TenantRecord | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffMemberRecord | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const pendingPortalRef = useRef<PortalMode | null>(null);
  const adminCheckInFlightRef = useRef(false);

  const retryProfile = useCallback(() => {
    setFirestoreError(null);
    setReloadTick((prev) => prev + 1);
  }, []);

  const setPortalModeForSession = useCallback(
    (mode: PortalMode) => {
      const uid = auth.currentUser?.uid ?? user?.uid;
      if (uid) {
        writeStoredPortalMode(uid, mode);
      }
      setPortalMode(mode);
    },
    [user?.uid],
  );

  const showWrongPortalNotice = useCallback((msg: string) => {
    setWrongPortalNotice(msg);
  }, []);

  const clearWrongPortalNotice = useCallback(() => {
    setWrongPortalNotice(null);
  }, []);

  const clearAdminLoginNotice = useCallback(() => {
    setAdminLoginNotice(null);
  }, []);

  const rejectUnauthorizedAdmin = useCallback(async (msg?: string) => {
    const notice =
      msg ||
      'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।';
    setAdminLoginNotice(notice);
    pendingPortalRef.current = null;
    adminCheckInFlightRef.current = false;
    writeStoredPortalMode(null, null);
    setPortalMode(null);
    setIsSuperAdmin(false);
    setUserLink(null);
    setTenant(null);
    setStaffProfile(null);
    setFirestoreError(null);
    await signOut(auth);
  }, []);

  useEffect(() => {
    let unsubscribeUserDoc: (() => void) | null = null;
    let unsubscribeTenant: (() => void) | null = null;
    let unsubscribeStaffSelf: (() => void) | null = null;
    let currentTenantId: string | null = null;
    let setupCheckedForTenantId: string | null = null;
    let ownerStaffEnsuredForTenantId: string | null = null;
    let active = true;

    const cleanupListeners = () => {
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
      ownerStaffEnsuredForTenantId = null;
    };

    const reportListenerError = (error: unknown, path: string) => {
      if (!active) return;
      const errCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: string }).code)
          : '';
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Firestore listener error on ${path}:`, message);
      const lower = message.toLowerCase();
      if (lower.includes('permission denied on the service') || errCode === 'unavailable' || lower.includes('offline')) {
        setFirestoreError(
          'Firestore ডাটাবেসে সংযোগ পাওয়া যায়নি। Firebase Console (xonacall) থেকে Firestore Database (default) তৈরি, Cloud Firestore API সক্রিয়, এবং API Key-তে সীমাবদ্ধতা নেই কিনা নিশ্চিত করুন।',
        );
      } else if (
        errCode === 'permission-denied' ||
        lower.includes('missing or insufficient permissions')
      ) {
        setFirestoreError(
          'Firestore অ্যাক্সেস অনুমোদিত নয়। Firebase Console (xonacall → Firestore Database → Rules) থেকে প্রজেক্টের firestore.rules পাবলিশ করে আবার চেষ্টা করুন।',
        );
      } else {
        setFirestoreError('ডাটাবেস থেকে আপনার প্রোফাইল লোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
      setProfileLoading(false);
      setAuthReady(true);
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      cleanupListeners();

      if (!active) return;
      setUser(firebaseUser);
      setFirestoreError(null);

      if (!firebaseUser) {
        setIsSuperAdmin(false);
        setPortalMode(null);
        setUserLink(null);
        setTenant(null);
        setStaffProfile(null);
        setProfileLoading(false);
        setAuthReady(true);
        return;
      }

      setProfileLoading(true);

      try {
        void ensureSiteSettingsExists();

        const superAdmin = await checkIsSuperAdmin(firebaseUser.email);
        if (!active) return;

        // If an admin sign-in attempt is rejecting a non-admin right now, abort cleanly
        if (adminCheckInFlightRef.current && pendingPortalRef.current === 'admin' && !superAdmin) {
          setIsSuperAdmin(false);
          setProfileLoading(false);
          setAuthReady(true);
          return;
        }

        setIsSuperAdmin(superAdmin);

        const storedMode = readStoredPortalMode(firebaseUser.uid);
        if (pendingPortalRef.current) {
          const decided: PortalMode =
            pendingPortalRef.current === 'admin' && !superAdmin
              ? 'merchant'
              : pendingPortalRef.current;
          writeStoredPortalMode(firebaseUser.uid, decided);
          setPortalMode(decided);
          pendingPortalRef.current = null;
        } else if (storedMode) {
          const safeStored: PortalMode =
            storedMode === 'admin' && !superAdmin ? 'merchant' : storedMode;
          if (safeStored !== storedMode) {
            writeStoredPortalMode(firebaseUser.uid, safeStored);
          }
          setPortalMode(safeStored);
        } else {
          setPortalMode(null);
        }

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
                  if (tenantSnap.exists()) {
                    const data = tenantSnap.data() as TenantRecord;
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
                  } else {
                    setTenant(null);
                  }
                  setProfileLoading(false);
                  setAuthReady(true);
                },
                (error) => {
                  reportListenerError(error, tenantPath);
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
            reportListenerError(error, userDocPath);
          },
        );
      } catch (err) {
        console.warn('Auth profile load error:', err);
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

  const signUp = useCallback(
    async ({
      name,
      businessName,
      phone,
      businessType,
      email,
      password,
    }: SignUpInput): Promise<AuthResult> => {
      const cleanName = name.trim().slice(0, 100);
      const cleanBusiness = businessName.trim().slice(0, 120);
      const cleanPhone = phone.trim().slice(0, 30);
      const cleanBusinessType = businessType.trim().slice(0, 80);
      const cleanEmail = email.trim().toLowerCase().slice(0, 254);

      pendingPortalRef.current = 'merchant';
      setAdminLoginNotice(null);

      let initialTrialMinutes = 5;
      try {
        const launchSnap = await getDoc(doc(db, 'settings', 'launch'));
        if (launchSnap.exists()) {
          const configured = Number(launchSnap.data()?.trialMinutes);
          if (Number.isFinite(configured) && configured >= 0 && configured <= 60) {
            initialTrialMinutes = Math.round(configured);
          }
        }
      } catch {
        initialTrialMinutes = 5;
      }

      const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const uid = credential.user.uid;
      const tenantId = generateTenantId();

      writeStoredPortalMode(uid, 'merchant');
      setPortalMode('merchant');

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
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `tenants/${tenantId}`);
      }

      await ensureSiteSettingsExists();

      const superAdmin = await checkIsSuperAdmin(cleanEmail);
      setIsSuperAdmin(superAdmin);

      return { isSuperAdmin: superAdmin, deniedAdmin: false };
    },
    [ensureSiteSettingsExists],
  );

  const signIn = useCallback(
    async (
      email: string,
      password: string,
      targetPortal: PortalMode = 'merchant',
    ): Promise<AuthResult> => {
      const cleanEmail = email.trim().toLowerCase();
      pendingPortalRef.current = targetPortal;
      adminCheckInFlightRef.current = targetPortal === 'admin';
      setWrongPortalNotice(null);
      setAdminLoginNotice(null);

      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const superAdmin = await checkIsSuperAdmin(cleanEmail);

        if (targetPortal === 'admin') {
          if (!superAdmin) {
            await rejectUnauthorizedAdmin(
              'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।',
            );
            return { isSuperAdmin: false, deniedAdmin: true };
          }
          writeStoredPortalMode(cred.user.uid, 'admin');
          setPortalMode('admin');
          setIsSuperAdmin(true);
          adminCheckInFlightRef.current = false;
          pendingPortalRef.current = null;
          return { isSuperAdmin: true, deniedAdmin: false };
        }

        // Merchant portal entry: even an allow-listed owner stays strictly in merchant mode
        writeStoredPortalMode(cred.user.uid, 'merchant');
        setPortalMode('merchant');
        setIsSuperAdmin(superAdmin);
        adminCheckInFlightRef.current = false;
        pendingPortalRef.current = null;
        return { isSuperAdmin: superAdmin, deniedAdmin: false };
      } catch (err) {
        adminCheckInFlightRef.current = false;
        pendingPortalRef.current = null;
        throw err;
      }
    },
    [rejectUnauthorizedAdmin],
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    await sendPasswordResetEmail(auth, cleanEmail);
  }, []);

  const logOut = useCallback(async () => {
    pendingPortalRef.current = null;
    adminCheckInFlightRef.current = false;
    writeStoredPortalMode(null, null);
    await signOut(auth);
    setPortalMode(null);
    setIsSuperAdmin(false);
    setWrongPortalNotice(null);
    setAdminLoginNotice(null);
    setUserLink(null);
    setTenant(null);
    setStaffProfile(null);
    setFirestoreError(null);
  }, []);

  const isStaff = userLink?.role === 'staff';

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        profileLoading,
        isSuperAdmin,
        portalMode,
        wrongPortalNotice,
        adminLoginNotice,
        isStaff,
        userLink,
        tenant,
        staffProfile,
        firestoreError,
        retryProfile,
        setPortalModeForSession,
        showWrongPortalNotice,
        clearWrongPortalNotice,
        clearAdminLoginNotice,
        rejectUnauthorizedAdmin,
        sendPasswordReset,
        signUp,
        signIn,
        logOut,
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
