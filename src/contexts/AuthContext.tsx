import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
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

interface SignUpInput {
  name: string;
  businessName: string;
  email: string;
  password: string;
}

interface AuthResult {
  isSuperAdmin: boolean;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  profileLoading: boolean;
  isSuperAdmin: boolean;
  isStaff: boolean;
  userLink: UserLinkRecord | null;
  tenant: TenantRecord | null;
  staffProfile: StaffMemberRecord | null;
  firestoreError: string | null;
  retryProfile: () => void;
  signUp: (input: SignUpInput) => Promise<AuthResult>;
  signIn: (email: string, password: string) => Promise<AuthResult>;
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
  const [userLink, setUserLink] = useState<UserLinkRecord | null>(null);
  const [tenant, setTenant] = useState<TenantRecord | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffMemberRecord | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const retryProfile = useCallback(() => {
    setFirestoreError(null);
    setReloadTick((prev) => prev + 1);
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
      if (
        errCode === 'permission-denied' ||
        message.toLowerCase().includes('missing or insufficient permissions')
      ) {
        setFirestoreError(
          'Firestore অ্যাক্সেস অনুমোদিত নয়। Firebase Console (xona-bd → Firestore Database → Rules) থেকে প্রজেক্টের firestore.rules পাবলিশ করে আবার চেষ্টা করুন।',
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
        setIsSuperAdmin(superAdmin);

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
    async ({ name, businessName, email, password }: SignUpInput): Promise<AuthResult> => {
      const cleanName = name.trim().slice(0, 100);
      const cleanBusiness = businessName.trim().slice(0, 120);
      const cleanEmail = email.trim().toLowerCase().slice(0, 254);

      const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const uid = credential.user.uid;
      const tenantId = generateTenantId();

      const batch = writeBatch(db);
      const tenantRef = doc(db, 'tenants', tenantId);
      const userRef = doc(db, 'users', uid);

      const tenantPayload = {
        tenantId,
        businessName: cleanBusiness,
        ownerUid: uid,
        ownerName: cleanName,
        ownerEmail: cleanEmail,
        plan: 'trial' as const,
        minutesBalance: 0,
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

      return { isSuperAdmin: superAdmin };
    },
    [ensureSiteSettingsExists],
  );

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    const cleanEmail = email.trim().toLowerCase();
    await signInWithEmailAndPassword(auth, cleanEmail, password);
    const superAdmin = await checkIsSuperAdmin(cleanEmail);
    setIsSuperAdmin(superAdmin);
    return { isSuperAdmin: superAdmin };
  }, []);

  const logOut = useCallback(async () => {
    await signOut(auth);
    setIsSuperAdmin(false);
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
        isStaff,
        userLink,
        tenant,
        staffProfile,
        firestoreError,
        retryProfile,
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
