import { CANONICAL_CORE_PLANS, normalizePlanType } from './billingUtils';
import { IS_PRODUCTION } from './environment';
import { DEFAULT_LAUNCH_SETTINGS } from './launchDefaults';
import type { BillingPlanRecord, LaunchFaqItem, LaunchSettings } from '../types/xona';

export const PROD_ORIGIN = 'https://xonacall.web.app';
export const PROD_OG_IMAGE = `${PROD_ORIGIN}/og-image.png`;
export const DEFAULT_SEO_TITLE = 'Xona (জোনা) – AI কল সেন্টার ও AI Voice Call Bangladesh';
export const DEFAULT_SEO_DESCRIPTION =
  'বাংলাদেশি ব্যবসার জন্য Xona (জোনা) AI কলিং ও AI voice call প্ল্যাটফর্ম। ২৪/৭ বাংলায় কাস্টমার কল রিসিভ, অর্ডার কনফার্মেশন ও স্টাফ হ্যান্ডঅফ শুরু করুন।';

export function isIndexingAllowedHost(): boolean {
  if (typeof window === 'undefined') return IS_PRODUCTION;
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'xonacall.web.app' || host === 'xonacall.firebaseapp.com';
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export interface PageSeoConfig {
  title: string;
  description: string;
  canonicalPath: string;
  noIndex?: boolean;
}

export function applyPageSeo(config: PageSeoConfig) {
  if (typeof document === 'undefined') return;
  const allowIndex = isIndexingAllowedHost() && !config.noIndex;
  const finalTitle = isIndexingAllowedHost()
    ? config.title
    : config.title.startsWith('[TEST]')
      ? config.title
      : `[TEST] ${config.title}`;

  document.title = finalTitle;
  upsertMeta('name', 'description', config.description);
  upsertMeta('name', 'robots', allowIndex ? 'index, follow' : 'noindex, nofollow');

  const canonicalHref = `${PROD_ORIGIN}${config.canonicalPath.startsWith('/') ? config.canonicalPath : `/${config.canonicalPath}`}`;
  upsertCanonical(canonicalHref);

  upsertMeta('property', 'og:title', config.title);
  upsertMeta('property', 'og:description', config.description);
  upsertMeta('property', 'og:url', canonicalHref);
  upsertMeta('property', 'og:image', PROD_OG_IMAGE);
  upsertMeta('name', 'twitter:title', config.title);
  upsertMeta('name', 'twitter:description', config.description);
  upsertMeta('name', 'twitter:image', PROD_OG_IMAGE);
}

function toOfferDescription(name: string, minutes: number, bonusMinutes: number): string {
  const total = Math.max(0, Number(minutes || 0)) + Math.max(0, Number(bonusMinutes || 0));
  return `${name} প্যাকেজ — ${total} মিনিট AI ভয়েস কল ব্যালান্স`;
}

export function buildXonaJsonLdGraph(params: {
  siteName?: string;
  plans?: BillingPlanRecord[];
  faqs?: LaunchFaqItem[];
  contact?: LaunchSettings['contact'];
}) {
  const brandName = (params.siteName || 'Xona').trim() || 'Xona';

  // Use live active packages from Firestore when loaded; fall back to canonical real plans
  const livePackages = (params.plans || []).filter(
    (p) => p && p.isActive && normalizePlanType(p.type) !== 'topup' && Number(p.priceBdt) > 0,
  );

  const offers = (livePackages.length > 0 ? livePackages : CANONICAL_CORE_PLANS).map((plan) => ({
    '@type': 'Offer',
    name: plan.name,
    description: toOfferDescription(plan.name, plan.minutes, plan.bonusMinutes || 0),
    price: String(Math.round(Number(plan.priceBdt))),
    priceCurrency: 'BDT',
    availability: 'https://schema.org/InStock',
    url: `${PROD_ORIGIN}/pricing`,
  }));

  const faqItems = (params.faqs && params.faqs.length > 0
    ? params.faqs
    : DEFAULT_LAUNCH_SETTINGS.faqs
  ).filter((item) => item && item.question?.trim() && item.answer?.trim());

  const org: Record<string, unknown> = {
    '@type': 'Organization',
    '@id': `${PROD_ORIGIN}/#organization`,
    name: brandName,
    alternateName: ['জোনা', 'Xona AI Call Center'],
    url: PROD_ORIGIN,
    logo: {
      '@type': 'ImageObject',
      url: `${PROD_ORIGIN}/pwa-512x512.png`,
      width: 512,
      height: 512,
    },
    areaServed: {
      '@type': 'Country',
      name: 'Bangladesh',
    },
  };

  if (params.contact?.email) {
    org.email = params.contact.email;
  }
  if (params.contact?.phone) {
    org.telephone = params.contact.phone;
  }

  const app: Record<string, unknown> = {
    '@type': 'SoftwareApplication',
    '@id': `${PROD_ORIGIN}/#software`,
    name: `${brandName} (জোনা)`,
    alternateName: 'Xona AI Voice Call Center Bangladesh',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web, Android',
    inLanguage: ['bn', 'en'],
    url: PROD_ORIGIN,
    image: PROD_OG_IMAGE,
    description: DEFAULT_SEO_DESCRIPTION,
    provider: { '@id': `${PROD_ORIGIN}/#organization` },
    offers,
  };

  const faqPage: Record<string, unknown> = {
    '@type': 'FAQPage',
    '@id': `${PROD_ORIGIN}/#faq`,
    mainEntity: faqItems.map((item) => ({
      '@type': 'Question',
      name: item.question.trim(),
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer.trim(),
      },
    })),
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [org, app, faqPage],
  };
}

export function upsertJsonLdScript(data: Record<string, unknown>) {
  if (typeof document === 'undefined') return;
  let script = document.getElementById('xona-jsonld') as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = 'xona-jsonld';
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}
