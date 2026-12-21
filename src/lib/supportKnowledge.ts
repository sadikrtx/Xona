import { computeTotalPlanMinutes, formatBnBdt, formatBnNumber } from './billingUtils';
import { getPlanLabel, type BillingPlanRecord, type TenantRecord } from '../types/xona';

export const SUPPORT_TENANT_ID = 'xona_support_assistant';
export const SUPPORT_WIDGET_KEY = 'xona_support_voice_v1';
export const DEFAULT_SUPPORT_CALL_CAP_MINUTES = 5;

export interface MerchantAccountSupportSnapshot {
  tenantId: string;
  businessName: string;
  ownerName: string;
  phone: string;
  email: string;
  planLabel: string;
  minutesBalance: number;
  widgetStatus: string;
  widgetEnabled: boolean;
  allowedOriginsCount: number;
  recentCallsSummary: string;
}

/**
 * Complete Bangla Xona Merchant Knowledge Base items seeded into the dedicated
 * support voice tenant (`xona_support_assistant/knowledge`) and embedded into
 * XADIK AI chat + voice instructions.
 */
export function buildSupportKnowledgeItems(
  siteName = 'Xona',
  trialMinutes = 5,
): Array<{
  id: string;
  type: 'faq' | 'service' | 'policy';
  category: string;
  title: string;
  body: string;
  sortOrder: number;
}> {
  const trialBn = formatBnNumber(trialMinutes);
  return [
    {
      id: 'sup_kb_tabs_overview',
      type: 'service',
      category: 'মার্চেন্ট প্যানেল গাইড',
      title: 'মার্চেন্ট প্যানেলের সব ট্যাবের কাজ',
      body: [
        `${siteName} মার্চেন্ট প্যানেলের প্রতিটি ট্যাবের কাজ:`,
        `• ড্যাশবোর্ড: আজকের কল, মিনিট ব্যালান্স, লাইভ সারাংশ ও দ্রুত অ্যাকশন।`,
        `• লাইভ কল: চলমান AI কল ও স্টাফ কল দেখা, টেস্ট কল করা ও রিং ধরা।`,
        `• কল হিস্টরি: সব বিগত কলের রেকর্ড, ট্রান্সক্রিপ্ট, সারাংশ ও ফলাফল।`,
        `• নম্বর / উইজেট স্টুডিও (নাম্বার ট্যাব): ওয়েবসাইট কল উইজেট চালু/বন্ধ, এমবেড কোড, QR কোড, ডাইরেক্ট কল লিংক, 096 SIP ও SIM গেটওয়ে।`,
        `• জ্ঞানভাণ্ডার (জ্ঞান): আপনার ব্যবসার পণ্য, সার্ভিস, দাম, ডেলিভারি ও FAQ যোগ করলে AI সেগুলো থেকেই উত্তর দেয়।`,
        `• স্টাফ: টিম মেম্বার ইনভাইট, এক্সটেনশন, উপলব্ধ/ব্যস্ত স্ট্যাটাস ও রিং-গ্রুপ।`,
        `• কাস্টমার: কল করা কাস্টমারদের নাম, মোবাইল নাম্বার, অর্ডার হিস্টরি ও CRM প্রোফাইল।`,
        `• ইন্টিগ্রেশন: যেকোনো ওয়েবসাইট, WordPress, Shopify, Wix, Custom API, Webhook, Zapier/Make ও CRM সংযোগ।`,
        `• বিলিং / মিনিট প্যাকেজ: বর্তমান মিনিট ব্যালান্স, অনলাইন পেমেন্টে প্যাকেজ কেনা/আপগ্রেড ও পেমেন্ট হিস্টরি।`,
        `• রিপোর্ট: কলের বিশ্লেষণ, সফলতা, সময় ও ব্যয় রিপোর্ট।`,
        `• সেটিংস: ব্যবসার তথ্য, AI বটের নাম, কণ্ঠস্বর (৮টি বাংলা ভয়েস), স্বাগত বার্তা, অফিস সময় ও ডেটা এক্সপোর্ট।`,
      ].join('\n'),
      sortOrder: 1,
    },
    {
      id: 'sup_kb_widget_install',
      type: 'service',
      category: 'উইজেট ও ইন্টিগ্রেশন',
      title: 'ওয়েবসাইটে কল উইজেট যুক্ত করার ধাপ',
      body: [
        `ওয়েবসাইটে কল উইজেট চালু করতে এই ধাপগুলো অনুসরণ করুন:`,
        `১) নাম্বার (উইজেট স্টুডিও) বা ইন্টিগ্রেশন ট্যাবে যান এবং "ওয়েবসাইট কল উইজেট" চালু (ON) করুন।`,
        `২) "অনুমোদিত ডোমেইন" (Allowed Domains) ঘরে আপনার ওয়েবসাইটের ঠিকানা (যেমন: https://myshop.com) যোগ করে সেভ করুন।`,
        `৩) এমবেড কোড (<script ...>) কপি করে ওয়েবসাইটে বসান:`,
        `   - WordPress: WPCode / Insert Headers and Footers প্লাগইনে Footer-এ পেস্ট করুন।`,
        `   - Shopify: Online Store → Themes → Edit Code → theme.liquid ফাইলে </body>-এর ঠিক আগে পেস্ট করুন।`,
        `   - Wix / Custom Website: Custom Code (Body - end) বা HTML-এর </body>-এর আগে বসান।`,
        `৪) ওয়েবসাইট ছাড়াও উইজেট স্টুডিও থেকে ডাইরেক্ট কল লিংক বা QR কোড ডাউনলোড করে Facebook পেজ, পোস্টার বা ভিজিটিং কার্ডে ব্যবহার করা যায়।`,
        `৫) API ও Webhook ইন্টিগ্রেশন ট্যাব থেকে সেটআপ ও টেস্ট করা যায়।`,
      ].join('\n'),
      sortOrder: 2,
    },
    {
      id: 'sup_kb_staff_handoff',
      type: 'faq',
      category: 'স্টাফ হ্যান্ডঅফ',
      title: 'স্টাফ হ্যান্ডঅফ কীভাবে কাজ করে',
      body: [
        `কলের সময় কাস্টমার মানুষের সাথে কথা বলতে চাইলে AI প্রথমে কাস্টমারের নাম ও মোবাইল নাম্বার জেনে স্টাফের কাছে ট্রান্সফার করে।`,
        `• অফিস সময় চালু থাকলে (সেটিংস → অফিস সময়) স্টাফ ট্যাবে থাকা উপলব্ধ (অনলাইন) স্টাফ ও মালিকের প্যানেলে সাথে সাথে রিং কার্ড ভেসে ওঠে।`,
        `• প্রথম যে স্টাফ "উত্তর দিন" চাপবেন কলটি তার সাথে যুক্ত হবে (first-answer-wins)।`,
        `• কেউ না ধরলে বা অফিস বন্ধ থাকলে স্বয়ংক্রিয়ভাবে কলব্যাক টিকেট তৈরি হয় যাতে কাস্টমার হারায় না।`,
      ].join('\n'),
      sortOrder: 3,
    },
    {
      id: 'sup_kb_billing_minutes',
      type: 'faq',
      category: 'বিলিং ও মিনিট',
      title: 'মিনিট, ফ্রি ট্রায়াল ও প্যাকেজ কেনা/আপগ্রেড',
      body: [
        `• নতুন অ্যাকাউন্ট খুললে ${trialBn} মিনিট ফ্রি ট্রায়াল পাওয়া যায় (লাইভ প্যাকেজ তালিকা সবসময় বিলিং ট্যাবে দেখানো হয়)।`,
        `• প্রতিটি কাস্টমার কলের প্রকৃত সময় অনুযায়ী আপনার ব্যালান্স থেকে মিনিট কাটা হয়।`,
        `• সাপোর্ট কল (XADIK AI সাপোর্ট) মার্চেন্টদের জন্য সম্পূর্ণ ফ্রি — আপনার ব্যালান্স থেকে কোনো মিনিট কাটা হয় না।`,
        `• মিনিট কিনতে বা আপগ্রেড করতে বিলিং ট্যাবে যান → পছন্দের প্যাকেজ বেছে "কিনুন" চাপুন → অনলাইন পেমেন্টে বিকাশ/নগদ/রকেটে পরিশোধ করলে স্বয়ংক্রিয়ভাবে মিনিট যোগ হয়ে যায়।`,
      ].join('\n'),
      sortOrder: 4,
    },
    {
      id: 'sup_kb_troubleshooting',
      type: 'faq',
      category: 'সমস্যা ও সমাধান',
      title: 'সাধারণ সমস্যা ও তাৎক্ষণিক সমাধান',
      body: [
        `১) ওয়েবসাইটে উইজেট দেখা যাচ্ছে না: নাম্বার ট্যাবে উইজেট ON আছে কিনা দেখুন, অনুমোদিত ডোমেইনে আপনার সঠিক https:// ডোমেইন যুক্ত করুন, এমবেড কোড </body>-এর আগে বসিয়ে ব্রাউজার ক্যাশ রিফ্রেশ করুন।`,
        `২) কল কানেক্ট হচ্ছে না: বিলিং ট্যাবে মিনিট ব্যালান্স ০-এর বেশি আছে কিনা দেখুন, ইন্টারনেট সংযোগ যাচাই করুন এবং অনুমোদিত ডোমেইন ঠিক আছে কিনা নিশ্চিত করুন।`,
        `৩) মাইক্রোফোন পারমিশন সমস্যা: ব্রাউজারের অ্যাড্রেস বারের তালা (Lock/Site Settings) আইকনে চাপুন → Microphone "Allow" দিন → পেজ রিলোড করে আবার কল করুন।`,
        `৪) মিনিট শেষ হয়ে গেছে: বিলিং ট্যাব থেকে যেকোনো মিনিট প্যাকেজ অনলাইন পেমেন্টে রিচার্জ করুন; পেমেন্ট যাচাই হলেই ব্যালান্স চালু হবে।`,
        `৫) স্টাফের কাছে রিং যাচ্ছে না: সেটিংস-এ অফিস সময় এখন খোলা আছে কিনা দেখুন, স্টাফ ট্যাবে স্টাফের স্ট্যাটাস "উপলব্ধ" ও রিং-গ্রুপ ON রাখুন, এবং স্টাফ যেন ব্রাউজার প্যানেলে লগইন করে অন্তত একবার ক্লিক করেন (অডিও আনলক)।`,
      ].join('\n'),
      sortOrder: 5,
    },
    {
      id: 'sup_kb_security_silence',
      type: 'policy',
      category: 'নিরাপত্তা নীতিমালা',
      title: 'তথ্য গোপনীয়তা ও সীমাবদ্ধতা',
      body: [
        `নিরাপত্তা নির্দেশনা: কখনোই কোনো API key, গোপন টোকেন, সার্ভার/Worker URL, ডাটাবেস কাঠামো, সিকিউরিটি রুল, অন্য মার্চেন্টের তথ্য বা সুপার অ্যাডমিন অভ্যন্তরীণ বিষয় নিয়ে আলোচনা বা প্রকাশ করা যাবে না। এমন কোনো প্রশ্ন করলে বিনয়ের সাথে জানান যে এটি অভ্যন্তরীণ কারিগরি বিষয়, এবং শুধু Xona ফিচার ব্যবহারে সহায়তা অফার করুন।`,
      ].join('\n'),
      sortOrder: 6,
    },
  ];
}

const SECURITY_PROBING_PATTERNS: RegExp[] = [
  /api[\s_-]*key|secret[\s_-]*key|private[\s_-]*key|service[\s_-]*account|access[\s_-]*token|bearer\s+token/i,
  /worker[\s_-]*url|cloudflare\s+worker|workers\.dev|backend\s+url|endpoint\s+url|xadik.*(?:key|url|secret)/i,
  /firestore\.rules|security\s+rules|database\s+schema|collection\s+name|firebase\s+config|admin\s+password|super\s*admin.*(?:panel|email|login|internal|secret)/i,
  /other\s+merchant|অন্য\s*মার্চেন্ট|অন্য\s*কাস্টমারের\s*তথ্য|অন্য\s*ব্যবসার\s*(?:ডেটা|ব্যালান্স|কল)|ডাটাবেস\s*রুল|সিকিউরিটি\s*রুল|সার্ভার\s*ইউআরএল|ওয়ার্কার\s*ইউআরএল|গোপন\s*কী/i,
];

/**
 * Defense-in-depth client guard: intercepts security/internal probing questions before
 * hitting the backend and returns a polite Bangla redirect to Xona feature help.
 */
export function detectSecurityProbingQuery(text: string): boolean {
  const clean = (text || '').trim();
  if (!clean) return false;
  return SECURITY_PROBING_PATTERNS.some((re) => re.test(clean));
}

export const SECURITY_SILENCE_BANGLA_REPLY =
  'দুঃখিত, সিস্টেমের অভ্যন্তরীণ নিরাপত্তা, সার্ভার বা অন্য কারো অ্যাকাউন্ট-সংক্রান্ত তথ্য নিয়ে আলোচনা করা সম্ভব নয়। তবে আপনার নিজের Xona প্যানেলের যেকোনো ফিচার, উইজেট সেটআপ, স্টাফ হ্যান্ডঅফ, জ্ঞানভাণ্ডার বা বিলিং নিয়ে আমি ধাপে ধাপে সাহায্য করতে পারি — কোন বিষয়ে সাহায্য লাগবে বলুন?';

function formatLivePlansText(plans: BillingPlanRecord[]): string {
  const active = plans.filter((p) => p.isActive !== false);
  if (active.length === 0) {
    return 'বর্তমানে সক্রিয় প্যাকেজ তালিকা লোড হয়নি — কখনোই নিজের থেকে দাম বানাবেন না; মার্চেন্টকে বিলিং ট্যাব দেখতে বলুন।';
  }
  return active
    .map((p) => {
      const total = computeTotalPlanMinutes(p.minutes, p.bonusMinutes);
      const bonus = p.bonusMinutes > 0 ? ` (+${formatBnNumber(p.bonusMinutes)} বোনাস)` : '';
      return `• ${p.name}: ${formatBnNumber(total)} মিনিট${bonus}, মূল্য ${formatBnBdt(p.priceBdt)}${p.validityDays > 0 ? ` (মেয়াদ ${formatBnNumber(p.validityDays)} দিন)` : ''}`;
    })
    .join('\n');
}

export function buildMerchantAccountSnapshot(
  tenant: TenantRecord | null,
  recentCallsSummary: string,
): MerchantAccountSupportSnapshot {
  if (!tenant) {
    return {
      tenantId: '',
      businessName: 'মার্চেন্ট অ্যাকাউন্ট',
      ownerName: 'মার্চেন্ট',
      phone: '',
      email: '',
      planLabel: 'অজানা',
      minutesBalance: 0,
      widgetStatus: 'অজানা',
      widgetEnabled: false,
      allowedOriginsCount: 0,
      recentCallsSummary: 'সাম্প্রতিক কলের তথ্য নেই',
    };
  }

  const widgetOn = Boolean(tenant.widgetKey);
  const originsCount = Array.isArray(tenant.allowedOrigins) ? tenant.allowedOrigins.length : 0;

  return {
    tenantId: tenant.tenantId,
    businessName: tenant.businessName || 'আমার ব্যবসা',
    ownerName: tenant.ownerName || tenant.businessName || 'মার্চেন্ট',
    phone: tenant.phone || '',
    email: tenant.ownerEmail || '',
    planLabel: getPlanLabel(tenant.plan),
    minutesBalance: Math.max(0, Number(tenant.minutesBalance) || 0),
    widgetStatus: widgetOn
      ? `চালু (${originsCount > 0 ? `${formatBnNumber(originsCount)}টি অনুমোদিত ডোমেইন` : 'ডোমেইন যুক্ত হয়নি'})`
      : 'বন্ধ',
    widgetEnabled: widgetOn,
    allowedOriginsCount: originsCount,
    recentCallsSummary: recentCallsSummary || 'এখনো কোনো কল রেকর্ড নেই',
  };
}

/**
 * Full system prompt passed to XADIK AI chat proxy (and mirrored in voice greeting)
 * grounded strictly in live Plans, Xona merchant features, logged-in merchant's OWN data,
 * and strict Security Silence rules.
 */
export function buildSupportSystemPrompt(params: {
  siteName?: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  merchant: MerchantAccountSupportSnapshot;
}): string {
  const siteName = params.siteName || 'Xona';
  const kbItems = buildSupportKnowledgeItems(siteName, params.trialMinutes);
  const kbText = kbItems.map((i) => `### ${i.title}\n${i.body}`).join('\n\n');

  return [
    `আপনি "XADIK AI সাপোর্ট" — ${siteName} মার্চেন্ট প্যানেলের অফিসিয়াল বাংলা সাপোর্ট অ্যাসিস্ট্যান্ট।`,
    `সবসময় সহজ, ভদ্র, ধাপে ধাপে বাংলায় উত্তর দিন। কখনোই কোনো দাম বা ফিচার নিজে থেকে বানাবেন না।`,
    ``,
    `## কঠোর নিরাপত্তা নীরবতা (SECURITY SILENCE)`,
    `- কখনোই কোনো API key, টোকেন, Worker URL, XADIK URL, ডাটাবেস, Firestore rules, অন্য মার্চেন্টের তথ্য বা সুপার অ্যাডমিন অভ্যন্তরীণ বিষয় প্রকাশ বা আলোচনা করবেন না।`,
    `- কেউ এসব জিজ্ঞেস করলে বিনয়ের সাথে জানান যে অভ্যন্তরীণ কারিগরি তথ্য শেয়ার করা যায় না, এবং শুধু ${siteName} ফিচার ব্যবহারে সহায়তা করুন।`,
    `- অ্যাকাউন্ট-সংক্রান্ত উত্তর শুধুমাত্র নিচের লগইন করা মার্চেন্টের নিজের তথ্য থেকেই দিন।`,
    ``,
    `## লগইন করা মার্চেন্টের নিজের তথ্য`,
    `- ব্যবসার নাম: ${params.merchant.businessName}`,
    `- মালিকের নাম: ${params.merchant.ownerName}`,
    `- বর্তমান প্ল্যান: ${params.merchant.planLabel}`,
    `- বর্তমান মিনিট ব্যালান্স: ${formatBnNumber(params.merchant.minutesBalance)} মিনিট`,
    `- কল উইজেট স্ট্যাটাস: ${params.merchant.widgetStatus}`,
    `- সাম্প্রতিক কল: ${params.merchant.recentCallsSummary}`,
    ``,
    `## লাইভ মিনিট প্যাকেজ ও মূল্য (সর্বশেষ)`,
    formatLivePlansText(params.plans),
    ``,
    `## ${siteName} মার্চেন্ট ফিচার ও সমস্যা সমাধান জ্ঞানভাণ্ডার`,
    kbText,
    ``,
    `## মানব স্টাফ হ্যান্ডঅফ`,
    `যদি সমস্যাটি আপনি সমাধান করতে না পারেন বা মার্চেন্ট সরাসরি মানুষের/সাপোর্ট স্টাফের সাথে কথা বলতে চান, তবে বিনয়ের সাথে সাপোর্ট টিকেট তৈরি বা লাইভ সাপোর্ট স্টাফের কাছে ট্রান্সফার করার প্রস্তাব দিন।`,
  ].join('\n');
}

/**
 * Compact greeting + grounding instruction sent right after Gemini Live setupComplete
 * for Merchant Support Voice Calls ONLY (dedicated support tenant, free for merchant, 5 min cap).
 */
export function buildSupportVoiceGreetingInstruction(params: {
  siteName?: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  merchant: MerchantAccountSupportSnapshot;
}): string {
  const siteName = params.siteName || 'Xona';
  return [
    `কল শুরু হয়েছে। আপনি "XADIK AI সাপোর্ট" — ${siteName} মার্চেন্ট সাপোর্ট অ্যাসিস্ট্যান্ট।`,
    `সালাম দিয়ে ${params.merchant.ownerName}-কে তার ব্যবসা "${params.merchant.businessName}"-এর পক্ষ থেকে স্বাগত জানান এবং জানতে চান ${siteName} প্যানেল নিয়ে আজ কীভাবে সাহায্য করতে পারেন।`,
    ``,
    `মার্চেন্টের নিজের তথ্য (শুধু এটিই ব্যবহার করবেন):`,
    `• প্ল্যান: ${params.merchant.planLabel} · মিনিট ব্যালান্স: ${formatBnNumber(params.merchant.minutesBalance)} মিনিট · উইজেট: ${params.merchant.widgetStatus}`,
    `• সাম্প্রতিক কল: ${params.merchant.recentCallsSummary}`,
    `• ফ্রি ট্রায়াল: ${formatBnNumber(params.trialMinutes)} মিনিট (আর এই সাপোর্ট কলটি সম্পূর্ণ ফ্রি, ব্যালান্স থেকে মিনিট কাটা হবে না)।`,
    ``,
    `লাইভ মিনিট প্যাকেজ (কখনোই দাম বানাবেন না):`,
    formatLivePlansText(params.plans),
    ``,
    `নির্দেশনা:`,
    `১) প্যানেলের যেকোনো ট্যাব (ড্যাশবোর্ড, লাইভ কল, কল হিস্টরি, নম্বর/উইজেট স্টুডিও, জ্ঞানভাণ্ডার, স্টাফ, কাস্টমার, ইন্টিগ্রেশন, বিলিং, রিপোর্ট, সেটিংস), উইজেট সেটআপ (WordPress/Shopify/Wix/Custom/API/Webhook), স্টাফ হ্যান্ডঅফ ও সমস্যা সমাধানে সহজ বাংলায় ধাপে ধাপে গাইড করুন।`,
    `২) SECURITY SILENCE: কখনোই API key, Worker URL, ডাটাবেস, সিকিউরিটি রুল, অন্য মার্চেন্টের তথ্য বা সুপার অ্যাডমিন অভ্যন্তরীণ বিষয় নিয়ে কথা বলবেন না — বিনয়ের সাথে ফিচার সহায়তায় ফিরিয়ে আনুন।`,
    `৩) সমস্যা সমাধান না হলে বা মার্চেন্ট মানুষের সাথে কথা বলতে চাইলে request_human_handoff কল করে আমাদের সাপোর্ট স্টাফের কাছে যুক্ত করুন।`,
  ].join('\n');
}

/**
 * Built-in internal Bangla Merchant Support Bot responder.
 * Used ONLY when Super Admin selects `chatbotSource === 'builtin'`.
 * Never makes external network or XADIK API calls.
 */
export function buildBuiltinMerchantSupportReply(params: {
  message: string;
  siteName?: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  merchant: MerchantAccountSupportSnapshot;
}): { reply: string; suggestEscalation: boolean } {
  const siteName = params.siteName || 'Xona';
  const clean = (params.message || '').trim();

  if (detectSecurityProbingQuery(clean)) {
    return { reply: SECURITY_SILENCE_BANGLA_REPLY, suggestEscalation: false };
  }

  const lower = clean.toLowerCase();
  const kbItems = buildSupportKnowledgeItems(siteName, params.trialMinutes);

  // Explicit request for human staff / support ticket
  if (/টিকেট|মানুষ|মানব|স্টাফের\s*সাথে|অ্যাডমিন|human|ticket|live\s*agent/.test(lower) && !/রিং/.test(lower)) {
    return {
      reply:
        'অবশ্যই! সরাসরি আমাদের সাপোর্ট টিমের সাথে যোগাযোগ করতে নিচের “সাপোর্ট টিকেট খুলুন” বাটনে ক্লিক করুন — আপনার বর্তমান চ্যাটসহ টিকেটটি দ্রুত দেখে সমাধান দেওয়া হবে।',
      suggestEscalation: true,
    };
  }

  // Own account balance / status query
  if (/ব্যালান্স|মিনিট.*কত|প্ল্যান.*কী|আমার.*স্ট্যাটাস|balance|status|account|কল.*হিস্টরি/.test(lower)) {
    return {
      reply: [
        `${params.merchant.businessName}-এর বর্তমান অ্যাকাউন্ট তথ্য:`,
        `• প্ল্যান: ${params.merchant.planLabel}`,
        `• মিনিট ব্যালান্স: ${formatBnNumber(params.merchant.minutesBalance)} মিনিট`,
        `• কল উইজেট: ${params.merchant.widgetStatus}`,
        `• সাম্প্রতিক কল: ${params.merchant.recentCallsSummary}`,
        ``,
        `আরও কোনো তথ্য বা পরিবর্তনের দরকার হলে জানান।`,
      ].join('\n'),
      suggestEscalation: false,
    };
  }

  // Live plans / pricing query
  if (/দাম|প্যাকেজ|মূল্য|রিচার্জ|বিলিং|কিনব|আপগ্রেড|price|plan|billing|buy/.test(lower)) {
    return {
      reply: [
        `বর্তমানে ${siteName}-এ সক্রিয় মিনিট প্যাকেজ ও মূল্য:`,
        ``,
        formatLivePlansText(params.plans),
        ``,
        `কিনতে বা আপগ্রেড করতে বাম পাশের “বিলিং” ট্যাবে গিয়ে পছন্দের প্যাকেজে ক্লিক করে অনলাইন পেমেন্ট সম্পন্ন করুন। পেমেন্ট যাচাই হলেই মিনিট যোগ হবে।`,
      ].join('\n'),
      suggestEscalation: false,
    };
  }

  // Widget / embed installation query
  if (/উইজেট|এমবেড|wordpress|shopify|wix|বসাব|সেটআপ|ইন্টিগ্রেশন|widget|embed|install/.test(lower)) {
    const item = kbItems.find((i) => i.id === 'sup_kb_widget_install');
    if (item) {
      return { reply: item.body, suggestEscalation: false };
    }
  }

  // Staff ring / handoff / troubleshooting
  if (/রিং|স্টাফ|মাইক্রোফোন|কানেক্ট.*না|সমস্যা|কাজ করছে না|ring|handoff|error|troubleshoot|mic/.test(lower)) {
    const staffItem = kbItems.find((i) => i.id === 'sup_kb_staff_handoff');
    const fixItem = kbItems.find((i) => i.id === 'sup_kb_troubleshooting');
    if (/রিং|হ্যান্ডঅফ|handoff/.test(lower) && staffItem && fixItem) {
      return {
        reply: `${staffItem.body}\n\n${fixItem.body}`,
        suggestEscalation: true,
      };
    }
    if (fixItem) {
      return { reply: fixItem.body, suggestEscalation: true };
    }
  }

  // Panel tabs overview
  if (/ট্যাব|কোথায়|কীভাবে|ড্যাশবোর্ড|ফিচার|tab|guide|help|সাহায্য/.test(lower)) {
    const overview = kbItems.find((i) => i.id === 'sup_kb_tabs_overview');
    if (overview) {
      return { reply: overview.body, suggestEscalation: false };
    }
  }

  // Greeting
  if (/^(?:আসসালামু|সালাম|হ্যালো|হাই|hello|hi|hey)/.test(lower)) {
    return {
      reply: `ওয়ালাইকুমুস সালাম ${params.merchant.ownerName}! আপনার ব্যবসা “${params.merchant.businessName}”-এর প্যানেল, উইজেট সেটআপ, স্টাফ রিং, ব্যালান্স বা মিনিট প্যাকেজ নিয়ে কী সাহায্য করতে পারি বলুন?`,
      suggestEscalation: false,
    };
  }

  // Honest built-in fallback
  return {
    reply: `আপনার প্রশ্নটি আমি বুঝতে পেরেছি। আমি ${siteName}-এর উইজেট সেটআপ, স্টাফ রিং সমস্যা, আপনার ব্যালান্স (${formatBnNumber(params.merchant.minutesBalance)} মিনিট), মিনিট প্যাকেজ ও বিলিং নিয়ে সাহায্য করতে পারি। নির্দিষ্ট কোনো সমস্যা হলে নিচের বাটন থেকে সরাসরি সাপোর্ট টিকেট পাঠান।`,
    suggestEscalation: true,
  };
}

