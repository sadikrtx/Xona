import { initializeApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import { ACTIVE_FIREBASE_CONFIG, ACTIVE_FIREBASE_PROJECT_ID, APP_ENV } from './environment';

// Primary Firebase App ([DEFAULT]) — exclusively for Merchant / Staff & public sessions
// Automatically isolated by hostname: xonacall (PRODUCTION) vs xona-call-test (TEST).
const app = initializeApp(ACTIVE_FIREBASE_CONFIG);
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true,
});
export const auth = getAuth(app);

// Secondary isolated Firebase App — exclusively for Super Admin Console.
// Firebase Auth keys IndexedDB storage per app name, keeping /admin sessions strictly isolated
// from /app merchant sessions across same-tab navigation, reloads, and multi-tab browsing.
const adminApp = initializeApp(ACTIVE_FIREBASE_CONFIG, `xona-admin-${APP_ENV}`);
export const adminDb = initializeFirestore(adminApp, {
  experimentalAutoDetectLongPolling: true,
});
export const adminAuth = getAuth(adminApp);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  targetAuth: Auth,
): FirestoreErrorInfo {
  const current = targetAuth.currentUser;
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: current?.uid,
      email: current?.email,
      emailVerified: current?.emailVerified,
      isAnonymous: current?.isAnonymous,
      tenantId: current?.tenantId,
      providerInfo:
        current?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path, auth);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function handleAdminFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path, adminAuth);
  console.error('Admin Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn(
        `Firestore connection unavailable for project "${ACTIVE_FIREBASE_PROJECT_ID}". Verify Cloud Firestore API is enabled, the (default) database exists, and API key restrictions allow firestore.googleapis.com.`,
      );
    }
  }
}

void testConnection();

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutCode = 'operation_timeout',
): Promise<T> {
  let timerId: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = window.setTimeout(() => {
      const err = new Error(timeoutCode) as Error & { code?: string };
      err.code = timeoutCode;
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}

export function translateAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code)
      : '';
  const message = error instanceof Error ? error.message.toLowerCase() : '';

  if (code === 'operation_timeout' || code === 'auth/timeout' || message.includes('operation_timeout')) {
    return 'সংযোগে বেশি সময় লাগছে। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।';
  }

  if (
    code === 'unavailable' ||
    message.includes('the client is offline') ||
    message.includes('permission denied on the service')
  ) {
    return `Firestore সার্ভারে সংযোগ করা যাচ্ছে না (${ACTIVE_FIREBASE_PROJECT_ID})। Firebase Console থেকে Firestore Database (default) তৈরি ও Cloud Firestore API চালু আছে কিনা নিশ্চিত করুন।`;
  }

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
      return 'ইমেইল বা পাসওয়ার্ড ভুল হয়েছে। অনুগ্রহ করে যাচাই করে আবার চেষ্টা করুন।';
    case 'auth/missing-password':
      return 'আপনার পাসওয়ার্ড লিখুন।';
    case 'auth/user-not-found':
      return 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি।';
    case 'auth/email-already-in-use':
      return 'এই ইমেইল দিয়ে আগেই একটি অ্যাকাউন্ট খোলা হয়েছে।';
    case 'auth/invalid-email':
    case 'auth/invalid-recipient-email':
      return 'সঠিক ইমেইল ঠিকানা লিখুন।';
    case 'auth/missing-email':
      return 'আপনার ইমেইল ঠিকানা লিখুন।';
    case 'auth/weak-password':
      return 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।';
    case 'auth/too-many-requests':
      return 'অনেকবার ভুল চেষ্টা হয়েছে। নিরাপত্তা কারণে কিছুক্ষণ পর আবার চেষ্টা করুন।';
    case 'auth/user-disabled':
      return 'এই অ্যাকাউন্টটি সাময়িকভাবে বন্ধ রাখা হয়েছে।';
    case 'auth/user-token-expired':
    case 'auth/requires-recent-login':
      return 'সেশনের মেয়াদ শেষ হয়েছে — অনুগ্রহ করে পুনরায় লগইন করুন।';
    case 'auth/expired-action-code':
    case 'auth/invalid-action-code':
      return 'রিসেট বা যাচাই লিংকটির মেয়াদ শেষ অথবা অকার্যকর হয়ে গেছে।';
    case 'auth/network-request-failed':
      return 'ইন্টারনেট সংযোগ বিচ্ছিন্ন। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।';
    case 'auth/operation-not-allowed':
      return 'ইমেইল ও পাসওয়ার্ড লগইন এখনও সক্রিয় করা হয়নি। Firebase Console থেকে Email/Password সাইন-ইন চালু করুন।';
    default:
      if (message.includes('no_merchant_profile')) {
        return 'এই অ্যাকাউন্টে এখনো ব্যবসার প্রোফাইল সম্পূর্ণ করা হয়নি। নিচের ফর্ম থেকে প্রোফাইল সম্পূর্ণ করুন।';
      }
      return 'প্রক্রিয়াটি সম্পন্ন করা যায়নি। ইমেইল, পাসওয়ার্ড ও ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।';
  }
}
