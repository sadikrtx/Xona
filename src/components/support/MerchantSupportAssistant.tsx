import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle2,
  Headphones,
  LifeBuoy,
  Loader2,
  MessageCircle,
  Phone,
  Send,
  Sparkles,
  Ticket,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { formatBnNumber } from '../../lib/billingUtils';
import { db } from '../../lib/firebase';
import {
  createMerchantSupportTicket,
  recordSupportCallUsage,
  resolveChatbotSource,
  sendXadikSupportChatMessage,
  type SupportChatTurn,
} from '../../lib/supportAssistantUtils';
import {
  buildBuiltinMerchantSupportReply,
  buildMerchantAccountSnapshot,
  buildSupportSystemPrompt,
  buildSupportVoiceGreetingInstruction,
  DEFAULT_SUPPORT_CALL_CAP_MINUTES,
  SUPPORT_TENANT_ID,
  SUPPORT_WIDGET_KEY,
} from '../../lib/supportKnowledge';
import type { ChatbotSource, SupportPublicStatus, TenantRecord } from '../../types/xona';
import { CallStage } from '../call/CallStage';

interface MerchantSupportAssistantProps {
  tenant: TenantRecord;
  userUid: string;
  userEmail: string;
  userDisplayName?: string;
  onGetIdToken: () => Promise<string>;
}

interface ChatBubble {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  suggestEscalation?: boolean;
  ticketCode?: string;
}

const QUICK_TOPICS: Array<{ label: string; prompt: string }> = [
  { label: 'উইজেট কীভাবে বসাবো?', prompt: 'আমার ওয়েবসাইটে Xona কল উইজেট কীভাবে ধাপে ধাপে বসাবো?' },
  { label: 'স্টাফ রিং হচ্ছে না', prompt: 'কাস্টমার কল করলে স্টাফের কাছে রিং যাচ্ছে না — কী কী যাচাই করবো?' },
  { label: 'মিনিট প্যাকেজ ও দাম', prompt: 'বর্তমানে কোন কোন মিনিট প্যাকেজ ও দাম চালু আছে?' },
  { label: 'আমার ব্যালান্স ও স্ট্যাটাস', prompt: 'আমার বর্তমান প্ল্যান, মিনিট ব্যালান্স এবং উইজেট স্ট্যাটাস কী আছে?' },
];

export function MerchantSupportAssistant({
  tenant,
  userUid,
  userEmail,
  userDisplayName,
  onGetIdToken,
}: MerchantSupportAssistantProps) {
  const { siteName, workerUrl, activePlans, trialMinutes } = useSiteSettings();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'chat' | 'call'>('chat');

  // Merchant-safe public status doc ONLY (never reads any secret/URL doc)
  const [supportStatus, setSupportStatus] = useState<SupportPublicStatus>({
    chatEnabled: false,
    chatbotSource: 'off',
    voiceEnabled: false,
    supportTenantId: SUPPORT_TENANT_ID,
    supportWidgetKey: SUPPORT_WIDGET_KEY,
    callCapMinutes: DEFAULT_SUPPORT_CALL_CAP_MINUTES,
  });
  const [statusLoaded, setStatusLoaded] = useState(false);
  const [recentCallsSummary, setRecentCallsSummary] = useState('সাম্প্রতিক কল লোড হচ্ছে…');

  // Chat state
  const [messages, setMessages] = useState<ChatBubble[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  // Ticket escalation state
  const [ticketFormOpen, setTicketFormOpen] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketNote, setTicketNote] = useState('');
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [createdTicketCode, setCreatedTicketCode] = useState<string | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);

  // Voice call session tracking refs
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const voiceEscalatedRef = useRef(false);

  // Subscribe to merchant-safe support availability status
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'supportStatus'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<SupportPublicStatus>;
          const source = resolveChatbotSource(data);
          setSupportStatus({
            chatEnabled: source !== 'off',
            chatbotSource: source,
            voiceEnabled: Boolean(data.voiceEnabled),
            supportTenantId:
              typeof data.supportTenantId === 'string' && data.supportTenantId.trim()
                ? data.supportTenantId.trim()
                : SUPPORT_TENANT_ID,
            supportWidgetKey:
              typeof data.supportWidgetKey === 'string' && data.supportWidgetKey.trim()
                ? data.supportWidgetKey.trim()
                : SUPPORT_WIDGET_KEY,
            callCapMinutes:
              typeof data.callCapMinutes === 'number' && data.callCapMinutes > 0
                ? Math.min(15, Math.round(data.callCapMinutes))
                : DEFAULT_SUPPORT_CALL_CAP_MINUTES,
          });
        }
        setStatusLoaded(true);
      },
      () => {
        setStatusLoaded(true);
      },
    );
    return () => unsub();
  }, []);

  // Load ONLY the logged-in merchant's own last 5 calls for account-grounded answers
  useEffect(() => {
    if (!tenant?.tenantId) return;
    const q = query(
      collection(db, 'tenants', tenant.tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(5),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          setRecentCallsSummary('এখনো কোনো কাস্টমার কল রেকর্ড হয়নি');
          return;
        }
        const total = snap.size;
        const completed = snap.docs.filter((d) => {
          const st = String(d.data()?.status || '');
          return st === 'completed' || st === 'ended' || st === 'answered';
        }).length;
        const latestSummary = String(snap.docs[0]?.data()?.summary || '').trim().slice(0, 90);
        setRecentCallsSummary(
          `সর্বশেষ ${formatBnNumber(total)}টি কল (${formatBnNumber(completed)}টি সম্পন্ন)${
            latestSummary ? ` · শেষ কল: ${latestSummary}` : ''
          }`,
        );
      },
      () => {
        setRecentCallsSummary('সাম্প্রতিক কলের তথ্য এখন পাওয়া যায়নি');
      },
    );
    return () => unsub();
  }, [tenant?.tenantId]);

  // Seed initial friendly Bangla welcome bubble once panel opens
  useEffect(() => {
    if (!open || messages.length > 0) return;
    const ownerLabel = tenant.ownerName || userDisplayName || tenant.businessName || 'মার্চেন্ট';
    setMessages([
      {
        id: 'welcome_init',
        role: 'assistant',
        text: `আসসালামু আলাইকুম ${ownerLabel}! আমি ${siteName} সাপোর্ট সহকারী। প্যানেল, উইজেট সেটআপ, স্টাফ হ্যান্ডঅফ বা মিনিট প্যাকেজ নিয়ে যেকোনো প্রশ্ন করুন — আমি ধাপে ধাপে সাহায্য করবো।`,
      },
    ]);
  }, [open, messages.length, siteName, tenant.businessName, tenant.ownerName, userDisplayName]);

  // Keep chat scrolled to bottom on new messages
  useEffect(() => {
    if (!open || mode !== 'chat') return;
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, open, mode, sending, ticketFormOpen]);

  const merchantSnapshot = useMemo(
    () => buildMerchantAccountSnapshot(tenant, recentCallsSummary),
    [tenant, recentCallsSummary],
  );

  const systemPrompt = useMemo(
    () =>
      buildSupportSystemPrompt({
        siteName,
        trialMinutes,
        plans: activePlans,
        merchant: merchantSnapshot,
      }),
    [siteName, trialMinutes, activePlans, merchantSnapshot],
  );

  const voiceGreetingInstruction = useMemo(
    () =>
      buildSupportVoiceGreetingInstruction({
        siteName,
        trialMinutes,
        plans: activePlans,
        merchant: merchantSnapshot,
      }),
    [siteName, trialMinutes, activePlans, merchantSnapshot],
  );

  const chatbotSource: ChatbotSource = resolveChatbotSource(supportStatus);
  const callCapMinutes = supportStatus.callCapMinutes || DEFAULT_SUPPORT_CALL_CAP_MINUTES;
  const callCapSeconds = callCapMinutes * 60;
  const isChatLive = chatbotSource !== 'off';
  const isVoiceLive = Boolean(
    supportStatus.voiceEnabled && supportStatus.supportWidgetKey && workerUrl.trim(),
  );

  const buildChatTranscriptText = () =>
    messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => `${m.role === 'user' ? 'মার্চেন্ট' : 'সাপোর্ট'}: ${m.text}`)
      .join('\n');

  const handleSendMessage = async (overrideText?: string) => {
    const clean = (overrideText ?? input).trim();
    if (!clean || sending || chatbotSource === 'off') return;

    const userBubble: ChatBubble = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: clean,
    };

    const historyTurns: SupportChatTurn[] = messages
      .filter((m): m is ChatBubble & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant',
      )
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userBubble]);
    if (!overrideText) setInput('');
    setSending(true);

    try {
      // Source 1: Xona Built-in Internal Bot ONLY (zero XADIK / Worker network call)
      if (chatbotSource === 'builtin') {
        const local = buildBuiltinMerchantSupportReply({
          message: clean,
          siteName,
          trialMinutes,
          plans: activePlans,
          merchant: merchantSnapshot,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `b_${Date.now()}`,
            role: 'assistant',
            text: local.reply,
            suggestEscalation: local.suggestEscalation,
          },
        ]);
        return;
      }

      // Source 2: XADIK AI Server-Side Proxy ONLY — NO silent fallback to built-in!
      const idToken = await onGetIdToken().catch(() => '');
      const res = await sendXadikSupportChatMessage({
        workerUrl,
        idToken,
        message: clean,
        history: historyTurns,
        systemPrompt,
        merchant: merchantSnapshot,
      });

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err_${Date.now()}`,
            role: 'assistant',
            text: res.notConnected
              ? 'XADIK AI চ্যাট সাপোর্ট এই মুহূর্তে সংযুক্ত নয় বা সাড়া দিচ্ছে না। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন অথবা নিচে থেকে সরাসরি সাপোর্ট টিকেট পাঠান।'
              : res.message,
            suggestEscalation: true,
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          suggestEscalation: res.suggestEscalation,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleCreateTicket = async () => {
    if (creatingTicket) return;
    const lastUserQuestion =
      [...messages].reverse().find((m) => m.role === 'user')?.text || '';
    const cleanSubject =
      ticketSubject.trim() ||
      (lastUserQuestion ? lastUserQuestion.slice(0, 90) : `${tenant.businessName} সাপোর্ট সহায়তা`);
    const cleanNote =
      ticketNote.trim() ||
      lastUserQuestion ||
      'মার্চেন্ট সাপোর্ট প্যানেল থেকে মানব স্টাফের সহায়তা চেয়েছেন।';

    setCreatingTicket(true);
    setTicketError(null);
    try {
      const transcriptText = buildChatTranscriptText();
      const { ticketCode } = await createMerchantSupportTicket(db, {
        tenantId: tenant.tenantId,
        tenantName: tenant.businessName,
        requesterName: tenant.ownerName || userDisplayName || tenant.businessName,
        requesterEmail: userEmail || tenant.ownerEmail || '',
        subject: cleanSubject,
        message: cleanNote,
        transcript: transcriptText || null,
        category: 'technical',
        priority: 'high',
        source: 'xadik-chat',
        createdByUid: userUid,
      });

      setCreatedTicketCode(ticketCode);
      setTicketFormOpen(false);
      setTicketSubject('');
      setTicketNote('');
      setMessages((prev) => [
        ...prev,
        {
          id: `tk_${Date.now()}`,
          role: 'system',
          text: `আপনার সাপোর্ট টিকেট (${ticketCode}) সফলভাবে জমা হয়েছে। আমাদের সাপোর্ট টিম সম্পূর্ণ চ্যাট ইতিহাসসহ বিষয়টি দেখে দ্রুত যোগাযোগ করবে।`,
          ticketCode,
        },
      ]);
    } catch {
      setTicketError('টিকেট জমা দিতে সমস্যা হয়েছে — একটু পর আবার চেষ্টা করুন।');
    } finally {
      setCreatingTicket(false);
    }
  };

  const supportCallConfig = useMemo(
    () => ({
      enabled: true,
      supportTenantId: supportStatus.supportTenantId || SUPPORT_TENANT_ID,
      greetingInstruction: voiceGreetingInstruction,
      merchantContext: merchantSnapshot,
    }),
    [merchantSnapshot, supportStatus.supportTenantId, voiceGreetingInstruction],
  );

  return (
    <>
      {/* FLOATING LAUNCHER BUTTON (compact icon-only circle clearing mobile bottom nav & desktop content) */}
      <div className="fixed bottom-[76px] right-3 sm:right-4 lg:bottom-6 lg:right-6 z-40">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? 'সাপোর্ট বন্ধ করুন' : 'সাপোর্ট খুলুন'}
          title={open ? 'সাপোর্ট বন্ধ করুন' : 'সাপোর্ট'}
          className="group relative inline-flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#06231E] via-[#0A3A31] to-[#0E6B5C] text-[#FAF6F0] border border-[#E9A426]/60 p-0 shadow-[0_14px_32px_-10px_rgba(6,35,30,0.72)] hover:border-[#E9A426] hover:scale-[1.04] active:scale-[0.97] transition-all cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute top-0 right-0 h-2.5 w-2.5 rounded-full bg-[#E9A426] ring-2 ring-[#FAF6F0] dark:ring-[#06231E]"
          />
          {open ? (
            <X className="h-5 w-5 text-[#E9A426]" strokeWidth={2.4} />
          ) : (
            <Headphones className="h-5 w-5 text-[#E9A426]" strokeWidth={2.2} />
          )}
        </button>
      </div>

      {/* DUAL-MODE SUPPORT PANEL (CHAT + FREE VOICE CALL) */}
      <AnimatePresence>
        {open && (
          <motion.aside
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-label={`${siteName} সাপোর্ট`}
            className="fixed bottom-[128px] inset-x-3 sm:inset-x-auto sm:right-6 lg:bottom-[72px] z-50 sm:w-[400px] max-w-[420px] max-h-[min(600px,calc(100vh-156px))] flex flex-col rounded-[24px] border border-[#0E6B5C]/30 dark:border-[#E9A426]/30 bg-[#FAF6F0] dark:bg-[#072620] text-[#06231E] dark:text-[#FAF6F0] shadow-[0_28px_72px_-16px_rgba(6,35,30,0.68)] overflow-hidden"
          >
            {/* HEADER */}
            <div className="shrink-0 bg-gradient-to-r from-[#06231E] via-[#0A2E27] to-[#0E6B5C] text-[#FAF6F0] px-4 py-3.5 border-b border-[#E9A426]/25">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E9A426]/20 border border-[#E9A426]/45 text-[#E9A426]">
                    <Sparkles className="h-4 w-4" strokeWidth={2.2} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate leading-tight">
                      {siteName} সাপোর্ট
                    </p>
                    <p className="text-[11px] text-[#B9CFC9] truncate">
                      মার্চেন্ট সহায়তা · চ্যাট ও ফ্রি কল
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="সাপোর্ট প্যানেল বন্ধ করুন"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#FAF6F0]/18 bg-[#FAF6F0]/8 text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* MODE TABS: চ্যাট | কল */}
              <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-xl bg-[#06231E]/65 p-1 border border-[#FAF6F0]/12">
                <button
                  type="button"
                  onClick={() => setMode('chat')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-all cursor-pointer ${
                    mode === 'chat'
                      ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                      : 'text-[#D3E3DE] hover:text-[#FAF6F0]'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={2.2} />
                  <span>চ্যাট</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('call')}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-all cursor-pointer ${
                    mode === 'call'
                      ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                      : 'text-[#D3E3DE] hover:text-[#FAF6F0]'
                  }`}
                >
                  <Phone className="h-3.5 w-3.5" strokeWidth={2.2} />
                  <span>কল (ফ্রি)</span>
                </button>
              </div>
            </div>

            {/* BODY: CHAT MODE */}
            {mode === 'chat' ? (
              <div className="flex-1 min-h-0 flex flex-col">
                {!statusLoaded ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 py-12 text-xs text-[#4C6B63] dark:text-[#B9CFC9]">
                    <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>সাপোর্ট সংযোগ যাচাই হচ্ছে…</span>
                  </div>
                ) : !isChatLive ? (
                  /* POLITE BANGLA NOT-CONNECTED STATE (ZERO ERROR DUMPS, ZERO KEYS/URLS) */
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    <div className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/10 dark:bg-[#0A2E27] p-4 text-center space-y-2">
                      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/15 dark:bg-[#E9A426]/20 text-[#0E6B5C] dark:text-[#E9A426]">
                        <LifeBuoy className="h-5 w-5" strokeWidth={2} />
                      </div>
                      <h3 className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        চ্যাট সাপোর্ট এখন বন্ধ আছে
                      </h3>
                      <p className="text-xs text-[#4C6B63] dark:text-[#B9CFC9] leading-relaxed">
                        {siteName} চ্যাট সাপোর্ট এই মুহূর্তে বন্ধ রাখা হয়েছে। যেকোনো সাহায্যের জন্য নিচে সরাসরি সাপোর্ট টিকেট পাঠান
                        {isVoiceLive ? ' অথবা ফ্রি ভয়েস কল করুন।' : '।'}
                      </p>
                      {isVoiceLive && (
                        <button
                          type="button"
                          onClick={() => setMode('call')}
                          className="mt-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-2 text-xs font-bold hover:brightness-110 cursor-pointer"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>ফ্রি ভয়েস সাপোর্ট কল করুন</span>
                        </button>
                      )}
                    </div>

                    {createdTicketCode && (
                      <div className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/12 px-3.5 py-2.5 text-xs text-[#0B5A34] dark:text-[#7CE8AB] flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>
                          সাপোর্ট টিকেট <strong>{createdTicketCode}</strong> জমা হয়েছে। আমাদের টিম দ্রুত আপনার সাথে যোগাযোগ করবে।
                        </span>
                      </div>
                    )}

                    {/* Direct Support Ticket Form */}
                    <div className="rounded-2xl border border-[#06231E]/12 dark:border-[#FAF6F0]/12 bg-white dark:bg-[#0A2E27]/85 p-3.5 space-y-2.5">
                      <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#06231E] dark:text-[#E9A426]">
                        <Ticket className="h-3.5 w-3.5" />
                        <span>সাপোর্ট টিকেট পাঠান</span>
                      </p>
                      <input
                        type="text"
                        value={ticketSubject}
                        onChange={(e) => setTicketSubject(e.target.value)}
                        placeholder="বিষয় (যেমন: উইজেট সেটআপ বা বিলিং)"
                        className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs text-[#06231E] dark:text-[#FAF6F0] placeholder:italic placeholder:text-[#6B867E] focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                      />
                      <textarea
                        rows={3}
                        value={ticketNote}
                        onChange={(e) => setTicketNote(e.target.value)}
                        placeholder="আপনার সমস্যা বা প্রশ্নটি সংক্ষেপে লিখুন…"
                        className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs text-[#06231E] dark:text-[#FAF6F0] placeholder:italic placeholder:text-[#6B867E] focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] resize-none"
                      />
                      {ticketError && (
                        <p className="text-[11px] font-medium text-[#E4572E]">{ticketError}</p>
                      )}
                      <button
                        type="button"
                        disabled={creatingTicket || (!ticketSubject.trim() && !ticketNote.trim())}
                        onClick={() => void handleCreateTicket()}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] py-2.5 text-xs font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
                      >
                        {creatingTicket ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>{creatingTicket ? 'পাঠানো হচ্ছে…' : 'টিকেট জমা দিন'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* LIVE XADIK AI CHAT */
                  <>
                    <div
                      ref={chatScrollRef}
                      className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 min-h-[260px]"
                    >
                      {/* Quick-start chips when only welcome message exists */}
                      {messages.length <= 1 && (
                        <div className="flex flex-wrap gap-1.5 pb-1">
                          {QUICK_TOPICS.map((item) => (
                            <button
                              key={item.label}
                              type="button"
                              disabled={sending}
                              onClick={() => void handleSendMessage(item.prompt)}
                              className="rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/30 bg-white dark:bg-[#0A2E27] px-2.5 py-1.5 text-[11px] font-semibold text-[#0A3A31] dark:text-[#EAE4D8] hover:border-[#E9A426] hover:bg-[#E9A426]/10 transition-colors cursor-pointer"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            msg.role === 'user' ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                              msg.role === 'user'
                                ? 'bg-[#0E6B5C] text-[#FAF6F0] rounded-br-sm'
                                : msg.role === 'system'
                                  ? 'bg-[#2FBF71]/14 border border-[#2FBF71]/40 text-[#0B5A34] dark:text-[#7CE8AB]'
                                  : 'bg-white dark:bg-[#0A2E27] border border-[#06231E]/10 dark:border-[#FAF6F0]/12 text-[#06231E] dark:text-[#FAF6F0] rounded-bl-sm'
                            }`}
                          >
                            {msg.text}
                          </div>

                          {msg.suggestEscalation && !createdTicketCode && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setTicketFormOpen(true)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#E9A426] text-[#06231E] px-2.5 py-1 text-[11px] font-bold hover:brightness-105 cursor-pointer"
                              >
                                <UserCheck className="h-3 w-3" />
                                <span>সাপোর্ট টিকেট খুলুন</span>
                              </button>
                              {isVoiceLive && (
                                <button
                                  type="button"
                                  onClick={() => setMode('call')}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/35 dark:border-[#E9A426]/40 px-2.5 py-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                                >
                                  <Phone className="h-3 w-3" />
                                  <span>ফ্রি কল করুন</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}

                      {sending && (
                        <div className="flex items-start">
                          <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-bl-sm bg-white dark:bg-[#0A2E27] border border-[#06231E]/10 dark:border-[#FAF6F0]/12 px-3.5 py-2 text-xs text-[#4C6B63] dark:text-[#B9CFC9]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E9A426]" />
                            <span>উত্তর তৈরি হচ্ছে…</span>
                          </div>
                        </div>
                      )}

                      {/* Inline Ticket Escalation Drawer */}
                      {ticketFormOpen && (
                        <div className="rounded-2xl border border-[#E9A426]/45 bg-white dark:bg-[#0A2E27] p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#06231E] dark:text-[#E9A426]">
                              <Ticket className="h-3.5 w-3.5" />
                              <span>সাপোর্ট টিকেট তৈরি (সম্পূর্ণ চ্যাটসহ)</span>
                            </p>
                            <button
                              type="button"
                              onClick={() => setTicketFormOpen(false)}
                              className="text-xs text-[#6B867E] hover:text-[#E4572E] cursor-pointer"
                            >
                              বাতিল
                            </button>
                          </div>
                          <input
                            type="text"
                            value={ticketSubject}
                            onChange={(e) => setTicketSubject(e.target.value)}
                            placeholder="যেমন: কল সংযোগ বা বিলিং"
                            className="w-full rounded-lg border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-2.5 py-1.5 text-xs placeholder:italic focus:outline-none focus:border-[#E9A426]"
                          />
                          <textarea
                            rows={2}
                            value={ticketNote}
                            onChange={(e) => setTicketNote(e.target.value)}
                            placeholder="অতিরিক্ত কোনো তথ্য লিখতে চাইলে…"
                            className="w-full rounded-lg border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-2.5 py-1.5 text-xs placeholder:italic focus:outline-none focus:border-[#E9A426] resize-none"
                          />
                          {ticketError && (
                            <p className="text-[11px] text-[#E4572E]">{ticketError}</p>
                          )}
                          <button
                            type="button"
                            disabled={creatingTicket}
                            onClick={() => void handleCreateTicket()}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E9A426] text-[#06231E] py-2 text-xs font-bold hover:brightness-105 cursor-pointer disabled:opacity-60"
                          >
                            {creatingTicket ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>{creatingTicket ? 'জমা হচ্ছে…' : 'মানব সাপোর্টে পাঠান'}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {/* CHAT INPUT BAR + HUMAN ESCALATION TRIGGER */}
                    <div className="shrink-0 border-t border-[#06231E]/10 dark:border-[#FAF6F0]/12 bg-white/90 dark:bg-[#06231E]/95 p-2.5 space-y-2">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSendMessage();
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={input}
                          onChange={(e) => setInput(e.target.value)}
                          placeholder="আপনার প্রশ্ন লিখুন…"
                          disabled={sending}
                          className="flex-1 min-w-0 rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#0A2E27] px-3 py-2 text-xs text-[#06231E] dark:text-[#FAF6F0] placeholder:italic placeholder:text-[#6B867E] focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                        />
                        <button
                          type="submit"
                          disabled={sending || !input.trim()}
                          aria-label="পাঠান"
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C] text-[#FAF6F0] hover:bg-[#0A574B] transition-colors cursor-pointer disabled:opacity-45"
                        >
                          {sending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Send className="h-4 w-4" />
                          )}
                        </button>
                      </form>
                      <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#5B7770] dark:text-[#9CB7B0]">
                        <span>{tenant.businessName} · নিরাপদ সাপোর্ট</span>
                        <button
                          type="button"
                          onClick={() => setTicketFormOpen((v) => !v)}
                          className="inline-flex items-center gap-1 font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                        >
                          <Ticket className="h-3 w-3" />
                          <span>মানব স্টাফ / টিকেট</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              /* BODY: FREE VOICE CALL MODE (DEDICATED SUPPORT TENANT, 5-MIN CAP) */
              <div className="flex-1 min-h-0 overflow-y-auto bg-[#06231E] text-[#FAF6F0] flex flex-col">
                <div className="shrink-0 px-3.5 py-2 bg-[#0A2E27] border-b border-[#E9A426]/20 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[#7CE8AB]">
                    সম্পূর্ণ ফ্রি · আপনার ব্যালান্স থেকে মিনিট কাটা হবে না
                  </span>
                  <span className="shrink-0 font-bold text-[#E9A426] tabular-nums">
                    সর্বোচ্চ {formatBnNumber(callCapMinutes)} মি.
                  </span>
                </div>

                {!isVoiceLive ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9A426]/15 border border-[#E9A426]/35 text-[#E9A426]">
                      <Phone className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold text-[#FAF6F0]">
                      ভয়েস সাপোর্ট শীঘ্রই চালু হচ্ছে
                    </h3>
                    <p className="text-xs text-[#B9CFC9] leading-relaxed max-w-xs">
                      এই মুহূর্তে ভয়েস সাপোর্ট প্রস্তুত হচ্ছে। অনুগ্রহ করে চ্যাট ট্যাব থেকে সরাসরি প্রশ্ন করুন বা সাপোর্ট টিকেট পাঠান।
                    </p>
                    <button
                      type="button"
                      onClick={() => setMode('chat')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#E9A426] text-[#06231E] px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>চ্যাটে ফিরে যান</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex-1 min-h-[340px] sm:min-h-[400px]">
                    <CallStage
                      widgetKey={supportStatus.supportWidgetKey || SUPPORT_WIDGET_KEY}
                      workerUrl={workerUrl}
                      businessName={`${siteName} সাপোর্ট`}
                      botName={`${siteName} সাপোর্ট`}
                      welcomeText={`আসসালামু আলাইকুম ${tenant.ownerName || ''} — ${siteName} সাপোর্টের সাথে কথা বলতে নিচের বাটনে ট্যাপ করুন।`}
                      mode="customer-widget"
                      inOfficeHours={true}
                      maxCapSeconds={callCapSeconds}
                      callerName={tenant.ownerName || userDisplayName || tenant.businessName}
                      callerPhone={tenant.phone || undefined}
                      supportCallConfig={supportCallConfig}
                      onCallConnected={() => {
                        voiceEscalatedRef.current = false;
                      }}
                      onHandoffTriggered={() => {
                        voiceEscalatedRef.current = true;
                      }}
                      onCallEnded={(summary) => {
                        const endedByCap = summary.durationSeconds >= Math.max(60, callCapSeconds - 3);
                        void recordSupportCallUsage(db, {
                          sessionId:
                            summary.callId || `sup_${tenant.tenantId}_${Date.now()}`,
                          merchantTenantId: tenant.tenantId,
                          merchantBusinessName: tenant.businessName,
                          ownerUid: userUid,
                          ownerEmail: userEmail || tenant.ownerEmail || null,
                          durationSeconds: summary.durationSeconds,
                          endedByCap,
                          escalatedToStaff: voiceEscalatedRef.current,
                        });
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
