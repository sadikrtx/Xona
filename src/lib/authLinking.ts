import {
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  unlink,
  updatePassword,
  type AuthCredential,
  type User,
} from 'firebase/auth';

export interface LinkedProviderSummary {
  hasGoogle: boolean;
  hasPassword: boolean;
  googleEmail: string | null;
  providerIds: string[];
}

export interface PendingGoogleLink {
  email: string;
  credential: AuthCredential;
}

export function createGoogleProvider(loginHintEmail?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  const params: Record<string, string> = { prompt: 'select_account' };
  const cleanHint = loginHintEmail?.trim().toLowerCase();
  if (cleanHint && cleanHint.includes('@')) {
    params.login_hint = cleanHint;
  }
  provider.setCustomParameters(params);
  return provider;
}

export function getLinkedProviders(user: User | null | undefined): LinkedProviderSummary {
  const list = user?.providerData ?? [];
  const providerIds = list.map((p) => p.providerId).filter(Boolean);
  const googleInfo = list.find((p) => p.providerId === 'google.com');
  return {
    hasGoogle: providerIds.includes('google.com'),
    hasPassword: providerIds.includes('password'),
    googleEmail: googleInfo?.email ?? null,
    providerIds,
  };
}

function makeCodedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export function extractPendingGoogleLink(error: unknown): PendingGoogleLink | null {
  if (!error || typeof error !== 'object') return null;
  const errObj = error as { code?: string; customData?: { email?: unknown } };
  if (errObj.code !== 'auth/account-exists-with-different-credential') return null;
  const email =
    typeof errObj.customData?.email === 'string'
      ? errObj.customData.email.trim().toLowerCase()
      : '';
  const credential = GoogleAuthProvider.credentialFromError(
    error as Parameters<typeof GoogleAuthProvider.credentialFromError>[0],
  );
  if (!email || !credential) return null;
  return { email, credential };
}

export async function linkPasswordToCurrentAccount(user: User, newPassword: string): Promise<void> {
  const cleanEmail = user.email?.trim().toLowerCase();
  if (!cleanEmail) {
    throw makeCodedError('auth/missing-email', 'অ্যাকাউন্টে ইমেইল ঠিকানা পাওয়া যায়নি।');
  }
  const emailCred = EmailAuthProvider.credential(cleanEmail, newPassword);
  await linkWithCredential(user, emailCred);
  await user.reload().catch(() => undefined);
}

export async function reauthWithGooglePopup(user: User): Promise<void> {
  const provider = createGoogleProvider(user.email);
  await reauthenticateWithPopup(user, provider);
}

export async function linkGoogleToCurrentAccount(user: User): Promise<void> {
  const expectedEmail = user.email?.trim().toLowerCase();
  const provider = createGoogleProvider(expectedEmail);
  try {
    await linkWithPopup(user, provider);
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/requires-recent-login') {
      throw err;
    }
    throw err;
  }

  await user.reload().catch(() => undefined);

  // Guard against linking a Google account with a different email than the primary account email
  if (expectedEmail) {
    const linkedGoogle = user.providerData.find((p) => p.providerId === 'google.com');
    const googleEmail = linkedGoogle?.email?.trim().toLowerCase();
    if (googleEmail && googleEmail !== expectedEmail) {
      await unlink(user, 'google.com').catch(() => undefined);
      await user.reload().catch(() => undefined);
      throw makeCodedError(
        'auth/account-mismatch-email',
        `একই ইমেইল (${expectedEmail}) দিয়ে Google যুক্ত করুন।`,
      );
    }
  }
}

export async function unlinkGoogleFromCurrentAccount(user: User): Promise<void> {
  const summary = getLinkedProviders(user);
  if (!summary.hasGoogle) {
    throw makeCodedError('auth/no-such-provider', 'Google অ্যাকাউন্টটি যুক্ত নেই।');
  }
  if (!summary.hasPassword) {
    throw makeCodedError(
      'auth/password-required-before-unlink',
      'Google সংযোগ বিচ্ছিন্ন করার আগে অবশ্যই পাসওয়ার্ড সেট করুন।',
    );
  }
  await unlink(user, 'google.com');
  await user.reload().catch(() => undefined);
}

export async function changePasswordWithReauth(
  user: User,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const cleanEmail = user.email?.trim().toLowerCase();
  if (!cleanEmail) {
    throw makeCodedError('auth/missing-email', 'অ্যাকাউন্টে ইমেইল ঠিকানা পাওয়া যায়নি।');
  }
  const cred = EmailAuthProvider.credential(cleanEmail, currentPassword);
  await reauthenticateWithCredential(user, cred);
  await updatePassword(user, newPassword);
  await user.reload().catch(() => undefined);
}
