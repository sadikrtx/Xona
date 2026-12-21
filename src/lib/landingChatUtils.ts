import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  type Firestore,
} from 'firebase/firestore';
import {
  computeTotalPlanMinutes,
  formatBnBdt,
  formatBnNumber,
  isSafeHttpsUrl,
} from './billingUtils';
import {
  buildDemoSalesGreetingInstruction,
  getSellableDemoPlans,
  matchPlanFromInput,
} from './demoSalesUtils';
import { getDhakaDateKey } from './launchDefaults';
import { normalizeBdPhone } from './sipUtils';
import { detectSecurityProbingQuery } from './supportKnowledge';
import type { BillingPlanRecord, ChatbotSource } from '../types/xona';

export const MAX_LANDING_CHAT_MESSAGE_LENGTH = 500;
const MAX_MESSAGES_PER_MINUTE = 12;
const MAX_MESSAGES_PER_DAY = 60;
const MIN_COOLDOWN_MS = 1200;
const MAX_TICKETS_PER_DAY = 3;

const CHAT_RATE_STORAGE_KEY = 'xona_landing_chat_rate_v1';
const TICKET_RATE_STORAGE_KEY = 'xona_landing_ticket_rate_v1';

export interface LandingChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type LandingChatReplyResult = {
  reply: string;
  usedFallback: boolean;
  xadikFailed?: boolean;
  openOrderCard?: boolean;
  matchedPlan?: BillingPlanRecord | null;
  openStaffForm?: boolean;
  offerDemoCall?: boolean;
};

interface ChatRateBucket {
  dateKey: string;
  dayCount: number;
  recentMs: number[];
}

function readChatRateBucket(todayKey: string): ChatRateBucket {
  try {
    const raw = window.localStorage.getItem(CHAT_RATE_STORAGE_KEY);
    if (!raw) return { dateKey: todayKey, dayCount: 0, recentMs: [] };
    const parsed = JSON.parse(raw) as Partial<ChatRateBucket>;
    const now = Date.now();
    const recentMs = Array.isArray(parsed.recentMs)
      ? parsed.recentMs.filter((t): t is number => typeof t === 'number' && now - t < 60_000)
      : [];
    const dayCount = parsed.dateKey === todayKey ? Math.max(0, Number(parsed.dayCount) || 0) : 0;
    return { dateKey: todayKey, dayCount, recentMs };
  } catch {
    return { dateKey: todayKey, dayCount: 0, recentMs: [] };
  }
}

export function checkLandingChatRateLimit(): {
  allowed: boolean;
  message?: string;
} {
  const todayKey = getDhakaDateKey();
  const bucket = readChatRateBucket(todayKey);
  const now = Date.now();

  if (bucket.dayCount >= MAX_MESSAGES_PER_DAY) {
    return {
      allowed: false,
      message:
        'আজকের চ্যাট বার্তার সীমা পূর্ণ হয়েছে। অনুগ্রহ করে সরাসরি স্টাফ কলব্যাক অনুরোধ করুন বা আগামীকাল আবার চেষ্টা করুন।',
    };
  }

  const lastMs = bucket.recentMs[bucket.recentMs.length - 1] ?? 0;
  if (lastMs > 0 && now - lastMs < MIN_COOLDOWN_MS) {
    return {
      allowed: false,
      message: 'অনুগ্রহ করে ১ সেকেন্ড অপেক্ষা করে পরবর্তী বার্তা পাঠান।',
    };
  }

  if (bucket.recentMs.length >= MAX_MESSAGES_PER_MINUTE) {
    const oldest = bucket.recentMs[0] ?? now;
    const waitSec = Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000));
    return {
      allowed: false,
      message: `অল্প সময়ে অনেক বার্তা পাঠানো হয়েছে — অনুগ্রহ করে ${formatBnNumber(waitSec)} সেকেন্ড পরে আবার লিখুন।`,
    };
  }

  return { allowed: true };
}

export function recordLandingChatMessage(): void {
  const todayKey = getDhakaDateKey();
  const bucket = readChatRateBucket(todayKey);
  const next: ChatRateBucket = {
    dateKey: todayKey,
    dayCount: bucket.dayCount + 1,
    recentMs: [...bucket.recentMs, Date.now()].slice(-MAX_MESSAGES_PER_MINUTE),
  };
  try {
    window.localStorage.setItem(CHAT_RATE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage restriction
  }
}

export function checkLandingTicketRateLimit(): { allowed: boolean; message?: string } {
  const todayKey = getDhakaDateKey();
  try {
    const raw = window.localStorage.getItem(TICKET_RATE_STORAGE_KEY);
    if (!raw) return { allowed: true };
    const parsed = JSON.parse(raw) as { dateKey?: string; count?: number };
    const count = parsed.dateKey === todayKey ? Math.max(0, Number(parsed.count) || 0) : 0;
    if (count >= MAX_TICKETS_PER_DAY) {
      return {
        allowed: false,
        message: 'আপনার কলব্যাক অনুরোধ ইতিমধ্যে জমা হয়েছে — আমাদের টিম দ্রুত যোগাযোগ করবে।',
      };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}

export function recordLandingTicketCreated(): void {
  const todayKey = getDhakaDateKey();
  try {
    const raw = window.localStorage.getItem(TICKET_RATE_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { dateKey?: string; count?: number }) : null;
    const count = parsed?.dateKey === todayKey ? Math.max(0, Number(parsed.count) || 0) : 0;
    window.localStorage.setItem(
      TICKET_RATE_STORAGE_KEY,
      JSON.stringify({ dateKey: todayKey, count: count + 1 }),
    );
  } catch {
    // ignore
  }
}

function sanitizePublicReply(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s]*workers\.dev[^\s]*/gi, '[সিস্টেম]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[সুরক্ষিত]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[সুরক্ষিত]')
    .replace(/pay\s*verify/gi, 'অনলাইন পেমেন্ট')
    .trim();
}

export function formatLivePlansSummaryBangla(
  plans: BillingPlanRecord[],
  opts?: { plansLoaded?: boolean },
): string {
  const sellable = getSellableDemoPlans(plans);
  if (sellable.length === 0) {
    if (opts?.plansLoaded === false) {
      return 'বর্তমান প্যাকেজ তালিকা লোড হচ্ছে — অনুগ্রহ করে এক মুহূর্ত অপেক্ষা করুন।';
    }
    return 'এই মুহূর্তে কোনো পেইড মিনিট প্যাকেজ সক্রিয় নেই — তবে ফ্রি ট্রায়াল দিয়ে শুরু করতে পারেন অথবা প্রয়োজনে টিমের সাথে কথা বলতে পারেন।';
  }
  return sellable
    .map((p) => {
      const totalMin = computeTotalPlanMinutes(p.minutes, p.bonusMinutes);
      const bonus = p.bonusMinutes > 0 ? ` (+${formatBnNumber(p.bonusMinutes)} বোনাস)` : '';
      const validity =
        p.validityDays > 0 ? ` · মেয়াদ ${formatBnNumber(p.validityDays)} দিন` : '';
      return `• ${p.name}: ${formatBnNumber(totalMin)} মিনিট${bonus} — ${formatBnBdt(p.priceBdt)}${validity}`;
    })
    .join('\n');
}

/**
 * Full live-plan grounded Bangla sales prompt for the landing XADIK AI chat assistant.
 * Never invents prices; enforces strict Security Silence and no third-party payment branding.
 */
export function buildLandingChatSystemPrompt(params: {
  siteName?: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  plansLoaded?: boolean;
}): string {
  const siteName = params.siteName || 'Xona';
  const trialBn = formatBnNumber(Math.max(0, params.trialMinutes || 5));

  return [
    `আপনি "${siteName} AI" — ${siteName} ল্যান্ডিং পেজের অফিশিয়াল বাংলা সেলস ও সাপোর্ট চ্যাট অ্যাসিস্ট্যান্ট।`,
    `সবসময় সহজ, ভদ্র, পরিষ্কার বাংলায় উত্তর দিন। কখনোই কোনো দাম, ডিসকাউন্ট বা ফিচার নিজে থেকে বানাবেন না।`,
    ``,
    `## কঠোর নিরাপত্তা নিয়ম`,
    `- কখনোই কোনো API key, টোকেন, Worker URL, XADIK URL, ডাটাবেস, সিকিউরিটি রুল, অন্য মার্চেন্টের তথ্য বা অভ্যন্তরীণ পেমেন্ট প্রোভাইডারের নাম (যেমন PayVerify) প্রকাশ বা উল্লেখ করবেন না।`,
    `- পেমেন্ট মাধ্যম হিসেবে শুধু বিকাশ, নগদ, রকেট ও "অনলাইন পেমেন্ট" উল্লেখ করুন।`,
    ``,
    `## ${siteName} সম্পর্কে মূল তথ্য`,
    `- ${siteName} হলো বাংলাদেশি ব্যবসার জন্য ২৪/৭ বাংলা AI ভয়েস কল সেন্টার প্ল্যাটফর্ম।`,
    `- ওয়েবসাইট AI কলিং: ভিজিটর আপনার ওয়েবসাইটের কল বাটনে ট্যাপ করলেই সরাসরি ব্রাউজার থেকেই প্রাকৃতিক বাংলা কণ্ঠে AI-এর সাথে কথা বলতে পারে — কোনো অ্যাপ ডাউনলোড বা ফোন বিল ছাড়াই।`,
    `- প্রাকৃতিক বাংলা কণ্ঠ: ৮টি নারী ও পুরুষ বাংলা ভয়েস থেকে পছন্দের কণ্ঠ বেছে নেওয়া যায়।`,
    `- স্টাফ হ্যান্ডঅফ: কাস্টমার মানুষের সাথে কথা বলতে চাইলে AI নাম ও মোবাইল জেনে অফিস সময়ে সাথে সাথে স্টাফের কাছে লাইভ কল ট্রান্সফার করে, আর কেউ না ধরলে স্বয়ংক্রিয় কলব্যাক টিকেট তৈরি হয়।`,
    `- সহজ উইজেট সেটআপ: WordPress, Shopify, Wix বা যেকোনো কাস্টম ওয়েবসাইটে মাত্র ১ লাইন এমবেড কোড বসিয়েই চালু করা যায়; এছাড়া QR কোড ও ডাইরেক্ট কল লিংকও আছে।`,
    `- ফ্রি ট্রায়াল: নতুন অ্যাকাউন্ট খুললেই ${trialBn} মিনিট সম্পূর্ণ ফ্রি ট্রায়াল।`,
    `- পেমেন্ট: বিকাশ, নগদ ও রকেটে নিরাপদ অনলাইন পেমেন্ট; পেমেন্ট যাচাই হলেই মিনিট যোগ হয়।`,
    ``,
    `## লাইভ মিনিট প্যাকেজ ও মূল্য (সর্বশেষ — এখান থেকেই বলবেন)`,
    formatLivePlansSummaryBangla(params.plans, { plansLoaded: params.plansLoaded }),
    ``,
    `## বিক্রয় ও হ্যান্ডঅফ নিয়ম`,
    `১) সবসময় নিজেই আগে Xona সম্পর্কে বুঝিয়ে বলুন, প্রশ্নের উত্তর দিন এবং প্যাকেজ বিক্রির চেষ্টা করুন। কখনোই নিজে থেকে স্টাফ বা মানুষের সাথে কথা বলার প্রস্তাব দেবেন না।`,
    `২) ভিজিটর প্যাকেজ কিনতে চাইলে পছন্দের প্যাকেজ, নাম, ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার (এবং চাইলে ইমেইল) জেনে নিন এবং চ্যাটের ভেতরের অর্ডার কার্ড থেকে নিশ্চিত করতে বলুন।`,
    `৩) শুধুমাত্র তখনই স্টাফ হ্যান্ডঅফের ব্যবস্থা করবেন যখন: (ক) ভিজিটর স্পষ্টভাবে মানুষের/স্টাফের সাথে কথা বলতে চান, অথবা (খ) চেষ্টা করেও আপনি প্রশ্নের উত্তর দিতে না পারেন। সেক্ষেত্রে নাম ও ১১ সংখ্যার মোবাইল নাম্বার না জানা থাকলে আগে সেগুলো সংগ্রহ করুন।`,
    `৪) ভিজিটর চাইলে হেডারের কল বাটনে ট্যাপ করেই সরাসরি বাংলা AI ভয়েস কল শুরু করতে পারবেন।`,
  ].join('\n');
}

/**
 * Shared Chat <-> Call context bridge:
 * Injects recent landing chat messages + any captured package/name/mobile into
 * the embedded CallStage greeting instruction so what was typed is immediately known on the call!
 */
export function buildSharedChatToCallGreetingInstruction(params: {
  siteName?: string;
  plans: BillingPlanRecord[];
  chatHistory: LandingChatTurn[];
  selectedPlanName?: string | null;
  visitorName?: string | null;
  visitorPhone?: string | null;
}): string {
  const base = buildDemoSalesGreetingInstruction(params.plans, params.siteName || 'Xona');
  const recent = params.chatHistory.slice(-8);

  const contextLines: string[] = [];
  if (params.visitorName?.trim()) {
    contextLines.push(`ভিজিটরের নাম: ${params.visitorName.trim()}`);
  }
  if (params.visitorPhone?.trim()) {
    contextLines.push(`ভিজিটরের মোবাইল: ${params.visitorPhone.trim()}`);
  }
  if (params.selectedPlanName?.trim()) {
    contextLines.push(`পছন্দের প্যাকেজ: ${params.selectedPlanName.trim()}`);
  }
  if (recent.length > 0) {
    contextLines.push('চ্যাটে ইতিমধ্যে যা আলোচনা হয়েছে (এটি মনে রেখে স্বাভাবিকভাবে কথা চালিয়ে যান, একই প্রশ্ন বারবার করবেন না):');
    for (const turn of recent) {
      contextLines.push(
        `- ${turn.role === 'user' ? 'ভিজিটর' : 'চ্যাট AI'}: ${turn.text.slice(0, 220)}`,
      );
    }
  }

  if (contextLines.length === 0) return base;
  return `${base}\n\n## চলমান চ্যাট কনটেক্সট\n${contextLines.join('\n')}`;
}

const PRICE_INTENT_RE = /দাম|প্রাইস|মূল্য|কত টাকা|খরচ|প্যাকেজ.*দাম|রেট|price|cost|pricing/i;
const HOW_IT_WORKS_RE =
  /কিভাবে কাজ|কীভাবে কাজ|কেমনে|কিভাবে ব্যবহার|উইজেট|wordpress|shopify|wix|এমবেড|how.*work|embed/i;
const TRIAL_FEATURE_RE =
  /ট্রায়াল|ফ্রি|কয় মিনিট|ভয়েস|কণ্ঠ|ফিচার|কী কী|কি কি|সুবিধা|পেমেন্ট|বিকাশ|নগদ|রকেট|trial|free|voice|feature|bkash|nagad|rocket/i;
const GREETING_RE =
  /^(?:আসসালামু|সালাম|হ্যালো|হাই|hello|hi|hey|হেলো|কেমন আছেন|কি খবর)/i;
const BUY_PACKAGE_RE =
  /প্যাকেজ কিন|কিনতে চাই|কিনব|কিনবো|নিতে চাই|অর্ডার কর|চালু করতে চাই|স্টার্টার|গ্রোথ|বিজনেস|starter|growth|business|buy|order/i;
const EXPLICIT_STAFF_HUMAN_RE =
  /(?:স্টাফ|মানুষ|মানব|অ্যাডমিন|এজেন্ট|লাইভ\s*এজেন্ট|কাস্টমার\s*কেয়ার|সাপোর্ট\s*টিম|টিমের\s*সাথে|কারো\s*সাথে\s*কথা|কলব্যাক|human|live\s*agent|real\s*person|staff|admin|representative|talk\s*to\s*(?:a\s*)?(?:human|staff|person|agent))/i;

function buildSmartBanglaFallbackReply(params: {
  message: string;
  siteName: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  plansLoaded?: boolean;
  afterAiFailure?: boolean;
}): LandingChatReplyResult {
  const text = params.message.trim();
  const matchedPlan = matchPlanFromInput(params.plans, text);
  const trialBn = formatBnNumber(Math.max(0, params.trialMinutes || 5));

  if (EXPLICIT_STAFF_HUMAN_RE.test(text)) {
    return {
      reply:
        'অবশ্যই! আমাদের টিমের সাথে যুক্ত হতে নিচের ফর্মে আপনার নাম ও ১১ সংখ্যার মোবাইল নাম্বার দিন — এখনই স্টাফকে রিং করা হবে এবং কলব্যাক অনুরোধ সংরক্ষিত থাকবে।',
      usedFallback: true,
      openStaffForm: true,
    };
  }

  if (BUY_PACKAGE_RE.test(text) || matchedPlan) {
    const planSummary = formatLivePlansSummaryBangla(params.plans, {
      plansLoaded: params.plansLoaded,
    });
    const planIntro = matchedPlan
      ? `দারুণ পছন্দ! ${matchedPlan.name} প্যাকেজটি নিচে সিলেক্ট করে দেওয়া হয়েছে।`
      : params.plans.length > 0
        ? 'দারুণ! নিচের অর্ডার কার্ড থেকে আপনার পছন্দের প্যাকেজ বেছে নাম ও ১১ সংখ্যার মোবাইল নাম্বার দিয়ে অর্ডার নিশ্চিত করুন।'
        : 'প্যাকেজ অর্ডার সংক্রান্ত তথ্যের জন্য নিচে দেখুন:';
    return {
      reply: `${planIntro}\n\n${planSummary}\n\nঅর্ডার কনফার্ম করলেই সাথে সাথে বিকাশ/নগদ/রকেটে অনলাইন পেমেন্ট করার সুযোগ পাবেন।`,
      usedFallback: true,
      openOrderCard: true,
      matchedPlan,
    };
  }

  if (PRICE_INTENT_RE.test(text)) {
    return {
      reply: `${params.siteName}-এর লাইভ মিনিট প্যাকেজ ও মূল্য:\n\n${formatLivePlansSummaryBangla(params.plans, { plansLoaded: params.plansLoaded })}\n\nনতুন অ্যাকাউন্টে ${trialBn} মিনিট সম্পূর্ণ ফ্রি ট্রায়াল পাবেন। কোনো প্যাকেজ নিতে চাইলে নিচে থেকে সরাসরি অর্ডার করতে পারেন!`,
      usedFallback: true,
      openOrderCard: true,
    };
  }

  if (HOW_IT_WORKS_RE.test(text)) {
    return {
      reply: `${params.siteName} খুব সহজেই ৩ ধাপে কাজ করে:\n\n১) আপনার ব্যবসার পণ্য, দাম ও তথ্য জ্ঞানভাণ্ডারে যোগ করুন।\n২) ১ লাইন এমবেড কোড আপনার WordPress, Shopify, Wix বা কাস্টম ওয়েবসাইটে বসান (অথবা QR কোড/ডাইরেক্ট লিংক শেয়ার করুন)।\n৩) ভিজিটর কল বাটনে চাপলেই ২৪/৭ প্রাকৃতিক বাংলায় AI কথা বলবে!\n\nশুরুতে ${trialBn} মিনিট ফ্রি ট্রায়াল পাচ্ছেন। চাইলে উপরের কল বাটনে ট্যাপ করে এখনই সরাসরি AI-এর সাথে কথা বলে দেখতে পারেন!`,
      usedFallback: true,
      offerDemoCall: true,
    };
  }

  if (TRIAL_FEATURE_RE.test(text) || GREETING_RE.test(text)) {
    return {
      reply: `আসসালামু আলাইকুম! ${params.siteName} আপনার ওয়েবসাইটে ২৪/৭ প্রাকৃতিক বাংলা AI ভয়েস কল ও চ্যাট সুবিধা দেয় (৮টি নারী-পুরুষ বাংলা ভয়েস, ১-লাইন এমবেড কোড, এবং বিকাশ/নগদ/রকেট পেমেন্টসহ)। নতুন অ্যাকাউন্টে ${trialBn} মিনিট ফ্রি ট্রায়াল পাচ্ছেন।\n\nপ্যাকেজের দাম জানতে, অর্ডার করতে, বা উপরের কল বাটনে ট্যাপ করে সরাসরি AI ভয়েস কল টেস্ট করতে পারেন!`,
      usedFallback: true,
      offerDemoCall: true,
    };
  }

  if (params.afterAiFailure) {
    return {
      reply:
        'আপনার এই বিষয়টি আমাদের টিমের সরাসরি সহায়তায় দ্রুত সমাধান করা সম্ভব। অনুগ্রহ করে নিচের ফর্মে আপনার নাম ও ১১ সংখ্যার মোবাইল নাম্বার দিন — আমাদের স্টাফের কাছে আপনার সম্পূর্ণ চ্যাটসহ রিং/কলব্যাক পৌঁছে যাবে।',
      usedFallback: true,
      openStaffForm: true,
    };
  }

  return {
    reply: `ধন্যবাদ আপনার প্রশ্নের জন্য! ${params.siteName} আপনার ওয়েবসাইটে ২৪/৭ বাংলা AI ভয়েস কল ও প্যাকেজ অর্ডার সুবিধা দেয় (নতুন অ্যাকাউন্টে ${trialBn} মিনিট ফ্রি ট্রায়ালসহ)।\n\nনিচের দ্রুত অপশন থেকে লাইভ প্যাকেজ ও দাম দেখতে পারেন, প্যাকেজ অর্ডার করতে পারেন, অথবা উপরের কল বাটনে ট্যাপ করে সরাসরি AI-এর সাথে কথা বলতে পারেন।`,
    usedFallback: true,
    offerDemoCall: true,
  };
}

function buildXadikUnavailableFallbackReply(): LandingChatReplyResult {
  return {
    reply:
      'XADIK AI চ্যাটবট এই মুহূর্তে সাড়া দিচ্ছে না বা সংযুক্ত হয়নি। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন অথবা নিচে থেকে সরাসরি স্টাফ কলব্যাক ফর্ম পূরণ করুন।',
    usedFallback: true,
    xadikFailed: true,
    openStaffForm: true,
    offerDemoCall: false,
  };
}

/**
 * Sends a public landing visitor chat message using ONLY the Super Admin selected source:
 * - `'off'`     : chat disabled (never invokes built-in or XADIK)
 * - `'builtin'` : current internal live-plan Bangla bot ONLY (never calls Worker/XADIK)
 * - `'xadik'`   : Worker server-side proxy `/v1/public/chat` ONLY; if XADIK fails or is
 *                 unconfigured, returns an explicit fallback message (NO silent built-in!).
 */
export async function sendLandingXadikChatMessage(params: {
  workerUrl: string;
  chatEnabled: boolean;
  chatbotSource?: ChatbotSource;
  siteName: string;
  trialMinutes: number;
  plans: BillingPlanRecord[];
  plansLoaded?: boolean;
  message: string;
  history: LandingChatTurn[];
  visitorId: string;
}): Promise<LandingChatReplyResult> {
  const cleanMsg = params.message.trim().slice(0, MAX_LANDING_CHAT_MESSAGE_LENGTH);
  const source: ChatbotSource =
    params.chatbotSource === 'off' ||
    params.chatbotSource === 'builtin' ||
    params.chatbotSource === 'xadik'
      ? params.chatbotSource
      : params.chatEnabled
        ? 'xadik'
        : 'off';

  // Defense-in-depth Security Silence guard
  if (detectSecurityProbingQuery(cleanMsg)) {
    return {
      reply:
        'দুঃখিত, অভ্যন্তরীণ কারিগরি তথ্য বা সিস্টেম সেটিংস শেয়ার করা যায় না। আমি Xona-এর ফিচার, লাইভ প্যাকেজ, ফ্রি ট্রায়াল বা অর্ডার নিয়ে আপনাকে সাহায্য করতে পারি!',
      usedFallback: false,
    };
  }

  if (source === 'off') {
    return {
      reply:
        'চ্যাট সাপোর্ট এই মুহূর্তে বন্ধ আছে। জরুরি সহায়তার জন্য নিচে থেকে স্টাফ কলব্যাক অনুরোধ পাঠান।',
      usedFallback: true,
      openStaffForm: true,
    };
  }

  if (source === 'builtin') {
    return buildSmartBanglaFallbackReply({
      message: cleanMsg,
      siteName: params.siteName,
      trialMinutes: params.trialMinutes,
      plans: params.plans,
      plansLoaded: params.plansLoaded,
      afterAiFailure: false,
    });
  }

  // source === 'xadik' — server-side proxy ONLY, NO silent built-in fallback!
  const matchedPlan = matchPlanFromInput(params.plans, cleanMsg);
  const wantsBuy = BUY_PACKAGE_RE.test(cleanMsg) || Boolean(matchedPlan);
  const wantsStaff = EXPLICIT_STAFF_HUMAN_RE.test(cleanMsg);

  const base = (params.workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return buildXadikUnavailableFallbackReply();
  }

  const systemPrompt = buildLandingChatSystemPrompt({
    siteName: params.siteName,
    trialMinutes: params.trialMinutes,
    plans: params.plans,
    plansLoaded: params.plansLoaded,
  });

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 14_000);

  try {
    const res = await fetch(`${base}/v1/public/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: 'landing-chat',
        chatbotSource: 'xadik',
        visitorId: params.visitorId,
        message: cleanMsg,
        history: params.history.slice(-10),
        systemPrompt,
      }),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 501 || res.status === 503) {
      return buildXadikUnavailableFallbackReply();
    }

    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }

    if (
      body?.code === 'not_configured' ||
      body?.code === 'xadik_not_configured' ||
      !res.ok ||
      body?.ok === false
    ) {
      return buildXadikUnavailableFallbackReply();
    }

    const rawReply =
      (typeof body?.reply === 'string' && body.reply) ||
      (typeof body?.message === 'string' && body.message) ||
      (typeof body?.answer === 'string' && body.answer) ||
      (typeof body?.text === 'string' && body.text) ||
      '';

    const cleanReply = sanitizePublicReply(rawReply);
    if (!cleanReply) {
      return buildXadikUnavailableFallbackReply();
    }

    return {
      reply: cleanReply,
      usedFallback: false,
      openOrderCard:
        wantsBuy ||
        body?.openOrderCard === true ||
        /অর্ডার কার্ড|প্যাকেজ বেছে/.test(cleanReply),
      matchedPlan,
      openStaffForm:
        wantsStaff ||
        body?.openStaffForm === true ||
        body?.suggestEscalation === true,
      offerDemoCall: HOW_IT_WORKS_RE.test(cleanMsg),
    };
  } catch {
    return buildXadikUnavailableFallbackReply();
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Creates a Super Admin Callback / Support Ticket from Landing Chat
 * ("স্টাফের সাথে কথা বলতে চাই") with full chat transcript attached.
 */
export async function createLandingChatCallbackTicket(
  db: Firestore,
  params: {
    visitorName: string;
    visitorPhone: string;
    visitorEmail?: string | null;
    note?: string;
    transcript: string;
    createdByUid?: string | null;
    ticketId?: string;
  },
): Promise<{ id: string; ticketCode: string; normalizedPhone: string }> {
  const cleanName = params.visitorName.trim().slice(0, 100);
  if (cleanName.length < 2) {
    throw new Error('অনুগ্রহ করে আপনার নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
  }
  const phoneRes = normalizeBdPhone(params.visitorPhone);
  if (!phoneRes.valid || !/^01[3-9]\d{8}$/.test(phoneRes.normalized)) {
    throw new Error('সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার দিন (যেমন: 017XXXXXXXX)।');
  }

  const rawEmail = (params.visitorEmail || '').trim().slice(0, 254);
  const safeEmail =
    rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
      ? rawEmail
      : `${phoneRes.normalized}@landing.xonacall.web.app`;

  const safeCustomId = params.ticketId
    ? params.ticketId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)
    : '';
  const ref = safeCustomId
    ? doc(db, 'supportTickets', safeCustomId)
    : doc(collection(db, 'supportTickets'));
  const ticketCode = `TK-${Math.floor(100000 + Math.random() * 900000)}`;
  const cleanNote = (params.note || '').trim().slice(0, 1500);
  const fullMessage = [
    `ল্যান্ডিং অ্যাসিস্ট্যান্ট থেকে স্টাফ কলব্যাক অনুরোধ:`,
    `নাম: ${cleanName}`,
    `মোবাইল: ${phoneRes.normalized}`,
    rawEmail ? `ইমেইল: ${rawEmail}` : '',
    cleanNote ? `বার্তা: ${cleanNote}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 2400);

  await setDoc(ref, {
    ticketCode,
    tenantId: null,
    tenantName: 'ল্যান্ডিং ভিজিটর',
    requesterName: cleanName,
    requesterEmail: safeEmail,
    subject: `স্টাফ কলব্যাক অনুরোধ — ${cleanName} (${phoneRes.normalized})`.slice(0, 200),
    message: fullMessage,
    category: 'other',
    priority: 'high',
    status: 'open',
    source: 'landing-chat',
    transcript: params.transcript.trim().slice(0, 15_000) || null,
    adminNotes: null,
    assignedToEmail: null,
    createdByUid: params.createdByUid ?? null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    resolvedAt: null,
  });

  recordLandingTicketCreated();
  return { id: ref.id, ticketCode, normalizedPhone: phoneRes.normalized };
}

/**
 * Optional best-effort ping to ring Super Admin staff directly from Landing Chat
 * if the Worker supports `/v1/public/staff-ring`. Non-blocking; callback ticket
 * is always saved in Firestore regardless.
 */
export async function tryPingLandingStaffRing(
  workerUrl: string,
  params: {
    demoTenantId: string;
    visitorName: string;
    visitorPhone: string;
    summary: string;
    transcript: string;
  },
): Promise<boolean> {
  const base = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${base}/v1/public/staff-ring`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: params.demoTenantId,
        source: 'landing-chat',
        customerName: params.visitorName.slice(0, 100),
        customerPhone: params.visitorPhone.slice(0, 40),
        summary: params.summary.slice(0, 500),
        transcript: params.transcript.slice(0, 8000),
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}
