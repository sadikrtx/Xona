import {
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { logAdminAudit } from './adminOpsUtils';
import { formatBnNumber, isSafeHttpsUrl } from './billingUtils';
import { IS_PRODUCTION } from './environment';
import { getDhakaDateKey } from './launchDefaults';
import {
  buildSupportKnowledgeItems,
  DEFAULT_SUPPORT_CALL_CAP_MINUTES,
  detectSecurityProbingQuery,
  SECURITY_SILENCE_BANGLA_REPLY,
  SUPPORT_TENANT_ID,
  SUPPORT_WIDGET_KEY,
  type MerchantAccountSupportSnapshot,
} from './supportKnowledge';
import type { ChatbotSource, SupportPublicStatus, SupportTicketRecord } from '../types/xona';

/**
 * Resolves the active chatbot source consistently across Admin, Landing, and Merchant Support.
 * Backwards compatible with legacy docs that only saved `chatEnabled` before Prompt 35.
 */
export function resolveChatbotSource(
  status?: Partial<SupportPublicStatus> | null,
  xadikEnabledFallback?: boolean,
): ChatbotSource {
  const raw = status?.chatbotSource;
  if (raw === 'off' || raw === 'builtin' || raw === 'xadik') {
    return raw;
  }
  if (status?.chatEnabled === true || xadikEnabledFallback === true) {
    return 'xadik';
  }
  return 'off';
}

export interface SupportChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type XadikChatReplyResult =
  | {
      ok: true;
      reply: string;
      suggestEscalation: boolean;
    }
  | {
      ok: false;
      notConnected: boolean;
      message: string;
    };

/**
 * Masks sensitive keys/tokens/URLs cleanly for locked Super Admin display.
 */
export function maskSecretValue(raw: string, visibleEnd = 4): string {
  const clean = (raw || '').trim();
  if (!clean) return '—';
  if (clean.length <= visibleEnd + 4) {
    return `${clean.slice(0, 2)}${'•'.repeat(Math.max(4, clean.length - 2))}`;
  }
  return `${clean.slice(0, 4)}${'•'.repeat(Math.min(18, clean.length - 4 - visibleEnd))}${clean.slice(-visibleEnd)}`;
}

/**
 * Strips any accidental internal URL/key mentions from assistant responses
 * before rendering to a merchant.
 */
function sanitizeAssistantReplyForMerchant(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s]*workers\.dev[^\s]*/gi, '[সিস্টেম]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[সুরক্ষিত]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[সুরক্ষিত]')
    .trim();
}

/**
 * Calls Xona Worker's server-side XADIK AI support chat proxy (`/v1/support/chat`).
 * SECURITY: Merchant browser NEVER reads XADIK API keys or XADIK worker URL directly.
 * If backend proxy is not connected yet (404/501/503), returns `notConnected: true`
 * so the UI shows a polite Bangla "সাপোর্ট শীঘ্রই চালু হচ্ছে" state — never an error dump.
 */
export async function sendXadikSupportChatMessage(params: {
  workerUrl: string;
  idToken: string;
  message: string;
  history: SupportChatTurn[];
  systemPrompt: string;
  merchant: MerchantAccountSupportSnapshot;
}): Promise<XadikChatReplyResult> {
  // Defense-in-depth: intercept security probing queries locally before network call
  if (detectSecurityProbingQuery(params.message)) {
    return {
      ok: true,
      reply: SECURITY_SILENCE_BANGLA_REPLY,
      suggestEscalation: false,
    };
  }

  const base = (params.workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return {
      ok: false,
      notConnected: true,
      message: 'সাপোর্ট শীঘ্রই চালু হচ্ছে',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 16_000);

  try {
    const res = await fetch(`${base}/v1/support/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(params.idToken ? { Authorization: `Bearer ${params.idToken}` } : {}),
      },
      body: JSON.stringify({
        message: params.message.trim().slice(0, 1500),
        history: params.history.slice(-10),
        systemPrompt: params.systemPrompt,
        merchantContext: {
          tenantId: params.merchant.tenantId,
          businessName: params.merchant.businessName,
          ownerName: params.merchant.ownerName,
          planLabel: params.merchant.planLabel,
          minutesBalance: params.merchant.minutesBalance,
          widgetStatus: params.merchant.widgetStatus,
        },
      }),
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 501 || res.status === 503) {
      return {
        ok: false,
        notConnected: true,
        message: 'সাপোর্ট শীঘ্রই চালু হচ্ছে',
      };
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
      body?.code === 'support_disabled'
    ) {
      return {
        ok: false,
        notConnected: true,
        message: 'সাপোর্ট শীঘ্রই চালু হচ্ছে',
      };
    }

    if (!res.ok || body?.ok === false) {
      return {
        ok: false,
        notConnected: false,
        message:
          'এই মুহূর্তে চ্যাট উত্তর পেতে একটু সময় লাগছে। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন অথবা সরাসরি সাপোর্ট টিকেট পাঠান।',
      };
    }

    const rawReply =
      (typeof body?.reply === 'string' && body.reply) ||
      (typeof body?.message === 'string' && body.message) ||
      (typeof body?.answer === 'string' && body.answer) ||
      (typeof body?.text === 'string' && body.text) ||
      '';

    const cleanReply = sanitizeAssistantReplyForMerchant(rawReply);
    if (!cleanReply) {
      return {
        ok: false,
        notConnected: false,
        message: 'উত্তর পাওয়া যায়নি। চাইলে নিচে থেকে সরাসরি সাপোর্ট টিকেট খুলতে পারেন।',
      };
    }

    const suggestEscalation =
      body?.suggestEscalation === true ||
      body?.handoff === true ||
      /টিকেট|সাপোর্ট স্টাফ|মানব স্টাফ|অ্যাডমিন টিম/.test(cleanReply);

    return {
      ok: true,
      reply: cleanReply,
      suggestEscalation,
    };
  } catch {
    return {
      ok: false,
      notConnected: true,
      message: 'সাপোর্ট শীঘ্রই চালু হচ্ছে',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Creates a Super Admin Support Ticket from Merchant XADIK Chat escalation
 * OR from a missed Merchant Support Voice Call (callback ticket).
 */
export async function createMerchantSupportTicket(
  db: Firestore,
  params: {
    tenantId?: string | null;
    tenantName?: string | null;
    requesterName: string;
    requesterEmail: string;
    subject: string;
    message: string;
    transcript?: string | null;
    category?: SupportTicketRecord['category'];
    priority?: SupportTicketRecord['priority'];
    source: 'xadik-chat' | 'support-call-missed';
    createdByUid: string;
  },
): Promise<{ id: string; ticketCode: string }> {
  const ref = doc(collection(db, 'supportTickets'));
  const ticketCode = `TK-${Math.floor(100000 + Math.random() * 900000)}`;
  const cleanTranscript = (params.transcript || '').trim().slice(0, 15_000);
  const cleanMessage = params.message.trim().slice(0, 2400);

  await setDoc(ref, {
    ticketCode,
    tenantId: params.tenantId?.trim() || null,
    tenantName: params.tenantName?.trim().slice(0, 120) || null,
    requesterName: (params.requesterName.trim() || 'মার্চেন্ট').slice(0, 100),
    requesterEmail: (params.requesterEmail.trim() || 'merchant@xonacall.web.app').slice(0, 254),
    subject: (params.subject.trim() || 'মার্চেন্ট সাপোর্ট অনুরোধ').slice(0, 200),
    message: cleanMessage.length >= 2 ? cleanMessage : 'মার্চেন্ট সাপোর্ট সহায়তা অনুরোধ করেছেন।',
    category: params.category ?? 'technical',
    priority: params.priority ?? 'high',
    status: 'open',
    source: params.source,
    transcript: cleanTranscript || null,
    adminNotes: null,
    assignedToEmail: null,
    createdByUid: params.createdByUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    resolvedAt: null,
  });

  return { id: ref.id, ticketCode };
}

/**
 * Enriches a ringing support handoff call document (`tenants/{supportTenantId}/incomingCalls/{callId}`)
 * with the logged-in merchant's FULL account details and live transcript so far so Super Admin
 * immediately sees full context on the ringing card.
 */
export async function enrichSupportIncomingCall(
  db: Firestore,
  supportTenantId: string,
  callId: string,
  merchant: MerchantAccountSupportSnapshot,
  transcriptSoFar: string,
): Promise<void> {
  if (!supportTenantId || !callId || !merchant.tenantId) return;
  try {
    await updateDoc(doc(db, 'tenants', supportTenantId, 'incomingCalls', callId), {
      isSupportCall: true,
      customerName: `${merchant.businessName} (${merchant.ownerName})`.slice(0, 120),
      customerPhone: merchant.phone ? merchant.phone.slice(0, 40) : null,
      merchantTenantId: merchant.tenantId,
      merchantBusinessName: merchant.businessName.slice(0, 120),
      merchantOwnerName: merchant.ownerName.slice(0, 100),
      merchantPhone: merchant.phone ? merchant.phone.slice(0, 40) : null,
      merchantEmail: merchant.email ? merchant.email.slice(0, 254) : null,
      merchantPlan: merchant.planLabel.slice(0, 80),
      merchantMinutesBalance: Math.max(0, Math.round(merchant.minutesBalance)),
      merchantWidgetStatus: merchant.widgetStatus.slice(0, 120),
      merchantRecentCallsSummary: merchant.recentCallsSummary.slice(0, 400),
      transcriptSoFar: transcriptSoFar.trim().slice(0, 12_000) || null,
    });
  } catch (err) {
    console.warn('Could not enrich support incoming call metadata:', err);
  }
}

/**
 * Records merchant support voice call usage separately for Super Admin cost tracking.
 * NEVER deducts the merchant's own minutesBalance.
 */
export async function recordSupportCallUsage(
  db: Firestore,
  params: {
    sessionId: string;
    merchantTenantId: string;
    merchantBusinessName: string;
    ownerUid: string;
    ownerEmail?: string | null;
    durationSeconds: number;
    endedByCap: boolean;
    escalatedToStaff: boolean;
  },
): Promise<void> {
  const safeDuration = Math.max(0, Math.round(params.durationSeconds));
  const minutesUsed = safeDuration > 0 ? Math.max(1, Math.min(6, Math.ceil(safeDuration / 60))) : 0;
  const dateKey = getDhakaDateKey();
  const cleanSessionId = params.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);

  try {
    await setDoc(doc(db, 'supportCallSessions', cleanSessionId), {
      sessionId: cleanSessionId,
      merchantTenantId: params.merchantTenantId.slice(0, 128),
      merchantBusinessName: (params.merchantBusinessName || 'মার্চেন্ট').slice(0, 120),
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail ? params.ownerEmail.slice(0, 254) : null,
      durationSeconds: safeDuration,
      minutesUsed,
      endedByCap: params.endedByCap,
      escalatedToStaff: params.escalatedToStaff,
      dateKey,
      createdAt: serverTimestamp(),
      endedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Support call session log warning:', err);
  }

  if (minutesUsed <= 0) return;

  try {
    const usageRef = doc(db, 'settings', 'supportUsage');
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      if (!snap.exists()) {
        tx.set(usageRef, {
          totalCalls: 1,
          totalMinutesUsed: minutesUsed,
          todayCalls: 1,
          todayMinutesUsed: minutesUsed,
          todayDateKey: dateKey,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const prevTotalCalls = Math.max(0, Number(data.totalCalls) || 0);
      const prevTotalMin = Math.max(0, Number(data.totalMinutesUsed) || 0);
      const sameDay = data.todayDateKey === dateKey;
      const prevTodayCalls = sameDay ? Math.max(0, Number(data.todayCalls) || 0) : 0;
      const prevTodayMin = sameDay ? Math.max(0, Number(data.todayMinutesUsed) || 0) : 0;

      tx.update(usageRef, {
        totalCalls: prevTotalCalls + 1,
        totalMinutesUsed: prevTotalMin + minutesUsed,
        todayCalls: prevTodayCalls + 1,
        todayMinutesUsed: prevTodayMin + minutesUsed,
        todayDateKey: dateKey,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    console.warn('Support usage counter increment warning:', err);
  }
}

/**
 * 1-Click Super Admin provisioning of the dedicated Xona Merchant Support Voice Tenant
 * (`xona_support_assistant`) + public widget + seeded Bangla Xona merchant knowledge
 * + merchant-safe `settings/supportStatus` + separate `settings/supportUsage` tracker.
 */
export async function provisionSupportAssistantTenant(
  db: Firestore,
  params: {
    actorUid: string;
    actorEmail: string;
    siteName?: string;
    trialMinutes?: number;
    callCapMinutes?: number;
    chatEnabled?: boolean;
    allowedOrigins?: string[];
  },
): Promise<{
  supportTenantId: string;
  supportWidgetKey: string;
  knowledgeCount: number;
}> {
  const siteName = params.siteName || 'Xona';
  const capMinutes = Math.max(
    1,
    Math.min(15, Math.round(params.callCapMinutes ?? DEFAULT_SUPPORT_CALL_CAP_MINUTES)),
  );
  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const envOrigins = IS_PRODUCTION
    ? ['https://xonacall.web.app', 'https://xonacall.firebaseapp.com']
    : ['https://xona-call-test.web.app', 'https://xona-call-test.firebaseapp.com'];
  const safeOrigins = Array.from(
    new Set(
      [
        ...envOrigins,
        currentOrigin,
        ...(params.allowedOrigins ?? []),
      ]
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter((o) => /^https?:\/\/.+/.test(o)),
    ),
  ).slice(0, 12);

  const batch = writeBatch(db);
  const tenantRef = doc(db, 'tenants', SUPPORT_TENANT_ID);
  const existingTenantSnap = await getDoc(tenantRef);

  // 1. Dedicated internal support tenant (generous internal minute pool; merchant balance NEVER touched)
  if (!existingTenantSnap.exists()) {
    batch.set(tenantRef, {
      tenantId: SUPPORT_TENANT_ID,
      businessName: `${siteName} সাপোর্ট (XADIK AI)`,
      ownerName: `${siteName} সাপোর্ট টিম`,
      ownerEmail: params.actorEmail,
      ownerUid: params.actorUid,
      phone: '',
      plan: 'enterprise',
      minutesBalance: 10000,
      status: 'active',
      botName: 'XADIK সাপোর্ট AI',
      voice: 'Aoede',
      welcomeText: `আসসালামু আলাইকুম — আমি XADIK AI সাপোর্ট, ${siteName} প্যানেল নিয়ে কীভাবে সাহায্য করতে পারি?`,
      widgetKey: SUPPORT_WIDGET_KEY,
      widgetEnabled: true,
      allowedOrigins: safeOrigins,
      widgetRateLimitPerMinute: 6,
      maxCallDurationMinutes: capMinutes,
      dailyMinuteCap: 1000,
      createdAt: serverTimestamp(),
    });
  } else {
    const existingBal = Number(existingTenantSnap.data()?.minutesBalance) || 0;
    batch.set(
      tenantRef,
      {
        businessName: `${siteName} সাপোর্ট (XADIK AI)`,
        status: 'active',
        botName: 'XADIK সাপোর্ট AI',
        voice: 'Aoede',
        widgetKey: SUPPORT_WIDGET_KEY,
        widgetEnabled: true,
        allowedOrigins: safeOrigins,
        maxCallDurationMinutes: capMinutes,
        minutesBalance: existingBal < 500 ? 10000 : existingBal,
      },
      { merge: true },
    );
  }

  // 2. Public widget lookup doc for Xona Brain Worker `/v1/session`
  batch.set(
    doc(db, 'publicWidgets', SUPPORT_WIDGET_KEY),
    {
      widgetKey: SUPPORT_WIDGET_KEY,
      tenantId: SUPPORT_TENANT_ID,
      businessName: `${siteName} সাপোর্ট`,
      botName: 'XADIK সাপোর্ট AI',
      welcomeText: `আসসালামু আলাইকুম — আমি XADIK AI সাপোর্ট। কথা বলতে নিচের বাটনে ট্যাপ করুন।`,
      enabled: true,
      allowedOrigins: safeOrigins,
      widgetRateLimitPerMinute: 6,
      maxCallDurationMinutes: capMinutes,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // 3. Seed Bangla Xona Merchant Knowledge Base into dedicated support tenant
  const kbItems = buildSupportKnowledgeItems(siteName, params.trialMinutes ?? 5);
  for (const item of kbItems) {
    const kbRef = doc(db, 'tenants', SUPPORT_TENANT_ID, 'knowledge', item.id);
    const kbSnap = await getDoc(kbRef);
    if (!kbSnap.exists()) {
      batch.set(kbRef, {
        type: item.type,
        category: item.category,
        title: item.title,
        body: item.body,
        active: true,
        sortOrder: item.sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(
        kbRef,
        {
          type: item.type,
          category: item.category,
          title: item.title,
          body: item.body,
          active: true,
          sortOrder: item.sortOrder,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  // 4. Merchant-safe public status doc (ZERO secrets, ZERO XADIK URLs)
  batch.set(
    doc(db, 'settings', 'supportStatus'),
    {
      chatEnabled: Boolean(params.chatEnabled),
      voiceEnabled: true,
      supportTenantId: SUPPORT_TENANT_ID,
      supportWidgetKey: SUPPORT_WIDGET_KEY,
      callCapMinutes: capMinutes,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // 5. Ensure separate support usage counter exists
  const usageRef = doc(db, 'settings', 'supportUsage');
  const existingUsageSnap = await getDoc(usageRef);
  if (!existingUsageSnap.exists()) {
    batch.set(usageRef, {
      totalCalls: 0,
      totalMinutesUsed: 0,
      todayCalls: 0,
      todayMinutesUsed: 0,
      todayDateKey: getDhakaDateKey(),
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();

  await logAdminAudit(db, {
    action: 'provision_support_assistant',
    category: 'settings',
    targetType: 'tenant',
    targetId: SUPPORT_TENANT_ID,
    targetLabel: `${siteName} সাপোর্ট (XADIK AI)`,
    details: `মার্চেন্ট সাপোর্ট ভয়েস অ্যাসিস্ট্যান্ট সক্রিয় (${SUPPORT_WIDGET_KEY} · কল সীমা ${formatBnNumber(capMinutes)} মিনিট · ${formatBnNumber(kbItems.length)}টি জ্ঞানভাণ্ডার আইটেম)`,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
  });

  return {
    supportTenantId: SUPPORT_TENANT_ID,
    supportWidgetKey: SUPPORT_WIDGET_KEY,
    knowledgeCount: kbItems.length,
  };
}
