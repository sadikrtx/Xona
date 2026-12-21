import type { IntegrationEventKey, IntegrationProviderId } from '../types/xona';

export type IntegrationCategory = 'website_cms' | 'api_webhook' | 'automation_crm';

export interface IntegrationProviderMeta {
  id: IntegrationProviderId;
  name: string;
  category: IntegrationCategory;
  categoryLabel: string;
  tagline: string;
  description: string;
  accentHex: string;
  cardTintClass: string;
  supportsEmbed: boolean;
  embedWhereHint?: string;
  setupSteps: string[];
  endpointLabel: string;
  endpointPlaceholder: string;
  storeDomainLabel?: string;
  storeDomainPlaceholder?: string;
  defaultEvents: IntegrationEventKey[];
  docsHint: string;
}

export const INTEGRATION_CATEGORY_TABS: {
  id: 'all' | IntegrationCategory;
  label: string;
}[] = [
  { id: 'all', label: 'সব প্ল্যাটফর্ম' },
  { id: 'website_cms', label: 'ওয়েবসাইট ও CMS' },
  { id: 'api_webhook', label: 'API ও ওয়েববুক' },
  { id: 'automation_crm', label: 'অটোমেশন ও CRM' },
];

export const INTEGRATION_EVENT_OPTIONS: {
  key: IntegrationEventKey;
  label: string;
  description: string;
}[] = [
  {
    key: 'call.ended',
    label: 'কল শেষ হলে',
    description: 'AI বা স্টাফ কল শেষ হলে সারাংশ ও সময়কাল পাঠাবে',
  },
  {
    key: 'call.missed',
    label: 'কল মিস হলে',
    description: 'মিসড কল হলে তাৎক্ষণিক অ্যালার্ট পাঠাবে',
  },
  {
    key: 'callback.created',
    label: 'কলব্যাক রিকোয়েস্ট',
    description: 'নতুন কলব্যাক রিকোয়েস্ট যুক্ত হলে নোটিফাই করবে',
  },
  {
    key: 'order.confirmed',
    label: 'অর্ডার কনফার্ম হলে',
    description: 'কলে কাস্টমার অর্ডার নিশ্চিত করলে সিঙ্ক হবে',
  },
  {
    key: 'campaign.completed',
    label: 'ক্যাম্পেইন সম্পন্ন হলে',
    description: 'আউটবাউন্ড ক্যাম্পেইন শেষ হলে রিপোর্ট পাঠাবে',
  },
];

export const INTEGRATION_PROVIDERS: IntegrationProviderMeta[] = [
  {
    id: 'website',
    name: 'যেকোনো ওয়েবসাইট',
    category: 'website_cms',
    categoryLabel: 'ইউনিভার্সাল এমবেড কোড',
    tagline: 'এক লাইনের স্ক্রিপ্ট বসালেই যেকোনো ওয়েবসাইটে AI কল বাটন চালু',
    description:
      'HTML, React, Next.js, Laravel, PHP বা যেকোনো কাস্টম ওয়েবসাইটের </body> ট্যাগের ঠিক আগে এমবেড কোডটি বসান। ভিজিটর ব্রাউজার থেকেই সরাসরি বাংলায় কথা বলতে পারবে।',
    accentHex: '#0E6B5C',
    cardTintClass:
      'bg-gradient-to-br from-[#06231E]/[0.04] via-transparent to-[#E9A426]/[0.07] dark:from-[#0E6B5C]/24 dark:via-[#0A2E27]/65 dark:to-[#E9A426]/10',
    supportsEmbed: true,
    embedWhereHint: 'আপনার ওয়েবসাইটের index.html বা মূল লেআউটের </body>-এর ঠিক আগে পেস্ট করুন।',
    setupSteps: [
      'নিচের এক লাইনের এমবেড কোডটি কপি করুন।',
      'আপনার ওয়েবসাইটের ফুটার বা </body> ট্যাগের ঠিক আগে পেস্ট করে সেভ করুন।',
      'ঐচ্ছিকভাবে নিচে আপনার সার্ভারের ওয়েববুক URL যোগ করে সংযোগ টেস্ট করুন।',
    ],
    endpointLabel: 'ওয়েবসাইট ইভেন্ট কলব্যাক URL (ঐচ্ছিক)',
    endpointPlaceholder: 'https://yourshop.com.bd/api/xona-events',
    storeDomainLabel: 'আপনার ওয়েবসাইট ডোমেইন',
    storeDomainPlaceholder: 'https://yourshop.com.bd',
    defaultEvents: ['call.ended', 'call.missed', 'callback.created'],
    docsHint: 'প্রতিটি রিকোয়েস্টে নিরাপদ X-Xona-Signature হেডার যুক্ত থাকবে।',
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    category: 'website_cms',
    categoryLabel: 'WordPress ও WooCommerce',
    tagline: 'WPCode স্নিপেটে ভয়েস কল বাটন ও WooCommerce অর্ডার সিঙ্ক',
    description:
      'WordPress সাইটে কোড ছাড়াই কল উইজেট যোগ করুন এবং WooCommerce REST API বা ওয়েববুকে অর্ডার কনফার্মেশন ও কল নোট পাঠান।',
    accentHex: '#21759B',
    cardTintClass:
      'bg-gradient-to-br from-[#21759B]/[0.06] via-transparent to-transparent dark:from-[#21759B]/18 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: true,
    embedWhereHint: 'WordPress ড্যাশবোর্ড → Code Snippets / WPCode → Footer সেকশনে পেস্ট করুন।',
    setupSteps: [
      'WordPress অ্যাডমিনে WPCode (বা থিমের footer.php) খুলুন।',
      'নিচের এমবেড স্ক্রিপ্টটি Footer অংশে পেস্ট করে Activate করুন।',
      'WooCommerce অর্ডার সিঙ্ক করতে নিচে আপনার /wp-json/ ওয়েববুক URL দিয়ে টেস্ট করুন।',
    ],
    endpointLabel: 'WordPress / WooCommerce ওয়েববুক URL',
    endpointPlaceholder: 'https://yourshop.com.bd/wp-json/xona/v1/events',
    storeDomainLabel: 'WordPress সাইট URL (ঐচ্ছিক)',
    storeDomainPlaceholder: 'https://yourshop.com.bd',
    defaultEvents: ['order.confirmed', 'call.ended', 'call.missed'],
    docsHint: 'WooCommerce REST এন্ডপয়েন্টে JSON POST ও সাইনিং হেডার পাঠানো হবে।',
  },
  {
    id: 'shopify',
    name: 'Shopify',
    category: 'website_cms',
    categoryLabel: 'ই-কমার্স স্টোর',
    tagline: 'theme.liquid-এ কল উইজেট ও Shopify Flow অর্ডার অটোমেশন',
    description:
      'আপনার Shopify স্টোরে সরাসরি ভয়েস সাপোর্ট উইজেট বসান এবং Shopify Flow বা কাস্টম অ্যাপ এন্ডপয়েন্টে কল ও অর্ডার কনফার্মেশন সিঙ্ক করুন।',
    accentHex: '#5E8E3E',
    cardTintClass:
      'bg-gradient-to-br from-[#5E8E3E]/[0.07] via-transparent to-transparent dark:from-[#5E8E3E]/18 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: true,
    embedWhereHint: 'Shopify Admin → Online Store → Themes → Edit code → layout/theme.liquid-এ </body>-এর আগে বসান।',
    setupSteps: [
      'Shopify Admin থেকে Online Store → Themes → Edit code খুলুন।',
      'layout/theme.liquid ফাইলে </body> ট্যাগের আগে এমবেড কোডটি পেস্ট করে সেভ করুন।',
      'অর্ডার ট্যাগ বা ফলো-আপ সিঙ্কের জন্য Shopify Flow ওয়েববুক URL যুক্ত করে টেস্ট করুন।',
    ],
    endpointLabel: 'Shopify অ্যাপ / Flow ওয়েববুক URL',
    endpointPlaceholder: 'https://apps.yourshop.com.bd/shopify/xona-webhook',
    storeDomainLabel: 'Shopify স্টোর ডোমেইন',
    storeDomainPlaceholder: 'your-store.myshopify.com',
    defaultEvents: ['order.confirmed', 'call.ended', 'callback.created'],
    docsHint: 'Shopify Flow বা কাস্টম অ্যাপ এন্ডপয়েন্টে সুরক্ষিত HTTPS সিঙ্ক কাজ করবে।',
  },
  {
    id: 'wix',
    name: 'Wix',
    category: 'website_cms',
    categoryLabel: 'ড্র্যাগ-অ্যান্ড-ড্রপ ওয়েবসাইট',
    tagline: 'Wix Custom Code-এ ১ মিনিটে কল উইজেট ও Velo অটোমেশন',
    description:
      'Wix সাইটের Settings → Custom Code থেকে কোড বসিয়ে সব পেজে ভয়েস কল বাটন চালু করুন এবং Wix Automations বা Velo HTTP ফাংশনে কল ইভেন্ট নিন।',
    accentHex: '#1F2937',
    cardTintClass:
      'bg-gradient-to-br from-[#1F2937]/[0.05] via-transparent to-transparent dark:from-[#FAF6F0]/[0.07] dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: true,
    embedWhereHint: 'Wix Dashboard → Settings → Custom Code → Body - End অপশনে কোডটি যোগ করুন।',
    setupSteps: [
      'Wix Dashboard থেকে Settings → Custom Code সেকশনে যান।',
      '“Add Custom Code” ক্লিক করে নিচের এমবেড কোডটি “Body - end” এবং “All pages”-এ সেভ করুন।',
      'কল ডেটা নিতে চাইলে নিচে আপনার Wix Velo / Automations HTTPS URL দিয়ে টেস্ট করুন।',
    ],
    endpointLabel: 'Wix Velo / Automations ওয়েববুক URL',
    endpointPlaceholder: 'https://yourshop.com.bd/_functions/xonaWebhook',
    storeDomainLabel: 'Wix সাইট URL (ঐচ্ছিক)',
    storeDomainPlaceholder: 'https://yourshop.com.bd',
    defaultEvents: ['call.ended', 'callback.created', 'order.confirmed'],
    docsHint: 'Wix Automations Webhook Trigger অথবা Velo http-functions.js-এর সাথে সম্পূর্ণ সামঞ্জস্যপূর্ণ।',
  },
  {
    id: 'custom_api',
    name: 'Custom Website / API',
    category: 'api_webhook',
    categoryLabel: 'ডেভেলপার REST API',
    tagline: 'নিজস্ব ব্যাকএন্ড, মোবাইল অ্যাপ বা ERP-এর সাথে সরাসরি API সংযোগ',
    description:
      'আপনার নিজস্ব সার্ভার (Node.js, Python, Laravel, Go) থেকে Bearer API কী ব্যবহার করে কল লগ, কাস্টমার ডেটা ও ইভেন্ট সিঙ্ক করুন।',
    accentHex: '#0E6B5C',
    cardTintClass:
      'bg-gradient-to-br from-[#0E6B5C]/[0.07] via-transparent to-transparent dark:from-[#0E6B5C]/22 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: false,
    setupSteps: [
      '“API কী ভল্ট” ট্যাব থেকে আপনার ব্যাকএন্ডের জন্য একটি সুরক্ষিত API কী তৈরি করুন।',
      'নিচে আপনার সার্ভারের HTTPS কলব্যাক URL ও প্রয়োজনীয় ইভেন্টগুলো নির্বাচন করুন।',
      'সংরক্ষণ করে “টেস্ট পিং” বাটনে ক্লিক করে HTTP 200 সাড়া নিশ্চিত করুন।',
    ],
    endpointLabel: 'আপনার সার্ভার REST API URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/v1/xona/events',
    storeDomainLabel: 'অ্যাপ / সার্ভার ডোমেইন (ঐচ্ছিক)',
    storeDomainPlaceholder: 'api.yourshop.com.bd',
    defaultEvents: ['call.ended', 'call.missed', 'order.confirmed', 'campaign.completed'],
    docsHint: 'Authorization: Bearer <API_KEY> এবং X-Xona-Signature হেডার ব্যবহার করুন।',
  },
  {
    id: 'webhook',
    name: 'Webhook',
    category: 'api_webhook',
    categoryLabel: 'রিয়েল-টাইম HTTP পুশ',
    tagline: 'প্রতিটি কল ও ইভেন্টে তাৎক্ষণিক স্বাক্ষরিত JSON POST',
    description:
      'যেকোনো HTTPS এন্ডপয়েন্টে কল শেষ হওয়া, মিসড কল, কলব্যাক ও অর্ডার কনফার্মেশনের লাইভ JSON পেলোড পাঠান HMAC সাইনিং সিক্রেটসহ।',
    accentHex: '#C4820C',
    cardTintClass:
      'bg-gradient-to-br from-[#E9A426]/[0.08] via-transparent to-transparent dark:from-[#E9A426]/14 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: false,
    setupSteps: [
      'আপনার সার্ভারে একটি HTTPS POST রিসিভার এন্ডপয়েন্ট প্রস্তুত রাখুন।',
      'নিচে URL বসিয়ে যে ইভেন্টগুলো পেতে চান তা টিক দিন এবং সেভ করুন।',
      'এককালীন সাইনিং সিক্রেট কপি করে সার্ভারে X-Xona-Signature যাচাই চালু করুন।',
    ],
    endpointLabel: 'HTTPS ওয়েববুক এন্ডপয়েন্ট URL',
    endpointPlaceholder: 'https://hooks.yourshop.com.bd/xona-events',
    defaultEvents: ['call.ended', 'call.missed', 'callback.created', 'order.confirmed'],
    docsHint: 'কেবল পাবলিক HTTPS URL অনুমোদিত; প্রতিটি ডেলিভারি ওয়েববুক লগে সংরক্ষিত হয়।',
  },
  {
    id: 'zapier',
    name: 'Zapier / Make',
    category: 'automation_crm',
    categoryLabel: 'নো-কোড অটোমেশন',
    tagline: 'Zapier, Make.com ও n8n-এ Google Sheets, Slack, Email অটোমেশন',
    description:
      'কোনো কোড না লিখেই Zapier Catch Hook বা Make Custom Webhook যুক্ত করুন এবং প্রতিটি কল শেষে স্বয়ংক্রিয়ভাবে Google Sheets, Slack, Notion বা ইমেইলে তথ্য পাঠান।',
    accentHex: '#FF4F00',
    cardTintClass:
      'bg-gradient-to-br from-[#FF4F00]/[0.06] via-transparent to-transparent dark:from-[#FF4F00]/16 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: false,
    setupSteps: [
      'Zapier-এ “Webhooks by Zapier → Catch Hook” (অথবা Make-এ Custom Webhook) তৈরি করুন।',
      'তৈরি হওয়া https://hooks.zapier.com/... বা https://hook.eu2.make.com/... URL এখানে পেস্ট করুন।',
      'সেভ করে “টেস্ট পিং” পাঠালে Zapier/Make স্বয়ংক্রিয়ভাবে সব JSON ফিল্ড চিনে নেবে।',
    ],
    endpointLabel: 'Zapier / Make Webhook URL',
    endpointPlaceholder: 'https://hooks.zapier.com/hooks/catch/123456/abcdef/',
    storeDomainLabel: 'ওয়ার্কফ্লো / Zap নাম (ঐচ্ছিক)',
    storeDomainPlaceholder: 'New Call → Google Sheet & Slack',
    defaultEvents: ['call.ended', 'call.missed', 'callback.created'],
    docsHint: 'Zapier, Make.com, Pabbly Connect এবং n8n — সব নো-কোড টুলের সাথেই কাজ করে।',
  },
  {
    id: 'crm',
    name: 'CRM',
    category: 'automation_crm',
    categoryLabel: 'কাস্টমার ও লিড সিঙ্ক',
    tagline: 'HubSpot, Zoho, Pipedrive বা নিজস্ব CRM-এ কাস্টমার ও কল নোট',
    description:
      'প্রতিটি ভয়েস কলের কাস্টমার নাম, ফোন, কল সারাংশ ও ফলো-আপ টাস্ক স্বয়ংক্রিয়ভাবে আপনার ব্যবসার CRM পাইপলাইনে যুক্ত রাখুন।',
    accentHex: '#4F46E5',
    cardTintClass:
      'bg-gradient-to-br from-[#4F46E5]/[0.06] via-transparent to-transparent dark:from-[#4F46E5]/18 dark:via-[#0A2E27]/60 dark:to-transparent',
    supportsEmbed: false,
    setupSteps: [
      'আপনার CRM (HubSpot, Zoho CRM, Pipedrive বা কাস্টম CRM)-এ ইনকামিং ওয়েববুক বা ব্রিজ URL তৈরি করুন।',
      'নিচে সেই HTTPS URL এবং চাইলে CRM প্ল্যাটফর্মের নাম লিখে সেভ করুন।',
      '“টেস্ট পিং” পাঠিয়ে CRM-এ টেস্ট কন্টাক্ট ও কল সারাংশ ঠিকমতো আসছে কিনা যাচাই করুন।',
    ],
    endpointLabel: 'CRM ইনকামিং ওয়েববুক / সিঙ্ক URL',
    endpointPlaceholder: 'https://api.yourshop.com.bd/webhooks/xona-leads',
    storeDomainLabel: 'CRM প্ল্যাটফর্ম / ওয়ার্কস্পেস (ঐচ্ছিক)',
    storeDomainPlaceholder: 'HubSpot / Zoho / Pipedrive',
    defaultEvents: ['call.ended', 'callback.created', 'order.confirmed'],
    docsHint: 'কাস্টমারের নাম, ফোন, কল সারাংশ ও সময়কাল স্ট্রাকচার্ড JSON আকারে পাঠানো হয়।',
  },
];

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  if (host.includes(':')) {
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
  }

  const ipv4 = IPV4_PATTERN.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    const d = Number(ipv4[4]);
    if ([a, b, c, d].some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
      return true;
    }
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

/**
 * Strict SSRF-safe HTTPS validator for merchant webhooks and live-data endpoints.
 */
export function isSafeIntegrationHttpsUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    if (isPrivateOrBlockedHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function generateOneTimeApiKey(prefix = 'xona_live_'): {
  rawKey: string;
  keyPrefix: string;
  last4: string;
} {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20) || 'xona_live_';
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let body = '';
  for (let i = 0; i < bytes.length; i++) {
    body += alphabet[bytes[i] % alphabet.length];
  }
  const rawKey = `${cleanPrefix}${body}`;
  return {
    rawKey,
    keyPrefix: cleanPrefix,
    last4: body.slice(-4),
  };
}

export async function hashIntegrationSecret(rawSecret: string): Promise<string> {
  const normalized = rawSecret.trim();
  const encoder = new TextEncoder();
  const data = encoder.encode(normalized);
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(hashBuffer);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

export function maskIntegrationSecret(
  prefix?: string | null,
  last4?: string | null,
): string {
  const safePrefix = (prefix || 'xona_live_').trim();
  const safeLast4 = (last4 || '••••').trim().slice(-4);
  return `${safePrefix}••••••••${safeLast4}`;
}

export function generateIntegrationDocId(prefix: 'key' | 'whlog'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function buildWebhookTestPayload(params: {
  tenantId: string;
  businessName: string;
  providerId: IntegrationProviderId;
}): {
  body: Record<string, unknown>;
  preview: string;
} {
  const body = {
    event: 'test.ping',
    provider: params.providerId,
    tenantId: params.tenantId,
    businessName: params.businessName,
    sentAt: new Date().toISOString(),
    sample: {
      callId: 'test_call_001',
      status: 'ended',
      durationSeconds: 42,
    },
  };
  return {
    body,
    preview: JSON.stringify(body).slice(0, 260),
  };
}

export function getProviderLabel(providerId: IntegrationProviderId | 'general' | string): string {
  if (providerId === 'general') return 'সকল API (সাধারণ)';
  const found = INTEGRATION_PROVIDERS.find((p) => p.id === providerId);
  return found ? found.name : 'কাস্টম ইন্টিগ্রেশন';
}

export function getEventLabel(event: IntegrationEventKey | 'test.ping'): string {
  if (event === 'test.ping') return 'টেস্ট পিং';
  const found = INTEGRATION_EVENT_OPTIONS.find((e) => e.key === event);
  return found ? found.label : event;
}
