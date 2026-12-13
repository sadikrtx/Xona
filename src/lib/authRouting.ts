const DEFAULT_MERCHANT_DESTINATION = '/app';

/**
 * Validates and normalizes an internal post-login destination path for merchant users.
 * Blocks protocol-relative ("//"), external URLs, and auth/admin routes to prevent loops or open redirects.
 */
export function sanitizeReturnToPath(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') {
    return DEFAULT_MERCHANT_DESTINATION;
  }

  let decoded = raw.trim();
  if (!decoded) return DEFAULT_MERCHANT_DESTINATION;

  try {
    if (decoded.startsWith('%2F') || decoded.startsWith('%2f')) {
      decoded = decodeURIComponent(decoded).trim();
    }
  } catch {
    return DEFAULT_MERCHANT_DESTINATION;
  }

  // Must start with a single "/" and never "//" or backslash tricks
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.startsWith('/\\')) {
    return DEFAULT_MERCHANT_DESTINATION;
  }

  // Disallow control characters / whitespace injection
  if (/[\r\n\t\0]/.test(decoded)) {
    return DEFAULT_MERCHANT_DESTINATION;
  }

  const pathname = decoded.split(/[?#]/)[0].toLowerCase();

  // Never bounce back into login/signup or cross into /admin
  if (
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  ) {
    return DEFAULT_MERCHANT_DESTINATION;
  }

  // Allow safe internal app & invite routes
  if (
    pathname === '/app' ||
    pathname.startsWith('/app/') ||
    pathname.startsWith('/invite/')
  ) {
    return decoded;
  }

  return DEFAULT_MERCHANT_DESTINATION;
}

export function extractReturnTo(
  search: string,
  locationState: unknown,
): string {
  const params = new URLSearchParams(search);
  const queryTarget = params.get('returnTo') || params.get('next');
  if (queryTarget) {
    return sanitizeReturnToPath(queryTarget);
  }

  if (
    locationState &&
    typeof locationState === 'object' &&
    'from' in locationState &&
    typeof (locationState as { from?: unknown }).from === 'string'
  ) {
    return sanitizeReturnToPath((locationState as { from: string }).from);
  }

  return DEFAULT_MERCHANT_DESTINATION;
}

export function buildLoginRedirectUrl(intendedFullPath: string): string {
  const safeTarget = sanitizeReturnToPath(intendedFullPath);
  if (safeTarget === DEFAULT_MERCHANT_DESTINATION) {
    return '/login';
  }
  return `/login?returnTo=${encodeURIComponent(safeTarget)}`;
}
