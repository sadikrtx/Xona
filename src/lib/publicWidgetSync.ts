import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import type {
  TenantRecord,
  TenantWidgetSettings,
  WidgetColorOption,
  WidgetPositionOption,
} from '../types/xona';

export const DEFAULT_WIDGET_SETTINGS: TenantWidgetSettings = {
  color: 'teal',
  position: 'bottom-right',
  welcomeText: 'কল করে কথা বলুন',
};

export function normalizeWidgetSettings(
  settings?: Partial<TenantWidgetSettings> | null,
): TenantWidgetSettings {
  const color: WidgetColorOption =
    settings?.color === 'marigold' || settings?.color === 'dark' || settings?.color === 'teal'
      ? settings.color
      : DEFAULT_WIDGET_SETTINGS.color;
  const position: WidgetPositionOption =
    settings?.position === 'bottom-left' || settings?.position === 'bottom-right'
      ? settings.position
      : DEFAULT_WIDGET_SETTINGS.position;
  const welcomeText =
    typeof settings?.welcomeText === 'string'
      ? settings.welcomeText.trim().slice(0, 160)
      : DEFAULT_WIDGET_SETTINGS.welcomeText;

  return { color, position, welcomeText };
}

export function buildPublicWidgetPayload(
  tenant: TenantRecord,
  widgetKey: string,
  overrides?: {
    businessName?: string;
    botName?: string;
    widgetSettings?: Partial<TenantWidgetSettings>;
  },
) {
  const ws = normalizeWidgetSettings(overrides?.widgetSettings ?? tenant.widgetSettings);
  const businessName = (overrides?.businessName ?? tenant.businessName ?? 'Xona')
    .trim()
    .slice(0, 120) || 'Xona';
  const botName = (overrides?.botName ?? tenant.aiSettings?.botName ?? 'AI সহকারী')
    .trim()
    .slice(0, 80) || 'AI সহকারী';

  const maxDur = tenant.abuseSettings?.maxCallDurationMinutes;
  const rateLimit = tenant.abuseSettings?.widgetRateLimitPerMinute;

  return {
    widgetKey,
    tenantId: tenant.tenantId,
    businessName,
    botName,
    color: ws.color,
    position: ws.position,
    welcomeText: ws.welcomeText,
    ...(typeof maxDur === 'number' && Number.isFinite(maxDur) && maxDur >= 1 && maxDur <= 60
      ? { maxCallDurationMinutes: Math.round(maxDur) }
      : {}),
    ...(typeof rateLimit === 'number' && Number.isFinite(rateLimit) && rateLimit >= 1 && rateLimit <= 60
      ? { widgetRateLimitPerMinute: Math.round(rateLimit) }
      : {}),
    updatedAt: serverTimestamp(),
  };
}

/**
 * Best-effort sync of publicWidgets/{widgetKey} when tenant display metadata changes.
 * Only ever writes public non-sensitive display fields.
 */
export async function syncPublicWidgetIfPresent(
  tenant: TenantRecord | null,
  overrides?: {
    businessName?: string;
    botName?: string;
    widgetSettings?: Partial<TenantWidgetSettings>;
  },
): Promise<void> {
  if (!tenant?.widgetKey || !tenant.tenantId) return;
  try {
    const payload = buildPublicWidgetPayload(tenant, tenant.widgetKey, overrides);
    await setDoc(doc(db, 'publicWidgets', tenant.widgetKey), payload);
  } catch (err) {
    console.warn('Could not sync publicWidgets document:', err);
  }
}

export function generateWidgetKey(): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 10)}`;
  return `xona_${raw}`;
}

export function maskWidgetKey(key: string): string {
  if (!key) return '';
  if (key.length <= 13) return key;
  return `${key.slice(0, 9)}••••${key.slice(-4)}`;
}
