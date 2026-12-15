import { computePlanPerMinuteRate } from './billingUtils';
import { IS_PRODUCTION } from './environment';
import type { BillingPlanRecord, DemoUsageSnapshot, LaunchSettings } from '../types/xona';

export const BUSINESS_TYPE_OPTIONS: string[] = [
  'ই-কমার্স / এফ-কমার্স',
  'ফ্যাশন ও লাইফস্টাইল',
  'হেলথকেয়ার / ক্লিনিক',
  'রিয়েল এস্টেট ও প্রপার্টি',
  'শিক্ষা ও প্রশিক্ষণ',
  'রেস্টুরেন্ট ও ফুড সার্ভিস',
  'আইটি ও এজেন্সি সার্ভিস',
  'অন্যান্য ব্যবসা',
];

export const DEFAULT_DEMO_ALLOWED_ORIGINS = IS_PRODUCTION
  ? ['https://xonacall.web.app']
  : ['https://xona-call-test.web.app', 'https://xona-call-test.firebaseapp.com'];

export const DEFAULT_LAUNCH_SETTINGS: LaunchSettings = {
  heroTitle: 'আপনার ব্যবসার AI কল সেন্টার',
  heroSubtitle:
    'ওয়েবসাইট ভিজিটর ও কাস্টমারদের কল বাংলায় ধরুন, অর্ডার কনফার্ম করুন এবং দরকারে সাথে সাথে স্টাফের কাছে কল পৌঁছে দিন।',
  heroCtaLabel: 'এখনই AI-র সাথে কথা বলুন',
  demoEnabled: false,
  demoCapMinutes: 2,
  demoTenantId: '',
  demoWidgetKey: '',
  demoBudgetMinutes: 100,
  demoDailyCapMinutes: 30,
  demoMaxCallsPerVisitorPerDay: 3,
  demoAllowedOrigins: [...DEFAULT_DEMO_ALLOWED_ORIGINS],
  trialMinutes: 5,
  announcementActive: false,
  announcementText: '',
  maintenanceMode: false,
  maintenanceText: 'সিস্টেমের মানোন্নয়ন কাজ চলছে — অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  faqs: [
    {
      id: 'faq-install',
      question: 'ওয়েবসাইটে কীভাবে যুক্ত করবো?',
      answer:
        'অ্যাকাউন্ট খোলার পর নাম্বার ট্যাব থেকে এক লাইনের একটি কোড পাবেন। সেটি আপনার ওয়েবসাইটের </body> ট্যাগের আগে বসালেই কল বাটন চালু হয়ে যাবে।',
    },
    {
      id: 'faq-channels',
      question: 'কোন কোন মাধ্যমে কল নেওয়া যাবে?',
      answer:
        'আপনি ওয়েবসাইট কল উইজেট, নিজের 096 IPTSP নাম্বার, পুরনো মোবাইল নাম্বার থেকে 096-এ কল ফরওয়ার্ডিং অথবা নিজের অ্যান্ড্রয়েড SIM গেটওয়ে অ্যাপ ব্যবহার করতে পারবেন।',
    },
    {
      id: 'faq-language',
      question: 'AI কি স্বাভাবিক বাংলায় কথা বলে?',
      answer:
        'হ্যাঁ, বাংলাদেশের ব্যবসার দৈনন্দিন বাংলা উচ্চারণে কথা বলে। আপনার পণ্যের দাম, ডেলিভারি নিয়ম ও তথ্য জ্ঞানভাণ্ডারে যোগ করলে সেই অনুযায়ী উত্তর দেয়।',
    },
    {
      id: 'faq-handoff',
      question: 'কাস্টমার মানুষের সাথে কথা বলতে চাইলে কী হবে?',
      answer:
        'প্রয়োজনে AI সাথে সাথে আপনার অনলাইন স্টাফদের রিং করবে। কেউ ধরলে ব্রাউজার বা স্টাফ মোবাইল অ্যাপ থেকেই সরাসরি কথা বলতে পারবেন, আর না ধরলে কলব্যাক টিকেট তৈরি হবে।',
    },
    {
      id: 'faq-billing',
      question: 'মিনিট শেষ হলে কি অটো টাকা কাটবে?',
      answer:
        'না। কোনো লুকানো চার্জ বা অটো-ডিডাকশন নেই। মিনিট শেষ হয়ে এলে প্যানেলে সতর্কবার্তা দেখতে পাবেন এবং প্রয়োজনে নতুন মিনিট প্যাক রিচার্জ করতে পারবেন।',
    },
  ],
  contact: {
    phone: '',
    whatsapp: '',
    email: '',
    address: '',
    hours: 'শনি–বৃহঃ, সকাল ১০টা – রাত ৮টা',
  },
  policies: {
    privacy: `১. সংগৃহীত তথ্য\nআমরা আপনার অ্যাকাউন্ট তৈরি ও সেবা প্রদানের জন্য নাম, ব্যবসার নাম, ইমেইল, মোবাইল নাম্বার এবং ব্যবসার ধরন সংরক্ষণ করি। প্রতিটি কলের অডিও ও লিখিত সারাংশ কেবল সংশ্লিষ্ট ব্যবসার নিজস্ব প্যানেলেই সংরক্ষিত থাকে।\n\n২. তথ্যের ব্যবহার\nআপনার ব্যবসার তথ্য, কাস্টমারের কল রেকর্ড ও জ্ঞানভাণ্ডারের তথ্য কেবল আপনার AI এজেন্টকে উত্তর দিতে ও রিপোর্ট তৈরি করতে ব্যবহৃত হয়। কোনো তৃতীয় পক্ষের কাছে কাস্টমারের তথ্য বিক্রি বা ভাগাভাগি করা হয় না।\n\n৩. নিরাপত্তা ও নিয়ন্ত্রণ\nআপনি যেকোনো সময় প্যানেল থেকে কল হিস্ট্রি, জ্ঞানভাণ্ডারের তথ্য বা সংযুক্ত নাম্বার পরিবর্তন ও মুছে ফেলতে পারবেন।`,
    terms: `১. সেবার আওতা\nএই প্ল্যাটফর্মটি বাংলাদেশের ব্যবসার বৈধ কাস্টমার সাপোর্ট, অর্ডার কনফার্মেশন ও কল পরিচালনার জন্য নির্ধারিত। স্প্যাম, প্রতারণা বা আইনবহির্ভূত কাজে সেবা ব্যবহার করা সম্পূর্ণ নিষিদ্ধ।\n\n২. অ্যাকাউন্ট ও মিনিট ব্যালান্স\nব্যবহৃত মিনিট কলের সময়কাল অনুযায়ী ব্যালান্স থেকে সমন্বয় করা হয়। সাইনআপ ট্রায়াল মিনিট প্রথম টেস্ট কল অভিজ্ঞতার জন্য প্রদত্ত এবং অব্যবহৃত ব্যালান্সের ক্ষেত্রে প্ল্যানের নির্ধারিত মেয়াদ প্রযোজ্য হতে পারে।\n\n৩. 096 ও SIM ব্যবহারের শর্ত\n096 IPTSP নাম্বার ব্যবহারের ক্ষেত্রে BTRC-র নীতিমালা অনুযায়ী ব্যবসার বৈধ NID বা ট্রেড লাইসেন্স প্রয়োজন। SIM গেটওয়ে অ্যাপে কেবল মানব-কথোপকথন ও কল লগ সিঙ্ক হয়—স্বয়ংক্রিয় AI ভয়েস কল 096 বা ওয়েবসাইট উইজেটের মাধ্যমেই পরিচালিত হয়।`,
    refund: `১. মিনিট প্যাক রিফান্ড নীতি\nপেমেন্ট সম্পন্ন হওয়ার পর মিনিট প্যাক আপনার অ্যাকাউন্টে যুক্ত হয়ে গেলে সাধারণত তা অ-ফেরতযোগ্য। তবে কারিগরি ত্রুটির কারণে একই পেমেন্টে একাধিকবার টাকা কেটে নেওয়া হলে বা মিনিট যুক্ত না হলে ৭ কর্মদিবসের মধ্যে যাচাই সাপেক্ষে সমন্বয় বা রিফান্ড করা হবে।\n\n২. অ্যাকাউন্ট স্থগিত হলে\nনীতিমালা ভঙ্গের কারণে কোনো অ্যাকাউন্ট স্থগিত হলে সুপার অ্যাডমিনের পর্যালোচনার পর অব্যবহৃত অংশের সিদ্ধান্ত নেওয়া হবে।\n\n৩. যোগাযোগ\nযেকোনো পেমেন্ট বা রিফান্ড সংক্রান্ত সহায়তার জন্য অর্ডার আইডি (XN-XXXXXX) সহ সাপোর্টে যোগাযোগ করুন।`,
  },
};

export function mergeLaunchSettings(raw?: Partial<LaunchSettings> | null): LaunchSettings {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_LAUNCH_SETTINGS;
  }

  const faqs =
    Array.isArray(raw.faqs) && raw.faqs.length > 0
      ? raw.faqs
          .filter(
            (item) =>
              item &&
              typeof item.question === 'string' &&
              item.question.trim() &&
              typeof item.answer === 'string' &&
              item.answer.trim(),
          )
          .map((item, idx) => ({
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `faq-${idx + 1}`,
            question: item.question.trim(),
            answer: item.answer.trim(),
          }))
      : DEFAULT_LAUNCH_SETTINGS.faqs;

  const cap = Number(raw.demoCapMinutes);
  const budget = Number(raw.demoBudgetMinutes);
  const dailyCap = Number(raw.demoDailyCapMinutes);
  const maxPerVisitor = Number(raw.demoMaxCallsPerVisitorPerDay);
  const demoTenantId = typeof raw.demoTenantId === 'string' ? raw.demoTenantId.trim() : '';
  const demoWidgetKey = typeof raw.demoWidgetKey === 'string' ? raw.demoWidgetKey.trim() : '';
  const rawDemoEnabled =
    typeof raw.demoEnabled === 'boolean'
      ? raw.demoEnabled
      : Boolean(demoTenantId && demoWidgetKey.length >= 5);
  const demoAllowedOrigins =
    Array.isArray(raw.demoAllowedOrigins) && raw.demoAllowedOrigins.length > 0
      ? raw.demoAllowedOrigins
          .filter((o): o is string => typeof o === 'string' && o.trim().length >= 8)
          .map((o) => o.trim().replace(/\/+$/, ''))
          .slice(0, 10)
      : [...DEFAULT_DEMO_ALLOWED_ORIGINS];

  const hasRawTrial =
    raw.trialMinutes !== null &&
    raw.trialMinutes !== undefined &&
    String(raw.trialMinutes).trim() !== '';
  const trial = hasRawTrial ? Number(raw.trialMinutes) : Number.NaN;

  return {
    heroTitle:
      typeof raw.heroTitle === 'string' && raw.heroTitle.trim()
        ? raw.heroTitle.trim()
        : DEFAULT_LAUNCH_SETTINGS.heroTitle,
    heroSubtitle:
      typeof raw.heroSubtitle === 'string' && raw.heroSubtitle.trim()
        ? raw.heroSubtitle.trim()
        : DEFAULT_LAUNCH_SETTINGS.heroSubtitle,
    heroCtaLabel:
      typeof raw.heroCtaLabel === 'string' && raw.heroCtaLabel.trim()
        ? raw.heroCtaLabel.trim()
        : DEFAULT_LAUNCH_SETTINGS.heroCtaLabel,
    demoEnabled: rawDemoEnabled,
    demoCapMinutes: Number.isFinite(cap) && cap >= 1 && cap <= 15 ? Math.round(cap) : 2,
    demoTenantId,
    demoWidgetKey,
    demoBudgetMinutes:
      Number.isFinite(budget) && budget >= 1 && budget <= 100000
        ? Math.round(budget)
        : DEFAULT_LAUNCH_SETTINGS.demoBudgetMinutes,
    demoDailyCapMinutes:
      Number.isFinite(dailyCap) && dailyCap >= 1 && dailyCap <= 10000
        ? Math.round(dailyCap)
        : DEFAULT_LAUNCH_SETTINGS.demoDailyCapMinutes,
    demoMaxCallsPerVisitorPerDay:
      Number.isFinite(maxPerVisitor) && maxPerVisitor >= 1 && maxPerVisitor <= 20
        ? Math.round(maxPerVisitor)
        : DEFAULT_LAUNCH_SETTINGS.demoMaxCallsPerVisitorPerDay,
    demoAllowedOrigins,
    trialMinutes:
      Number.isFinite(trial) && trial >= 0 && trial <= 60
        ? Math.round(trial)
        : DEFAULT_LAUNCH_SETTINGS.trialMinutes,
    announcementActive: raw.announcementActive === true,
    announcementText: typeof raw.announcementText === 'string' ? raw.announcementText.trim() : '',
    maintenanceMode: raw.maintenanceMode === true,
    maintenanceText:
      typeof raw.maintenanceText === 'string' && raw.maintenanceText.trim()
        ? raw.maintenanceText.trim()
        : DEFAULT_LAUNCH_SETTINGS.maintenanceText,
    faqs,
    contact: {
      phone:
        typeof raw.contact?.phone === 'string' ? raw.contact.phone.trim() : '',
      whatsapp:
        typeof raw.contact?.whatsapp === 'string' ? raw.contact.whatsapp.trim() : '',
      email:
        typeof raw.contact?.email === 'string' ? raw.contact.email.trim() : '',
      address:
        typeof raw.contact?.address === 'string' ? raw.contact.address.trim() : '',
      hours:
        typeof raw.contact?.hours === 'string' && raw.contact.hours.trim()
          ? raw.contact.hours.trim()
          : DEFAULT_LAUNCH_SETTINGS.contact.hours,
    },
    policies: {
      privacy:
        typeof raw.policies?.privacy === 'string' && raw.policies.privacy.trim()
          ? raw.policies.privacy.trim()
          : DEFAULT_LAUNCH_SETTINGS.policies.privacy,
      terms:
        typeof raw.policies?.terms === 'string' && raw.policies.terms.trim()
          ? raw.policies.terms.trim()
          : DEFAULT_LAUNCH_SETTINGS.policies.terms,
      refund:
        typeof raw.policies?.refund === 'string' && raw.policies.refund.trim()
          ? raw.policies.refund.trim()
          : DEFAULT_LAUNCH_SETTINGS.policies.refund,
    },
    updatedAt: raw.updatedAt ?? null,
  };
}

export interface AgentComparisonResult {
  humanMonthlyCostBdt: number;
  xonaPerMinuteRateBdt: number | null;
  xonaMonthlyCostBdt: number | null;
  monthlyDifferenceBdt: number | null;
  savingsPercent: number | null;
  referencePlanName: string | null;
}

export function pickReferencePlanForComparison(
  plans: BillingPlanRecord[],
): { plan: BillingPlanRecord; rate: number } | null {
  let best: { plan: BillingPlanRecord; rate: number } | null = null;
  for (const plan of plans) {
    if (!plan.isActive) continue;
    const rate = computePlanPerMinuteRate(plan.minutes, plan.bonusMinutes, plan.priceBdt);
    if (rate === null) continue;
    if (!best || rate < best.rate) {
      best = { plan, rate };
    }
  }
  return best;
}

export function computeAgentComparison(params: {
  agentCount: number;
  monthlySalaryPerAgentBdt: number;
  monthlyMinutes: number;
  plans: BillingPlanRecord[];
}): AgentComparisonResult {
  const agents = Math.max(1, Math.min(50, Math.round(params.agentCount || 1)));
  const salary = Math.max(1000, Math.min(500000, Math.round(params.monthlySalaryPerAgentBdt || 0)));
  const minutes = Math.max(0, Math.min(1000000, Math.round(params.monthlyMinutes || 0)));

  const humanMonthlyCostBdt = agents * salary;
  const ref = pickReferencePlanForComparison(params.plans);

  if (!ref) {
    return {
      humanMonthlyCostBdt,
      xonaPerMinuteRateBdt: null,
      xonaMonthlyCostBdt: null,
      monthlyDifferenceBdt: null,
      savingsPercent: null,
      referencePlanName: null,
    };
  }

  const xonaMonthlyCostBdt = Math.round(minutes * ref.rate);
  const monthlyDifferenceBdt = humanMonthlyCostBdt - xonaMonthlyCostBdt;
  const savingsPercent =
    humanMonthlyCostBdt > 0
      ? Math.round((monthlyDifferenceBdt / humanMonthlyCostBdt) * 100)
      : null;

  return {
    humanMonthlyCostBdt,
    xonaPerMinuteRateBdt: ref.rate,
    xonaMonthlyCostBdt,
    monthlyDifferenceBdt,
    savingsPercent,
    referencePlanName: ref.plan.name,
  };
}

export interface WidgetHtmlCheckResult {
  detected: boolean;
  keyMatchesExpected: boolean;
  foundKeys: string[];
  hasWidgetScript: boolean;
  hasWidgetIframeLink: boolean;
}

export function detectXonaWidgetInHtml(
  html: string,
  expectedWidgetKey?: string,
): WidgetHtmlCheckResult {
  const source = typeof html === 'string' ? html : '';
  const foundSet = new Set<string>();

  const dataKeyRegex = /data-xona-key\s*=\s*["']([a-zA-Z0-9_-]{5,128})["']/gi;
  let m: RegExpExecArray | null;
  while ((m = dataKeyRegex.exec(source)) !== null) {
    if (m[1]) foundSet.add(m[1].trim());
  }

  const iframeKeyRegex = /\/widget\?(?:[^"'#\s]*&)?key=([a-zA-Z0-9_-]{5,128})/gi;
  while ((m = iframeKeyRegex.exec(source)) !== null) {
    if (m[1]) foundSet.add(m[1].trim());
  }

  const hasWidgetScript = /<script\b[^>]*src\s*=\s*["'][^"']*\/widget\.js(?:\?[^"']*)?["']/i.test(
    source,
  );
  const hasWidgetIframeLink = /\/widget\?(?:[^"'#\s]*&)?key=/i.test(source);
  const foundKeys = Array.from(foundSet);
  const cleanExpected = (expectedWidgetKey || '').trim();
  const keyMatchesExpected = cleanExpected ? foundKeys.includes(cleanExpected) : foundKeys.length > 0;
  const detected = (hasWidgetScript && foundKeys.length > 0) || (cleanExpected ? keyMatchesExpected : foundKeys.length > 0);

  return {
    detected,
    keyMatchesExpected,
    foundKeys,
    hasWidgetScript,
    hasWidgetIframeLink,
  };
}

export function getDhakaDateKey(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export type PublicDemoUnavailableReason =
  | 'ok'
  | 'no_worker'
  | 'disabled'
  | 'unconfigured'
  | 'budget_exhausted'
  | 'daily_cap_reached';

export interface PublicDemoAvailability {
  available: boolean;
  reason: PublicDemoUnavailableReason;
  statusLabelBn: string;
  helperTextBn: string;
  budgetTotalMinutes: number;
  budgetUsedMinutes: number;
  budgetRemainingMinutes: number;
  dailyCapMinutes: number;
  dailyUsedMinutes: number;
  dailyRemainingMinutes: number;
}

export function evaluatePublicDemoAvailability(params: {
  launchSettings: LaunchSettings;
  workerUrl: string;
  demoUsage?: DemoUsageSnapshot | null;
  todayDateKey?: string;
}): PublicDemoAvailability {
  const { launchSettings, workerUrl, demoUsage } = params;
  const todayKey = params.todayDateKey || getDhakaDateKey();
  const budgetTotalMinutes = Math.max(1, launchSettings.demoBudgetMinutes || 100);
  const dailyCapMinutes = Math.max(1, launchSettings.demoDailyCapMinutes || 30);
  const budgetUsedMinutes = Math.max(0, Number(demoUsage?.totalMinutesUsed || 0));
  const dailyUsedMinutes =
    demoUsage && demoUsage.todayDateKey === todayKey
      ? Math.max(0, Number(demoUsage.todayMinutesUsed || 0))
      : 0;
  const budgetRemainingMinutes = Math.max(0, Number((budgetTotalMinutes - budgetUsedMinutes).toFixed(2)));
  const dailyRemainingMinutes = Math.max(0, Number((dailyCapMinutes - dailyUsedMinutes).toFixed(2)));

  if (!workerUrl || !workerUrl.trim()) {
    return {
      available: false,
      reason: 'no_worker',
      statusLabelBn: 'পাবলিক ডেমো শীঘ্রই চালু হচ্ছে',
      helperTextBn: 'ভয়েস সার্ভার সংযোগ প্রস্তুত হচ্ছে — নিচে ফ্রি অ্যাকাউন্ট খুলে সরাসরি পরীক্ষা করুন।',
      budgetTotalMinutes,
      budgetUsedMinutes,
      budgetRemainingMinutes,
      dailyCapMinutes,
      dailyUsedMinutes,
      dailyRemainingMinutes,
    };
  }

  if (!launchSettings.demoEnabled) {
    return {
      available: false,
      reason: 'disabled',
      statusLabelBn: 'পাবলিক ডেমো শীঘ্রই চালু হচ্ছে',
      helperTextBn: 'এখনই ফ্রি অ্যাকাউন্ট খুলে নিজের ব্যবসার তথ্য দিয়ে AI কল টেস্ট করুন।',
      budgetTotalMinutes,
      budgetUsedMinutes,
      budgetRemainingMinutes,
      dailyCapMinutes,
      dailyUsedMinutes,
      dailyRemainingMinutes,
    };
  }

  if (!launchSettings.demoTenantId.trim() || launchSettings.demoWidgetKey.trim().length < 5) {
    return {
      available: false,
      reason: 'unconfigured',
      statusLabelBn: 'পাবলিক ডেমো শীঘ্রই চালু হচ্ছে',
      helperTextBn: 'পাবলিক ডেমো কনফিগার করা হচ্ছে — ফ্রি ট্রায়ালে নিজের অ্যাকাউন্টে এখনই চেষ্টা করুন।',
      budgetTotalMinutes,
      budgetUsedMinutes,
      budgetRemainingMinutes,
      dailyCapMinutes,
      dailyUsedMinutes,
      dailyRemainingMinutes,
    };
  }

  if (budgetRemainingMinutes <= 0) {
    return {
      available: false,
      reason: 'budget_exhausted',
      statusLabelBn: 'পাবলিক ডেমো সাময়িকভাবে বন্ধ',
      helperTextBn: 'পাবলিক ডেমোর মোট মিনিট বাজেট শেষ হয়েছে — ফ্রি অ্যাকাউন্ট খুলে এখনই টেস্ট কল করুন।',
      budgetTotalMinutes,
      budgetUsedMinutes,
      budgetRemainingMinutes,
      dailyCapMinutes,
      dailyUsedMinutes,
      dailyRemainingMinutes,
    };
  }

  if (dailyRemainingMinutes <= 0) {
    return {
      available: false,
      reason: 'daily_cap_reached',
      statusLabelBn: 'আজকের পাবলিক ডেমো কোটা পূর্ণ',
      helperTextBn: 'আজকের পাবলিক ডেমো মিনিট সীমা শেষ হয়েছে — আগামীকাল আবার চালু হবে অথবা এখনই ফ্রি অ্যাকাউন্ট খুলুন।',
      budgetTotalMinutes,
      budgetUsedMinutes,
      budgetRemainingMinutes,
      dailyCapMinutes,
      dailyUsedMinutes,
      dailyRemainingMinutes,
    };
  }

  return {
    available: true,
    reason: 'ok',
    statusLabelBn: 'লাইভ পাবলিক ডেমো চালু আছে',
    helperTextBn: 'ট্যাপ করে এখনই বাংলায় সরাসরি AI এজেন্টের সাথে কথা বলে পরীক্ষা করুন।',
    budgetTotalMinutes,
    budgetUsedMinutes,
    budgetRemainingMinutes,
    dailyCapMinutes,
    dailyUsedMinutes,
    dailyRemainingMinutes,
  };
}

