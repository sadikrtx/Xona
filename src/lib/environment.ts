import type { FirebaseOptions } from 'firebase/app';
import productionFirebaseConfig from '../../firebase-applet-config.json';

export type AppEnvironment = 'production' | 'test';

/**
 * Strict allowlist of production hostnames.
 * Every other hostname (xona-call-test.web.app, AI Studio preview, localhost, etc.)
 * fails safe to TEST — there is intentionally NO manual switch or override.
 */
export const PRODUCTION_HOSTNAMES = [
  'xonacall.web.app',
  'xonacall.firebaseapp.com',
] as const;

export const PRODUCTION_APP_ORIGIN = 'https://xonacall.web.app';
export const TEST_APP_ORIGIN = 'https://xona-call-test.web.app';

export const PRODUCTION_WORKER_URL = 'https://xona.muktasadik8.workers.dev';
export const TEST_WORKER_URL = 'https://xona-test.muktasadik8.workers.dev';
export const PRODUCTION_WORKER_HOSTS = ['xona.muktasadik8.workers.dev'] as const;

export const PRODUCTION_FIREBASE_CONFIG: FirebaseOptions = {
  ...productionFirebaseConfig,
};

export const TEST_FIREBASE_CONFIG: FirebaseOptions = {
  apiKey: 'AIzaSyASvdc8hiK5_Yzb_XUSxhvTf0acuqDNEeU',
  authDomain: 'xona-call-test.firebaseapp.com',
  projectId: 'xona-call-test',
  storageBucket: 'xona-call-test.firebasestorage.app',
  messagingSenderId: '486271136919',
  appId: '1:486271136919:web:da2652f55e3a888934e5d2',
  measurementId: 'G-88Y0EP44PY',
};

export function detectAppEnvironment(hostname?: string): AppEnvironment {
  const rawHost =
    typeof hostname === 'string'
      ? hostname
      : typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : '';

  const normalized = rawHost.trim().toLowerCase();
  if ((PRODUCTION_HOSTNAMES as readonly string[]).includes(normalized)) {
    return 'production';
  }
  return 'test';
}

export const APP_ENV: AppEnvironment = detectAppEnvironment();
export const IS_PRODUCTION: boolean = APP_ENV === 'production';
export const IS_TEST: boolean = APP_ENV === 'test';

export const ACTIVE_FIREBASE_CONFIG: FirebaseOptions = IS_PRODUCTION
  ? PRODUCTION_FIREBASE_CONFIG
  : TEST_FIREBASE_CONFIG;

export const ACTIVE_FIREBASE_PROJECT_ID: string =
  ACTIVE_FIREBASE_CONFIG.projectId || (IS_PRODUCTION ? 'xonacall' : 'xona-call-test');

export const ACTIVE_APP_ORIGIN: string = IS_PRODUCTION
  ? PRODUCTION_APP_ORIGIN
  : TEST_APP_ORIGIN;

/**
 * Returns true if the supplied URL points to a known production Worker host.
 * Used to strictly block TEST from saving or calling the production Worker.
 */
export function isProductionWorkerUrl(url: string): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.trim().toLowerCase();
    return (PRODUCTION_WORKER_HOSTS as readonly string[]).includes(host);
  } catch {
    return trimmed.toLowerCase().includes('xona.muktasadik8.workers.dev');
  }
}

/**
 * Default Brain Worker URL by environment.
 * Production uses the live Worker; TEST uses VITE_TEST_WORKER_URL (if non-prod) or TEST_WORKER_URL
 * so TEST can NEVER accidentally send calls, billing, or support traffic to the production Worker.
 */
const envTestWorker =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_TEST_WORKER_URL === 'string'
    ? import.meta.env.VITE_TEST_WORKER_URL.trim().replace(/\/+$/, '')
    : '';

const resolvedTestWorkerUrl =
  envTestWorker && !isProductionWorkerUrl(envTestWorker) ? envTestWorker : TEST_WORKER_URL;

export const DEFAULT_WORKER_URL_FOR_ENV: string = IS_PRODUCTION
  ? PRODUCTION_WORKER_URL
  : resolvedTestWorkerUrl;

/**
 * Sanitizes a configured Worker URL for the active environment.
 * On TEST, if empty or pointing to a production Worker URL, resolves to TEST_WORKER_URL so production is never called.
 */
export function sanitizeWorkerUrlForEnv(url: string | null | undefined): string {
  const clean = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';
  if (!clean) return IS_TEST ? resolvedTestWorkerUrl : '';
  if (IS_TEST && isProductionWorkerUrl(clean)) {
    return resolvedTestWorkerUrl;
  }
  return clean;
}

export const ENVIRONMENT_LABEL_BN: string = IS_PRODUCTION ? 'প্রোডাকশন' : 'TEST';
