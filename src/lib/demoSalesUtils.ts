import {
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import {
  computeTotalPlanMinutes,
  detectCanonicalTierKey,
  formatBnBdt,
  formatBnNumber,
  generateBillingAuditId,
  isSafeHttpsUrl,
  normalizePlanType,
} from './billingUtils';
import { extractPhoneFromTranscript } from './handoffUtils';
import type { TranscriptEntry } from './geminiLiveSession';
import { normalizeBdPhone } from './sipUtils';
import type {
  BillingAuditAction,
  BillingOrderPlanSnapshot,
  BillingPlanRecord,
  DemoOrderStatus,
  DemoPackageOrderRecord,
  TenantRecord,
} from '../types/xona';

export interface DemoPaymentWalletOption {
  method: string;
  number: string;
  accountType?: string;
}

export type DemoWorkerPaymentSessionResult =
  | {
      ok: true;
      sessionId: string;
      paymentUrl: string;
      wallets: DemoPaymentWalletOption[];
      method: string;
      expiresAt: string;
    }
  | {
      ok: false;
      notConfigured: boolean;
      message: string;
    };

/**
 * Returns active sellable packages from Super Admin Plans (never hardcoded prices).
 */
export function getSellableDemoPlans(plans: BillingPlanRecord[]): BillingPlanRecord[] {
  const active = plans.filter((p) => p.isActive !== false);
  const packages = active.filter((p) => normalizePlanType(p.type) !== 'topup');
  return packages.length > 0 ? packages : active;
}

/**
 * Builds the live-plan Bangla sales prompt injected right after setupComplete
 * for landing-demo calls ONLY. Prices & minutes come strictly from live Super Admin plans.
 */
export function buildDemoSalesGreetingInstruction(
  plans: BillingPlanRecord[],
  siteName = 'Xona',
): string {
  const sellable = getSellableDemoPlans(plans);
  const planLines =
    sellable.length > 0
      ? sellable
          .map((p) => {
            const totalMin = computeTotalPlanMinutes(p.minutes, p.bonusMinutes);
            const bonusText =
              p.bonusMinutes > 0 ? ` (+${formatBnNumber(p.bonusMinutes)} বোনাস)` : '';
            return `• ${p.name} (packageId: "${p.id}"): ${formatBnNumber(totalMin)} মিনিট${bonusText}, মূল্য ${formatBnBdt(p.priceBdt)}`;
          })
          .join('\n')
      : '• বর্তমানে সক্রিয় প্যাকেজ তালিকা অ্যাডমিন প্যানেল থেকে লোড হয়নি — কোনো দাম বানিয়ে বলবেন না।';

  return [
    `কল শুরু হয়েছে। সালাম দিয়ে আন্তরিকভাবে বাংলায় কথা শুরু করুন এবং সংক্ষেপে ${siteName}-এর পরিচয় দিন।`,
    `বিক্রয় নির্দেশনা (শুধুমাত্র এই লাইভ ডেমো কলের জন্য):`,
    `১) প্রথমে নিজেই ${siteName} ব্যাখ্যা করুন ও নলেজ থেকে প্রশ্নের উত্তর দিন। ভিজিটর আগ্রহ দেখালে নিচের লাইভ প্যাকেজ তালিকা থেকে কোন প্যাকেজটি নিতে চান তা জিজ্ঞাসা করুন। কখনোই নিজের থেকে কোনো দাম বা ডিসকাউন্ট বানাবেন না:`,
    planLines,
    `২) ভিজিটর কোনো প্যাকেজ পছন্দ করলেই show_package_card(packageId) টুল কল করুন যাতে স্ক্রিনে প্যাকেজ অর্ডার কার্ড ভেসে ওঠে।`,
    `৩) এরপর অর্ডার করার জন্য ভিজিটরের নাম ও ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার (01...) এবং চাইলে ইমেইল জেনে নিন।`,
    `৪) অর্ডার তৈরির আগে অবশ্যই প্যাকেজের নাম, ঠিক মূল্য ও মোবাইল নাম্বার আবার পড়ে শোনান এবং ভিজিটরের স্পষ্ট নিশ্চিতকরণ নিন। নিশ্চিত হলে create_pending_order(name, mobile, packageId) টুল কল করুন এবং স্ক্রিনের "অর্ডার করুন" বাটনে ট্যাপ করতে বলুন।`,
    `৫) ভিজিটর যদি বলেন এখনই পেমেন্ট করবেন, তবে open_payment_session(orderId) টুল কল করুন যাতে কলের ভেতরেই পেমেন্ট শিট খুলে যায় (কখনোই কোনো তৃতীয় পক্ষের পেমেন্ট গেটওয়ের নাম উল্লেখ করবেন না)।`,
    `৬) কখনোই নিজে থেকে স্টাফ বা মানুষের সাথে কথা বলার প্রস্তাব দেবেন না। নিজেই বোঝান ও বিক্রি সম্পন্ন করার চেষ্টা করুন। শুধুমাত্র তখনই request_human_handoff কল করবেন যখন: (ক) ভিজিটর স্পষ্টভাবে মানুষ/স্টাফের সাথে কথা বলতে চান, অথবা (খ) চেষ্টা করেও আপনি প্রশ্নের উত্তর দিতে না পারেন। তবে request_human_handoff কল করার আগে ভিজিটরের নাম ও ১১ সংখ্যার মোবাইল নাম্বার (01...) না জানা থাকলে আগে সেগুলো জেনে নিন, তারপর নাম, মোবাইল নাম্বার ও সারাংশসহ হ্যান্ডঅফ করুন।`,
  ].join('\n');
}

/**
 * Resolves a package from AI tool argument or spoken Bangla/English phrase
 * against the live Super Admin plans catalog.
 */
export function matchPlanFromInput(
  plans: BillingPlanRecord[],
  rawInput?: string | null,
): BillingPlanRecord | null {
  const sellable = getSellableDemoPlans(plans);
  if (sellable.length === 0) return null;
  const query = (rawInput || '').trim().toLowerCase();
  if (!query) return null;

  // 1. Exact id or planId match
  const exact = sellable.find(
    (p) => p.id.toLowerCase() === query || p.planId.toLowerCase() === query,
  );
  if (exact) return exact;

  // 2. Exact or substring name match
  const byName = sellable.find((p) => {
    const n = p.name.trim().toLowerCase();
    return n === query || n.includes(query) || query.includes(n);
  });
  if (byName) return byName;

  // 3. Canonical tier alias match (starter / growth / business)
  const wantedTier: 'starter' | 'growth' | 'business' | null =
    /starter|স্টার্টার|স্টাটার|ছোট|বেসিক|100|১০০/.test(query)
      ? 'starter'
      : /growth|গ্রোথ|গ্রোত|মাঝারি|মিডিয়াম|জনপ্রিয়|500|৫০০/.test(query)
        ? 'growth'
        : /business|বিজনেস|বড়|এন্টারপ্রাইজ|2000|২০০০|২,০০০|2,000/.test(query)
          ? 'business'
          : null;

  if (wantedTier) {
    const tierMatch = sellable.find((p) => detectCanonicalTierKey(p) === wantedTier);
    if (tierMatch) return tierMatch;
  }

  return null;
}

const BUY_INTENT_REGEX =
  /নিতে চাই|নিব|নিবো|কিনতে চাই|কিনব|কিনবো|অর্ডার|প্যাকেজ|প্ল্যান|চালু করতে চাই|স্টার্টার|গ্রোথ|বিজনেস|starter|growth|business|order|buy|package|plan/i;

const PAY_NOW_INTENT_REGEX =
  /এখনই পেমেন্ট|এখন পেমেন্ট|পেমেন্ট করব|পেমেন্ট করবো|টাকা পাঠাব|বিকাশ|নগদ|রকেট|pay now|payment/i;

function extractEmailFromText(text: string): string | null {
  const match = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match ? match[0].trim().slice(0, 120) : null;
}

function extractCustomerNameFromTranscript(entries: TranscriptEntry[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.speaker !== 'customer') continue;
    const text = entry.text.trim();
    const patterns = [
      /(?:আমার নাম|আমি)\s+([^\d,।!?]{2,36})/,
      /(?:my name is|i am|this is)\s+([a-zA-Z\s.]{2,36})/i,
    ];
    for (const re of patterns) {
      const m = text.match(re);
      if (m && m[1]) {
        const candidate = m[1]
          .replace(/(?:বলছি|কথা বলছি|থেকে|নাম্বার|মোবাইল|ফোন|প্যাকেজ|স্টার্টার|গ্রোথ|বিজনেস).*$/i, '')
          .trim();
        if (candidate.length >= 2 && candidate.length <= 40) {
          return candidate;
        }
      }
    }
  }
  return null;
}

export interface ExtractedDemoSalesSignals {
  matchedPlan: BillingPlanRecord | null;
  customerPhone: string | null;
  customerName: string | null;
  customerEmail: string | null;
  wantsToPayNow: boolean;
}

/**
 * Extracts live package choice, customer name, BD mobile number, email,
 * and pay-now intent from the live call transcript for seamless auto-fill.
 */
export function extractDemoOrderSignalsFromTranscript(
  entries: TranscriptEntry[],
  plans: BillingPlanRecord[],
): ExtractedDemoSalesSignals {
  const sellable = getSellableDemoPlans(plans);
  let matchedPlan: BillingPlanRecord | null = null;
  let customerEmail: string | null = null;
  let wantsToPayNow = false;

  const customerTurns = entries.filter((e) => e.speaker === 'customer');
  for (let i = customerTurns.length - 1; i >= 0; i--) {
    const text = customerTurns[i].text;
    if (!customerEmail) {
      customerEmail = extractEmailFromText(text);
    }
    if (!wantsToPayNow && i >= customerTurns.length - 2 && PAY_NOW_INTENT_REGEX.test(text)) {
      wantsToPayNow = true;
    }
    if (!matchedPlan && BUY_INTENT_REGEX.test(text)) {
      // Check specific package keywords in customer turn
      const byExplicit = sellable.find((p) => {
        const nameLower = p.name.trim().toLowerCase();
        const tLower = text.toLowerCase();
        if (nameLower && tLower.includes(nameLower)) return true;
        const tier = detectCanonicalTierKey(p);
        if (tier === 'starter' && /starter|স্টার্টার|স্টাটার|১০০\s*মিনিট|100\s*min/i.test(text)) {
          return true;
        }
        if (tier === 'growth' && /growth|গ্রোথ|গ্রোত|৫০০\s*মিনিট|500\s*min/i.test(text)) {
          return true;
        }
        if (
          tier === 'business' &&
          /business|বিজনেস|২০০০\s*মিনিট|২,০০০\s*মিনিট|2000\s*min/i.test(text)
        ) {
          return true;
        }
        return false;
      });
      if (byExplicit) {
        matchedPlan = byExplicit;
      }
    }
  }

  const rawPhone = extractPhoneFromTranscript(entries);
  const phoneCheck = rawPhone ? normalizeBdPhone(rawPhone) : null;
  const customerPhone = phoneCheck?.valid ? phoneCheck.normalized : null;
  const customerName = extractCustomerNameFromTranscript(entries);

  return {
    matchedPlan,
    customerPhone,
    customerName,
    customerEmail,
    wantsToPayNow,
  };
}

/**
 * Deterministic orderId derived from the live call sessionId so duplicate taps
 * or duplicate tool calls inside the same call session NEVER create duplicate orders.
 */
export function deriveDeterministicDemoOrderId(callSessionId: string): string {
  const cleaned = (callSessionId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  // Lightweight FNV-1a 32-bit hash + suffix for short, readable, collision-safe ID
  let hash = 0x811c9dc5;
  for (let i = 0; i < callSessionId.length; i++) {
    hash ^= callSessionId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(0, 7);
  const tail = cleaned.slice(-4).padStart(4, 'X');
  return `XND-${hex}${tail}`;
}

export async function createDemoPendingOrder(
  db: Firestore,
  params: {
    callSessionId: string;
    source?: 'landing-demo-call' | 'landing-chat';
    plan: BillingPlanRecord;
    customerName: string;
    customerPhone: string;
    customerEmail?: string | null;
    transcript?: string;
    summary?: string;
  },
): Promise<DemoPackageOrderRecord> {
  const cleanName = params.customerName.trim().slice(0, 120);
  if (cleanName.length < 2) {
    throw new Error('অনুগ্রহ করে আপনার নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
  }

  const normPhone = normalizeBdPhone(params.customerPhone);
  if (!normPhone.valid || !/^01[3-9]\d{8}$/.test(normPhone.normalized)) {
    throw new Error('সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার দিন (যেমন: 017XXXXXXXX)।');
  }

  const rawEmail = (params.customerEmail || '').trim().slice(0, 254);
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw new Error('ইমেইল ঠিকানাটি সঠিক নয় (অথবা খালি রাখুন)।');
  }

  const orderId = deriveDeterministicDemoOrderId(params.callSessionId);
  const totalMinutes = computeTotalPlanMinutes(params.plan.minutes, params.plan.bonusMinutes);
  const planSnapshot: BillingOrderPlanSnapshot = {
    name: params.plan.name,
    minutes: params.plan.minutes,
    bonusMinutes: params.plan.bonusMinutes,
    priceBdt: params.plan.priceBdt,
    validityDays: params.plan.validityDays,
    totalMinutes,
  };

  const orderRef = doc(db, 'demoOrders', orderId);
  const orderSource: 'landing-demo-call' | 'landing-chat' =
    params.source === 'landing-chat' ? 'landing-chat' : 'landing-demo-call';
  const payload = {
    orderId,
    callSessionId: params.callSessionId.slice(0, 128),
    source: orderSource,
    planId: params.plan.id,
    planSnapshot,
    amountBdt: params.plan.priceBdt,
    customerName: cleanName,
    customerPhone: normPhone.normalized,
    customerEmail: rawEmail || null,
    transcript: (params.transcript || '').slice(0, 30000),
    summary: (params.summary || '').slice(0, 2000),
    status: 'pending' as DemoOrderStatus,
    paymentVerified: false,
    paymentRef: null,
    customerTrxNote: null,
    paymentMethod: null,
    paymentWallet: null,
    paymentSessionId: null,
    paymentSessionExpiresAt: null,
    creditedMinutes: 0,
    linkedTenantId: null,
    adminNote: null,
    reviewedByUid: null,
    reviewedByEmail: null,
    reviewedAt: null,
    paidAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(orderRef, payload);

  return {
    id: orderId,
    ...payload,
    createdAt: null,
    updatedAt: null,
  };
}

export async function attachDemoOrderPaymentSession(
  db: Firestore,
  orderId: string,
  session: {
    sessionId: string;
    walletNumber: string;
    method: string;
    expiresAt: string;
  },
): Promise<void> {
  await updateDoc(doc(db, 'demoOrders', orderId), {
    paymentSessionId: session.sessionId.slice(0, 160) || null,
    paymentWallet: session.walletNumber.slice(0, 80) || null,
    paymentMethod: session.method.slice(0, 80) || null,
    paymentSessionExpiresAt: session.expiresAt.slice(0, 60) || null,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Stores visitor's TrxID note on a pending demo order.
 * SECURITY: NEVER transitions status to 'paid' — only verified server status does.
 */
export async function saveDemoOrderTrxNote(
  db: Firestore,
  orderId: string,
  trxId: string,
): Promise<void> {
  const clean = trxId.trim().slice(0, 160);
  if (clean.length < 4) {
    throw new Error('সঠিক TrxID লিখুন (কমপক্ষে ৪ অক্ষর)।');
  }
  await updateDoc(doc(db, 'demoOrders', orderId), {
    customerTrxNote: clean,
    updatedAt: serverTimestamp(),
  });
}

export async function syncDemoOrderTranscript(
  db: Firestore,
  orderId: string,
  transcript: string,
  summary: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'demoOrders', orderId), {
      transcript: transcript.slice(0, 30000),
      summary: summary.slice(0, 2000),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if order already moved out of pending
  }
}

/**
 * Opens a payment session via Xona Worker's existing billing endpoint
 * (backed by Super Admin's PayVerify connection behind the scenes).
 * Never exposes internal payment provider names to visitors.
 */
export async function createDemoWorkerPaymentSession(
  workerUrl: string,
  params: {
    demoTenantId: string;
    orderId: string;
    source?: 'landing-demo-call' | 'landing-chat';
    amountBdt: number;
    minutes?: number;
    customerName: string;
    customerPhone: string;
    planId: string;
  },
): Promise<DemoWorkerPaymentSessionResult> {
  const base = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return {
      ok: false,
      notConfigured: true,
      message: 'অনলাইন পেমেন্ট সেশন এই মুহূর্তে চালু নেই। আপনার অর্ডার সংরক্ষিত হয়েছে — আমাদের টিম দ্রুত যোগাযোগ করবে।',
    };
  }

  const amountPaisa = Math.round((Number(params.amountBdt) || 0) * 100);
  const minutes = Math.max(0, Math.round(Number(params.minutes) || 0));

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const endpointUrl = `${base}/v1/billing/order`;
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tenantId: params.demoTenantId,
        orderId: params.orderId,
        amountPaisa,
        minutes,
        source: params.source === 'landing-chat' ? 'landing-chat' : 'landing-demo-call',
        amountBdt: params.amountBdt,
        planId: params.planId,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      body = null;
    }

    console.info('[PayVerify demo billing/order]', {
      url: endpointUrl,
      status: res.status,
      body,
    });

    if (res.status === 404 || res.status === 501 || res.status === 503) {
      return {
        ok: false,
        notConfigured: true,
        message: 'অনলাইন পেমেন্ট সেশন এই মুহূর্তে প্রস্তুত হচ্ছে। আপনার অর্ডার সংরক্ষিত আছে — নিচে TrxID দিলে বা কল শেষ করলে আমাদের টিম দ্রুত নিশ্চিত করবে।',
      };
    }

    if (!res.ok || body?.ok === false) {
      const rawMsg =
        (typeof body?.error === 'string' && body.error.trim()) ||
        (typeof body?.message === 'string' && body.message.trim()) ||
        '';
      // Strip any accidental third-party provider brand mention before showing to visitor
      const sanitizedMsg = rawMsg
        ? rawMsg.replace(/pay\s*verify/gi, 'অনলাইন পেমেন্ট')
        : 'পেমেন্ট সেশন শুরু করা যায়নি। আপনার অর্ডার অপেক্ষমাণ আছে — আবার চেষ্টা করুন।';
      return {
        ok: false,
        notConfigured: false,
        message: sanitizedMsg,
      };
    }

    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    const paymentUrl = typeof body?.paymentUrl === 'string' ? body.paymentUrl.trim() : '';
    const walletNumber = typeof body?.walletNumber === 'string' ? body.walletNumber.trim() : '';
    const method = typeof body?.method === 'string' && body.method.trim()
      ? body.method.trim().replace(/pay\s*verify/gi, 'মোবাইল ব্যাংকিং')
      : 'মোবাইল ব্যাংকিং';
    const expiresAt = typeof body?.expiresAt === 'string' ? body.expiresAt.trim() : '';

    const wallets: DemoPaymentWalletOption[] = [];

    // Parse multi-wallet responses if Worker returns wallets[] / methods[] / numbers map
    const rawWallets = Array.isArray(body?.wallets)
      ? body.wallets
      : Array.isArray(body?.paymentMethods)
        ? body.paymentMethods
        : [];
    for (const entry of rawWallets) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const num =
        (typeof e.number === 'string' && e.number.trim()) ||
        (typeof e.walletNumber === 'string' && e.walletNumber.trim()) ||
        (typeof e.accountNumber === 'string' && e.accountNumber.trim()) ||
        '';
      if (!num) continue;
      const m =
        (typeof e.method === 'string' && e.method.trim()) ||
        (typeof e.name === 'string' && e.name.trim()) ||
        (typeof e.provider === 'string' && e.provider.trim()) ||
        'মোবাইল ব্যাংকিং';
      wallets.push({
        method: m.replace(/pay\s*verify/gi, 'মোবাইল ব্যাংকিং'),
        number: num,
        accountType: typeof e.accountType === 'string' ? e.accountType.trim() : undefined,
      });
    }

    if (body?.numbers && typeof body.numbers === 'object' && !Array.isArray(body.numbers)) {
      const nums = body.numbers as Record<string, unknown>;
      const pairs: [string, string][] = [
        ['bkash', 'bKash'],
        ['nagad', 'Nagad'],
        ['rocket', 'Rocket'],
      ];
      for (const [k, label] of pairs) {
        const val = nums[k];
        if (typeof val === 'string' && val.trim() && !wallets.some((w) => w.number === val.trim())) {
          wallets.push({ method: label, number: val.trim() });
        }
      }
    }

    if (wallets.length === 0 && walletNumber) {
      wallets.push({ method, number: walletNumber });
    }

    if (!sessionId && wallets.length === 0 && !paymentUrl) {
      return {
        ok: false,
        notConfigured: false,
        message: 'পেমেন্ট তথ্য পাওয়া যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
      };
    }

    return {
      ok: true,
      sessionId,
      paymentUrl,
      wallets,
      method,
      expiresAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      notConfigured: false,
      message: isAbort
        ? 'পেমেন্ট সেশন লোড হতে বেশি সময় লাগছে। আবার চেষ্টা করুন।'
        : 'পেমেন্ট সার্ভারের সাথে সংযোগ করা যায়নি। আপনার অর্ডার অপেক্ষমাণ হিসেবে সংরক্ষিত আছে।',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function getDemoOrderStatusMeta(status: DemoOrderStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'paid':
      return {
        label: 'পরিশোধিত',
        badgeClass: 'bg-[#2FBF71]/16 text-[#146C3B] dark:text-[#7CE8AB] border-[#2FBF71]/40',
      };
    case 'confirmed':
      return {
        label: 'নিশ্চিত',
        badgeClass: 'bg-[#0E6B5C]/16 text-[#0E6B5C] dark:text-[#6EE7C8] border-[#0E6B5C]/40',
      };
    case 'cancelled':
      return {
        label: 'বাতিল',
        badgeClass: 'bg-[#E4572E]/14 text-[#B83914] dark:text-[#FFB09A] border-[#E4572E]/40',
      };
    default:
      return {
        label: 'অপেক্ষমাণ',
        badgeClass: 'bg-[#E9A426]/18 text-[#8F5F09] dark:text-[#F6CB73] border-[#E9A426]/45',
      };
  }
}

/**
 * Super Admin confirms a landing-demo package order.
 * If a registered tenantId is linked (matching buyer's account), atomically credits
 * package minutes following existing billing rules + writes a billingAudit entry.
 */
export async function confirmDemoOrderAdminTx(
  db: Firestore,
  params: {
    orderId: string;
    adminNote: string;
    actorUid: string;
    actorEmail: string;
    creditToTenantId?: string | null;
  },
): Promise<{ creditedMinutes: number; linkedTenantName?: string }> {
  const note = params.adminNote.trim().slice(0, 500) || 'সুপার অ্যাডমিন কর্তৃক নিশ্চিত';
  const orderRef = doc(db, 'demoOrders', params.orderId);
  const targetTenantId = params.creditToTenantId?.trim() || null;

  return runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('ডেমো অর্ডারটি খুঁজে পাওয়া যায়নি।');
    }
    const orderData = orderSnap.data() as DemoPackageOrderRecord;
    if (orderData.status === 'cancelled') {
      throw new Error('বাতিল হওয়া অর্ডার নিশ্চিত করা যায় না।');
    }

    let creditedMinutes = Number(orderData.creditedMinutes) || 0;
    let linkedTenantName: string | undefined;

    if (targetTenantId && creditedMinutes <= 0) {
      const tenantRef = doc(db, 'tenants', targetTenantId);
      const tenantSnap = await tx.get(tenantRef);
      if (!tenantSnap.exists()) {
        throw new Error('নির্বাচিত ব্যবসার অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।');
      }
      const tenantData = tenantSnap.data() as TenantRecord;
      const balanceBefore = Math.max(0, Number(tenantData.minutesBalance) || 0);
      const pkgMinutes = Math.max(
        0,
        Number(orderData.planSnapshot?.totalMinutes) ||
          computeTotalPlanMinutes(
            orderData.planSnapshot?.minutes || 0,
            orderData.planSnapshot?.bonusMinutes || 0,
          ),
      );
      const balanceAfter = balanceBefore + pkgMinutes;
      creditedMinutes = pkgMinutes;
      linkedTenantName = tenantData.businessName;

      tx.update(tenantRef, { minutesBalance: balanceAfter });

      const auditId = generateBillingAuditId();
      tx.set(doc(db, 'billingAudit', auditId), {
        auditId,
        tenantId: targetTenantId,
        tenantName: (tenantData.businessName || orderData.customerName || 'ব্যবসা').slice(0, 120),
        actionType: 'manual_approve' as BillingAuditAction,
        orderId: params.orderId,
        deltaMinutes: pkgMinutes,
        balanceBefore,
        balanceAfter,
        reason: `ডেমো কল অর্ডার (${params.orderId}): ${note}`.slice(0, 500),
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        createdAt: serverTimestamp(),
      });
    }

    tx.update(orderRef, {
      status: 'confirmed' as DemoOrderStatus,
      creditedMinutes,
      linkedTenantId: targetTenantId || orderData.linkedTenantId || null,
      adminNote: note,
      reviewedByUid: params.actorUid,
      reviewedByEmail: params.actorEmail,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return { creditedMinutes, linkedTenantName };
  });
}

export async function cancelDemoOrderAdminTx(
  db: Firestore,
  params: {
    orderId: string;
    adminNote: string;
    actorUid: string;
    actorEmail: string;
  },
): Promise<void> {
  const note = params.adminNote.trim().slice(0, 500);
  if (note.length < 3) {
    throw new Error('বাতিলের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
  }
  const orderRef = doc(db, 'demoOrders', params.orderId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) {
      throw new Error('ডেমো অর্ডারটি খুঁজে পাওয়া যায়নি।');
    }
    const data = snap.data() as DemoPackageOrderRecord;
    if (data.status === 'paid' || data.status === 'confirmed') {
      throw new Error('ইতিমধ্যে নিশ্চিত বা পরিশোধিত অর্ডার সরাসরি বাতিল করা যাবে না।');
    }
    tx.update(orderRef, {
      status: 'cancelled' as DemoOrderStatus,
      adminNote: note,
      reviewedByUid: params.actorUid,
      reviewedByEmail: params.actorEmail,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}
