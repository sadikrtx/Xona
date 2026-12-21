import type { Timestamp } from 'firebase/firestore';

export interface SiteSettings {
  siteName: string;
  workerUrl?: string;
  trialMinutes?: number;
  lastBackupAt?: Timestamp | null;
  lastBackupByEmail?: string | null;
  defaultSessionIdleMinutes?: number;
  defaultWidgetRateLimitPerMinute?: number;
  defaultMaxCallDurationMinutes?: number;
  defaultDailyMinuteCap?: number;
  updatedAt?: Timestamp;
}

export interface PlatformSecuritySettings {
  adminTotpEnabled?: boolean;
  adminSessionIdleMinutes?: number;
  updatedAt?: Timestamp | null;
}

export interface UserTotpRecord {
  enabled: boolean;
  secret: string;
  hashedBackupCodes: string[];
  updatedAt?: Timestamp | null;
}

export interface PublicPlanCatalogItem {
  planId: string;
  name: string;
  minutes: number;
  bonusMinutes: number;
  priceBdt: number;
  validityDays: number;
  type?: BillingPlanType;
  isPopular?: boolean;
  badgeText?: string | null;
  sortOrder: number;
}

export interface PlanSettings {
  starterPrice?: string | number;
  growthPrice?: string | number;
  businessPrice?: string | number;
  starter?: { price?: string | number };
  growth?: { price?: string | number };
  business?: { price?: string | number };
  publicCatalog?: PublicPlanCatalogItem[];
  updatedAt?: Timestamp;
}

export type TenantPlan = 'trial' | 'starter' | 'growth' | 'business';
export type TenantStatus = 'active' | 'paused' | 'suspended';
export type GeminiVoiceName =
  | 'Aoede'
  | 'Kore'
  | 'Leda'
  | 'Zephyr'
  | 'Charon'
  | 'Puck'
  | 'Fenrir'
  | 'Orus';
export type AiVoiceOption = GeminiVoiceName | 'female' | 'male';
export type WeekdayKey = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
export type WidgetColorOption = 'teal' | 'marigold' | 'dark';
export type WidgetPositionOption = 'bottom-right' | 'bottom-left';

export type KnowledgeItemType = 'faq' | 'block';

export type KnowledgeCategoryId =
  | 'business'
  | 'products'
  | 'delivery'
  | 'returns'
  | 'payment'
  | 'order_process'
  | 'other';

export type LiveDataTypeKey = 'products_price' | 'stock' | 'order_status';

export interface TenantSetupFlags {
  websiteConnected?: boolean;
  knowledgeAdded?: boolean;
  numberConfigured?: boolean;
}

export interface TenantAiSettings {
  botName?: string;
  greeting?: string;
  voice?: AiVoiceOption;
}

export interface TenantOfficeHours {
  openTime?: string;
  closeTime?: string;
  holidays?: WeekdayKey[];
}

export interface TenantAiRules {
  neverSay?: string;
  handoffWhen?: string;
}

export interface TenantLiveData {
  enabled?: boolean;
  endpointUrl?: string;
  apiKey?: string;
  dataTypes?: LiveDataTypeKey[];
  lastTestAt?: Timestamp | null;
  lastTestOk?: boolean | null;
  lastTestStatus?: number | null;
  lastTestLatencyMs?: number | null;
  lastTestSummary?: string | null;
  lastTestVia?: 'worker' | 'direct' | null;
  keyRotatedAt?: Timestamp | null;
}

export interface TenantWidgetSettings {
  color: WidgetColorOption;
  position: WidgetPositionOption;
  welcomeText: string;
}

export interface PublicWidgetRecord {
  widgetKey: string;
  tenantId: string;
  businessName: string;
  botName: string;
  color: WidgetColorOption;
  position: WidgetPositionOption;
  welcomeText: string;
  maxCallDurationMinutes?: number;
  widgetRateLimitPerMinute?: number;
  updatedAt?: Timestamp | null;
}

export interface TenantAlertSettings {
  enabled: boolean;
  missedCallSpikeEnabled: boolean;
  missedCallThreshold: number;
  lowBalanceEnabled: boolean;
  lowBalanceThreshold: number;
  allStaffOfflineEnabled: boolean;
  campaignFinishedEnabled: boolean;
  cooldownMinutes: number;
  whatsappNumber?: string;
  notifyEmail?: string;
}

export type AlertType =
  | 'missed_spike'
  | 'low_balance'
  | 'all_staff_offline'
  | 'campaign_finished';

export interface TenantAlertRecord {
  id: string;
  tenantId: string;
  type: AlertType;
  title: string;
  message: string;
  severity: 'warning' | 'critical' | 'info';
  actionTab?: TenantTabId;
  actionLabel?: string;
  acknowledged: boolean;
  createdAtMs: number;
  createdAt?: Timestamp | null;
}

export type SupervisorActionType = 'listen' | 'whisper' | 'takeover' | 'end';

export interface SupervisorLogRecord {
  id: string;
  tenantId: string;
  callId: string;
  customerName?: string | null;
  customerPhone?: string | null;
  action: SupervisorActionType;
  note?: string | null;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp | null;
}

export interface LaunchFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface LaunchContactInfo {
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  hours: string;
}

export interface LaunchPolicyContent {
  privacy: string;
  terms: string;
  refund: string;
}

export interface LaunchSettings {
  heroTitle: string;
  heroSubtitle: string;
  heroCtaLabel: string;
  demoEnabled: boolean;
  demoCapMinutes: number;
  demoTenantId: string;
  demoWidgetKey: string;
  demoBudgetMinutes: number;
  demoDailyCapMinutes: number;
  demoMaxCallsPerVisitorPerDay: number;
  demoAllowedOrigins: string[];
  trialMinutes: number;
  announcementActive: boolean;
  announcementText: string;
  maintenanceMode: boolean;
  maintenanceText: string;
  faqs: LaunchFaqItem[];
  contact: LaunchContactInfo;
  policies: LaunchPolicyContent;
  updatedAt?: Timestamp | null;
}

export interface DemoUsageSnapshot {
  totalCalls: number;
  totalMinutesUsed: number;
  todayCalls: number;
  todayMinutesUsed: number;
  todayDateKey: string;
  updatedAt?: Timestamp | null;
}

export type LaunchSectionKey =
  | 'demo_hero'
  | 'announcement_maintenance'
  | 'faqs'
  | 'contact'
  | 'policies';

export interface LaunchHistoryRecord {
  id: string;
  section: LaunchSectionKey;
  sectionLabel: string;
  summary: string;
  actorUid: string;
  actorEmail: string;
  createdAt?: Timestamp | null;
}

export type AdminAuditCategory =
  | 'tenant'
  | 'impersonation'
  | 'billing'
  | 'plans'
  | 'launch'
  | 'demo'
  | 'security'
  | 'incident'
  | 'ticket'
  | 'settings';

export interface AdminAuditLogRecord {
  id: string;
  action: string;
  category: AdminAuditCategory;
  targetType: string;
  targetId: string;
  targetLabel: string;
  details: string;
  actorUid: string;
  actorEmail: string;
  createdAt?: Timestamp | null;
}

export type SystemIncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';
export type SystemIncidentSeverity = 'minor' | 'major' | 'critical';

export interface SystemIncidentRecord {
  id: string;
  title: string;
  component: 'worker' | 'firestore' | 'billing' | 'widget' | 'telephony' | 'platform';
  severity: SystemIncidentSeverity;
  status: SystemIncidentStatus;
  details: string;
  resolutionNote?: string | null;
  actorEmail: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  resolvedAt?: Timestamp | null;
}

export type SupportTicketStatus = 'open' | 'in_progress' | 'resolved';
export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface SupportTicketRecord {
  id: string;
  ticketCode: string;
  tenantId?: string | null;
  tenantName?: string | null;
  requesterName: string;
  requesterEmail: string;
  subject: string;
  message: string;
  category: 'billing' | 'technical' | 'telephony' | 'account' | 'other';
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  source?: 'admin' | 'xadik-chat' | 'support-call-missed' | 'landing-chat';
  transcript?: string | null;
  adminNotes?: string | null;
  assignedToEmail?: string | null;
  createdByUid?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  resolvedAt?: Timestamp | null;
}

/** Super Admin selectable platform chatbot source (landing + merchant support) */
export type ChatbotSource = 'off' | 'builtin' | 'xadik';

/** Private Super Admin XADIK AI support connection settings (settings/xadikSupport — NEVER readable by merchants) */
export interface XadikSupportAdminSettings {
  enabled: boolean;
  chatbotSource?: ChatbotSource;
  xadikApiUrl: string;
  xadikWidgetKey: string;
  xadikApiKey: string;
  xadikWebhookSecret?: string;
  xadikAgentId?: string;
  supportTenantId: string;
  supportWidgetKey: string;
  supportCallCapMinutes: number;
  environment?: 'test' | 'production';
  updatedAt?: Timestamp | null;
  updatedByEmail?: string | null;
}

/** Merchant-safe support status (settings/supportStatus — zero API keys, zero XADIK URLs) */
export interface SupportPublicStatus {
  chatEnabled: boolean;
  chatbotSource?: ChatbotSource;
  voiceEnabled: boolean;
  supportTenantId: string;
  supportWidgetKey: string;
  callCapMinutes: number;
  updatedAt?: Timestamp | null;
}

/** Super Admin separate cost/usage tracker for merchant support voice calls (settings/supportUsage) */
export interface SupportUsageSnapshot {
  totalCalls: number;
  totalMinutesUsed: number;
  todayCalls: number;
  todayMinutesUsed: number;
  todayDateKey: string;
  updatedAt?: Timestamp | null;
}

export interface SupportCallSessionRecord {
  id: string;
  sessionId: string;
  merchantTenantId: string;
  merchantBusinessName: string;
  ownerUid: string;
  ownerEmail?: string | null;
  durationSeconds: number;
  minutesUsed: number;
  endedByCap: boolean;
  escalatedToStaff: boolean;
  dateKey: string;
  createdAt?: Timestamp | null;
  endedAt?: Timestamp | null;
}

export type DemoSessionStatus = 'started' | 'completed' | 'capped' | 'blocked' | 'failed';

export interface DemoSessionRecord {
  id: string;
  sessionId: string;
  visitorId: string;
  widgetKey: string;
  tenantId: string;
  origin: string;
  status: DemoSessionStatus;
  durationSeconds: number;
  minutesUsed: number;
  endedByCap: boolean;
  privacyAccepted: boolean;
  dateKey: string;
  convertedToSignup?: boolean;
  convertedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  endedAt?: Timestamp | null;
}

export type DemoOrderStatus = 'pending' | 'paid' | 'confirmed' | 'cancelled';

export interface DemoPackageOrderRecord {
  id: string;
  orderId: string;
  callSessionId: string;
  source: 'landing-demo-call' | 'landing-chat';
  planId: string;
  planSnapshot: BillingOrderPlanSnapshot;
  amountBdt: number;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  transcript?: string;
  summary?: string;
  status: DemoOrderStatus;
  paymentVerified: boolean;
  paymentRef?: string | null;
  customerTrxNote?: string | null;
  paymentMethod?: string | null;
  paymentWallet?: string | null;
  paymentSessionId?: string | null;
  paymentSessionExpiresAt?: string | null;
  creditedMinutes: number;
  linkedTenantId?: string | null;
  adminNote?: string | null;
  reviewedByUid?: string | null;
  reviewedByEmail?: string | null;
  reviewedAt?: Timestamp | null;
  paidAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface TenantCrmSettings {
  useCallerNameInAiGreeting?: boolean;
  anonymiseCallsOnCustomerDelete?: boolean;
}

export interface TenantSecuritySettings {
  totpEnabled: boolean;
  sessionIdleMinutes: number;
}

export interface TenantAbuseSettings {
  widgetRateLimitPerMinute: number;
  maxCallDurationMinutes: number;
  dailyMinuteCap: number;
  blockedPhones: string[];
  blockedOrigins: string[];
}

export interface TenantBillingPreferences {
  autoRechargeEnabled: boolean;
  autoRechargeThresholdMinutes?: number;
  autoRechargePlanId?: string | null;
  updatedAt?: Timestamp | null;
}

export interface TenantRecord {
  tenantId: string;
  businessName: string;
  businessType?: string;
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  phone?: string;
  address?: string;
  websiteUrl?: string;
  plan: TenantPlan;
  minutesBalance: number;
  trialGranted?: boolean;
  trialGrantedAt?: Timestamp | null;
  trialMinutesCredited?: number;
  status: TenantStatus;
  statusReason?: string | null;
  todayCalls: number;
  totalCalls: number;
  setup?: TenantSetupFlags;
  aiSettings?: TenantAiSettings;
  officeHours?: TenantOfficeHours;
  aiRules?: TenantAiRules;
  liveData?: TenantLiveData;
  widgetKey?: string;
  allowedOrigins?: string[];
  widgetSettings?: TenantWidgetSettings;
  alertSettings?: TenantAlertSettings;
  recordingConsentEnabled?: boolean;
  crmSettings?: TenantCrmSettings;
  securitySettings?: TenantSecuritySettings;
  abuseSettings?: TenantAbuseSettings;
  billingPreferences?: TenantBillingPreferences;
  language?: 'bn' | 'bn-en';
  timezone?: string;
  createdAt?: Timestamp | null;
}

export interface KnowledgeVersionRecord {
  id: string;
  tenantId: string;
  itemId: string;
  action: 'updated' | 'deleted' | 'restored';
  type: KnowledgeItemType;
  category: KnowledgeCategoryId;
  title: string;
  body: string;
  actorName: string;
  createdAt?: Timestamp | null;
}

export interface KnowledgeItemRecord {
  id: string;
  tenantId: string;
  type: KnowledgeItemType;
  category: KnowledgeCategoryId;
  title: string;
  body: string;
  active: boolean;
  sortOrder: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserLinkRecord {
  uid: string;
  name: string;
  email: string;
  tenantId: string;
  role: 'owner' | 'staff';
  createdAt?: Timestamp | null;
}

export interface CallRecord {
  callId: string;
  tenantId: string;
  callerName?: string;
  callerPhone?: string;
  direction: 'inbound' | 'outbound';
  status: 'completed' | 'missed' | 'transferred' | 'in_progress';
  durationSeconds: number;
  summary?: string;
  createdAt?: Timestamp | null;
}

export type StaffRole = 'owner' | 'staff';
export type StaffAvailability = 'available' | 'busy' | 'away';

export interface StaffMobileAppDevice {
  installed: boolean;
  deviceId: string;
  deviceModel: string;
  platform: 'android';
  appVersion?: string | null;
  fcmToken?: string | null;
  status: 'active' | 'revoked';
  pairedAt?: Timestamp | null;
  lastSeenAt?: Timestamp | null;
}

export interface StaffPermissions {
  canExportCrm?: boolean;
}

export interface StaffMemberRecord {
  uid: string;
  email: string;
  name: string;
  extension: number;
  role: StaffRole;
  active: boolean;
  ringGroup: boolean;
  availability: StaffAvailability;
  lastSeenAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  inviteToken?: string;
  mobileApp?: StaffMobileAppDevice | null;
  permissions?: StaffPermissions | null;
}

export type BdOperatorName =
  | 'Grameenphone'
  | 'Banglalink'
  | 'Robi'
  | 'Teletalk'
  | 'অন্যান্য';

export type CustomerSourceType = 'call' | 'csv' | 'manual' | 'campaign';

export interface CustomerRecord {
  id: string;
  customerId: string;
  tenantId: string;
  phone: string;
  normalizedPhone: string;
  name: string;
  operator: BdOperatorName;
  firstCallAt?: Timestamp | null;
  lastCallAt?: Timestamp | null;
  lastCallStatus?: string | null;
  lastCallSummary?: string | null;
  lastCallChannel?: string | null;
  totalCalls: number;
  confirmedOrders: number;
  cancelledOrders: number;
  noAnswerCalls: number;
  totalValueBdt: number;
  tags: string[];
  preferredTime?: string | null;
  address?: string | null;
  doNotCall: boolean;
  doNotCallAt?: Timestamp | null;
  source?: CustomerSourceType;
  syncedCallIds?: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CustomerNoteRecord {
  id: string;
  customerId: string;
  tenantId: string;
  text: string;
  authorUid: string;
  authorName: string;
  createdAt?: Timestamp | null;
}

export interface CrmExportLogRecord {
  id: string;
  tenantId: string;
  actorUid: string;
  actorName: string;
  actorRole: 'owner' | 'staff';
  exportedCount: number;
  filterSummary: string;
  createdAt?: Timestamp | null;
}

export interface CustomerRecognitionInfo {
  customerId: string;
  normalizedPhone: string;
  name: string;
  operator: BdOperatorName;
  totalCalls: number;
  confirmedOrders: number;
  cancelledOrders: number;
  totalValueBdt: number;
  lastCallSummary?: string | null;
  tags: string[];
  preferredTime?: string | null;
  doNotCall: boolean;
}

export type StaffInviteStatus = 'pending' | 'accepted' | 'revoked';

export interface StaffInviteRecord {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  extension: number;
  token: string;
  status: StaffInviteStatus;
  expiresAt: Timestamp;
  createdAt?: Timestamp | null;
  acceptedByUid?: string | null;
  acceptedAt?: Timestamp | null;
}

export interface PublicInviteRecord {
  token: string;
  tenantId: string;
  inviteId: string;
  businessName: string;
  inviteeName: string;
  inviteeEmail: string;
  extension: number;
  status: StaffInviteStatus;
  expiresAt: Timestamp;
  createdAt?: Timestamp | null;
}

export type IncomingCallStatus = 'ringing' | 'answered' | 'missed' | 'ended';

export interface IncomingCallRecord {
  id: string;
  tenantId: string;
  status: IncomingCallStatus;
  source: string;
  customerName: string;
  customerPhone?: string | null;
  summary: string;
  reason?: string | null;
  officeClosed?: boolean;
  orderId?: string | null;
  createdAt?: Timestamp | null;
  answeredBy?: string | null;
  answeredByName?: string | null;
  answeredAt?: Timestamp | null;
  endedAt?: Timestamp | null;
  durationSeconds?: number | null;
  declinedBy: string[];
  isTest: boolean;
  customerOffer?: string | null;
  customerIce?: string[];
  staffAnswer?: string | null;
  staffIce?: string[];
  supervisorWhisper?: string | null;
  supervisorWhisperAt?: Timestamp | null;
  supervisorWhisperBy?: string | null;
  // Merchant Support Handoff Context (populated only on supportTenant incomingCalls)
  isSupportCall?: boolean;
  merchantTenantId?: string | null;
  merchantBusinessName?: string | null;
  merchantOwnerName?: string | null;
  merchantPhone?: string | null;
  merchantEmail?: string | null;
  merchantPlan?: string | null;
  merchantMinutesBalance?: number | null;
  merchantWidgetStatus?: string | null;
  merchantRecentCallsSummary?: string | null;
  transcriptSoFar?: string | null;
  transcript?: string | null;
}

export interface SipSettingsRecord {
  sipNumber: string;
  sipServer: string;
  wssUrl: string;
  sipUsername: string;
  sipPassword?: string;
  hasPassword?: boolean;
  channelCount: number;
  callerIdName?: string;
  lastTestAt?: Timestamp | null;
  lastTestOk?: boolean | null;
  updatedAt?: Timestamp | null;
}

export interface OutboundLockRecord {
  phone: string;
  staffId: string;
  staffName: string;
  mode?: 'staff' | 'ai' | 'sim';
  startedAt?: Timestamp | null;
}

export type SimGatewayCallState =
  | 'idle'
  | 'dialing'
  | 'ringing'
  | 'in_call'
  | 'incoming_ringing';

export type SimDialCommandStatus =
  | 'pending'
  | 'dialing'
  | 'ringing'
  | 'answered'
  | 'completed'
  | 'no-answer'
  | 'busy'
  | 'failed'
  | 'rejected'
  | 'cancelled';

export interface SimDialCommand {
  commandId: string;
  phone: string;
  customerName?: string | null;
  orderId?: string | null;
  note?: string | null;
  requestedByUid: string;
  requestedByName: string;
  requestedByExtension: number;
  status: SimDialCommandStatus;
  reason?: string | null;
  durationSeconds?: number | null;
  createdAt?: Timestamp | string | null;
  updatedAt?: Timestamp | string | null;
}

export interface SimIncomingEvent {
  eventId: string;
  phone: string;
  status: 'ringing' | 'answered' | 'missed' | 'ended';
  startedAt?: Timestamp | string | null;
  endedAt?: Timestamp | string | null;
  durationSeconds?: number | null;
}

export interface SimMissedCallEvent {
  eventId: string;
  phone: string;
  occurredAt?: Timestamp | string | null;
  ticketId?: string | null;
}

export interface SimPairingCodeRecord {
  code: string;
  tenantId: string;
  businessName: string;
  status: 'pending' | 'claimed' | 'revoked';
  expiresAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  claimedAt?: Timestamp | null;
  claimedDeviceId?: string | null;
  claimedDeviceModel?: string | null;
}

export interface SimGatewayPointerRecord {
  tenantId: string;
  gatewayKey: string;
  deviceId: string;
  deviceModel: string;
  simNumber?: string | null;
  operatorName?: string | null;
  status: 'active' | 'unpaired';
  pairingCode?: string | null;
  pairedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SimGatewayLinkRecord {
  gatewayKey: string;
  tenantId: string;
  businessName: string;
  deviceId: string;
  deviceModel: string;
  simNumber?: string | null;
  operatorName?: string | null;
  batteryLevel?: number | null;
  signalLevel?: number | null;
  activeSimSlot?: number | null;
  status: 'active' | 'unpaired';
  paused: boolean;
  callState: SimGatewayCallState;
  todayOutgoing?: number;
  todayIncoming?: number;
  todayMissed?: number;
  dailyDialCount?: number;
  dailyDialLimit?: number;
  dailyDialDateKey?: string | null;
  activeCommand?: SimDialCommand | null;
  liveIncomingCall?: SimIncomingEvent | null;
  lastMissedCall?: SimMissedCallEvent | null;
  pairingCode?: string | null;
  pairedAt?: Timestamp | null;
  lastSeenAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CallbackTicketRecord {
  id: string;
  tenantId: string;
  customerName?: string | null;
  customerPhone: string;
  reason?: string | null;
  summary?: string | null;
  callId?: string | null;
  orderId?: string | null;
  status: 'pending' | 'done' | 'called' | 'completed' | 'cancelled';
  createdAt?: Timestamp | null;
  doneBy?: string | null;
  doneAt?: Timestamp | null;
  calledBy?: string | null;
  calledByName?: string | null;
  calledAt?: Timestamp | null;
  assignedToUid?: string | null;
  assignedToName?: string | null;
  assignedAt?: Timestamp | null;
  retryCount?: number;
  lastRetryAt?: Timestamp | null;
  sourceCollection?: 'callbackTickets' | 'callbacks';
}

export interface TenantCallRecord {
  id: string;
  tenantId: string;
  source?: string;
  direction?: string;
  status?: string;
  startedAt?: string | Timestamp | null;
  endedAt?: string | Timestamp | null;
  durationSeconds: number;
  minutesUsed?: number;
  transcript?: string;
  summary?: string;
  unanswered?: string[];
  customerName?: string | null;
  customerPhone?: string | null;
  recordingUrl?: string | null;
  answeredByName?: string | null;
  handoffStaffName?: string | null;
  callbackTicketId?: string | null;
  callbackCreated?: boolean;
  staffName?: string | null;
  staffExtension?: number | null;
  staffUid?: string | null;
  callPurpose?: string | null;
  isTest?: boolean;
  incomingCallId?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  orderId?: string | null;
  outcome?: string | null;
}

export type CampaignType = 'order_confirmation' | 'follow_up' | 'reactivation';
export type CampaignStatus = 'draft' | 'running' | 'paused' | 'completed';
export type CampaignQueueStatus =
  | 'pending'
  | 'calling'
  | 'confirmed'
  | 'cancelled'
  | 'no-answer'
  | 'busy'
  | 'failed'
  | 'callback'
  | 'done';

export interface CampaignRecord {
  id: string;
  tenantId: string;
  name: string;
  type: CampaignType;
  instruction: string;
  windowStart: string;
  windowEnd: string;
  maxAttempts: number;
  retryGapHours: number;
  dailyLimit: number;
  status: CampaignStatus;
  consentChecked: boolean;
  consentByUid?: string | null;
  consentByName?: string | null;
  consentAt?: Timestamp | null;
  callsAttemptedToday?: number;
  lastRunDateKey?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CampaignQueueItemRecord {
  id: string;
  campaignId: string;
  tenantId: string;
  name: string;
  phone: string;
  orderId: string;
  amount: number;
  status: CampaignQueueStatus;
  attempts: number;
  lastAttemptAt?: Timestamp | null;
  nextRetryAt?: Timestamp | null;
  outcomeNote?: string | null;
  callId?: string | null;
  webhookStatus?: 'success' | 'failed' | null;
  webhookCode?: number | null;
  webhookError?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface CampaignWebhookSettings {
  callbackUrl: string;
  secretValue: string;
  lastStatus?: 'success' | 'failed' | null;
  lastCode?: number | null;
  lastError?: string | null;
  lastTestedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type BillingPlanType = 'package' | 'topup';

export interface BillingPlanRecord {
  id: string;
  planId: string;
  name: string;
  minutes: number;
  priceBdt: number;
  bonusMinutes: number;
  validityDays: number;
  type?: BillingPlanType;
  isPopular?: boolean;
  isActive: boolean;
  sortOrder: number;
  badgeText?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PaymentSettings {
  payVerifyEnabled: boolean;
  payBaseUrl: string;
  payWebUrl: string;
  supportWhatsApp?: string;
  environment?: 'test' | 'production';
  updatedAt?: Timestamp | null;
}

/**
 * Private Super Admin PayVerify config & credentials (settings/privatePayverify).
 * Readable and writable ONLY by verified Super Admins and server-side Worker via service account.
 * NEVER readable by merchants, anonymous callers, or public site.
 */
export interface PrivatePayVerifySettings {
  enabled: boolean;
  apiBaseUrl: string;
  webUrl: string;
  storeId: string;
  storeKey: string;
  webhookSecret: string;
  updatedAt?: Timestamp | null;
}

export type BillingOrderStatus =
  | 'pending'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'manual-approved'
  | 'rejected'
  | 'refunded';

export interface BillingOrderPlanSnapshot {
  name: string;
  minutes: number;
  bonusMinutes: number;
  priceBdt: number;
  validityDays: number;
  totalMinutes: number;
}

export interface BillingOrderRecord {
  id: string;
  orderId: string;
  tenantId: string;
  tenantName?: string;
  createdByUid: string;
  createdByEmail?: string;
  planId: string;
  planSnapshot: BillingOrderPlanSnapshot;
  amountBdt: number;
  status: BillingOrderStatus;
  createdAt?: Timestamp | null;
  paidAt?: Timestamp | null;
  expiresAt?: Timestamp | null;
  creditedMinutes: number;
  paymentRef?: string | null;
  tenantTrxNote?: string | null;
  paymentMethod?: string | null;
  paymentWallet?: string | null;
  paymentSessionId?: string | null;
  paymentSessionExpiresAt?: string | null;
  manualNote?: string | null;
  reviewedByUid?: string | null;
  reviewedByEmail?: string | null;
  reviewedAt?: Timestamp | null;
  refundedAt?: Timestamp | null;
  refundedMinutes?: number;
  isManual?: boolean;
}

export type BillingAuditAction =
  | 'manual_approve'
  | 'manual_reject'
  | 'manual_grant'
  | 'manual_deduct'
  | 'manual_refund';

export interface BillingAuditRecord {
  id: string;
  auditId: string;
  tenantId: string;
  tenantName: string;
  actionType: BillingAuditAction;
  orderId?: string | null;
  deltaMinutes: number;
  balanceBefore: number;
  balanceAfter: number;
  reason: string;
  actorUid: string;
  actorEmail: string;
  createdAt?: Timestamp | null;
}

export type IntegrationProviderId =
  | 'website'
  | 'wordpress'
  | 'shopify'
  | 'wix'
  | 'custom_api'
  | 'webhook'
  | 'zapier'
  | 'crm';

export type IntegrationEventKey =
  | 'call.ended'
  | 'call.missed'
  | 'callback.created'
  | 'order.confirmed'
  | 'campaign.completed';

export interface TenantIntegrationRecord {
  id: IntegrationProviderId;
  providerId: IntegrationProviderId;
  enabled: boolean;
  endpointUrl?: string | null;
  storeDomain?: string | null;
  events: IntegrationEventKey[];
  hasSecret: boolean;
  secretPrefix?: string | null;
  secretLast4?: string | null;
  secretHash?: string | null;
  lastTestedAt?: Timestamp | null;
  lastTestOk?: boolean | null;
  lastTestStatus?: number | null;
  lastTestLatencyMs?: number | null;
  lastTestMessage?: string | null;
  updatedAt?: Timestamp | null;
}

export interface TenantApiKeyRecord {
  id: string;
  keyId: string;
  label: string;
  provider: IntegrationProviderId | 'general';
  keyPrefix: string;
  last4: string;
  keyHash: string;
  scopes: string[];
  active: boolean;
  createdByUid: string;
  createdAt?: Timestamp | null;
  lastUsedAt?: Timestamp | null;
  revokedAt?: Timestamp | null;
}

export interface TenantWebhookLogRecord {
  id: string;
  logId: string;
  providerId: IntegrationProviderId;
  event: IntegrationEventKey | 'test.ping';
  targetUrl: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  via: 'worker' | 'direct';
  message: string;
  payloadPreview?: string | null;
  createdAt?: Timestamp | null;
}

export type OrderPipelineStatus =
  | 'new'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled';
export type TenantOrderStatus = OrderPipelineStatus;

export type OrderCourierProvider = 'manual' | 'pathao' | 'steadfast';
export type TenantOrderCourier = OrderCourierProvider;
export type TenantOrderSource = 'ai_call' | 'staff_call' | 'manual' | 'campaign';

export interface TenantOrderRecord {
  id: string;
  orderNumber: string;
  tenantId: string;
  customerName: string;
  customerPhone: string;
  address?: string | null;
  itemsSummary: string;
  amountBdt: number;
  status: OrderPipelineStatus;
  source: TenantOrderSource;
  courier: OrderCourierProvider;
  trackingCode?: string | null;
  callId?: string | null;
  note?: string | null;
  createdByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type InboxTaskPriority = 'high' | 'normal' | 'low';
export type InboxTaskChannel = 'call' | 'callback' | 'whatsapp' | 'order';

export interface InboxTaskRecord {
  id: string;
  tenantId: string;
  title: string;
  customerName?: string | null;
  customerPhone?: string | null;
  channel: InboxTaskChannel;
  priority: InboxTaskPriority;
  status: 'open' | 'done';
  assigneeUid?: string | null;
  assigneeName?: string | null;
  note?: string | null;
  dueLabel?: string | null;
  createdByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type AiAgentChannelScope = 'all' | 'widget' | '096' | 'outbound';
export type AiAgentTone = 'friendly' | 'formal' | 'sales';

export interface AiAgentProfileRecord {
  id: string;
  tenantId: string;
  name: string;
  roleTitle: string;
  voice: AiVoiceOption;
  tone: AiAgentTone;
  greeting: string;
  instructions: string;
  channelScope: AiAgentChannelScope;
  active: boolean;
  isDefault: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type AutomationTriggerType =
  | 'call_missed'
  | 'order_confirmed'
  | 'callback_created'
  | 'after_hours_call'
  | 'low_balance';
export type AutomationTriggerId = AutomationTriggerType;

export type AutomationActionType =
  | 'whatsapp_template'
  | 'sms_template'
  | 'create_callback'
  | 'courier_webhook'
  | 'google_sheet_sync'
  | 'owner_alert';
export type AutomationActionId = AutomationActionType;

export interface AutomationRuleRecord {
  id: string;
  tenantId: string;
  name: string;
  trigger: AutomationTriggerType;
  action: AutomationActionType;
  channelTarget?: string | null;
  templateText: string;
  delayMinutes: number;
  enabled: boolean;
  runCount: number;
  lastRunAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type TenantTabId =
  | 'dashboard'
  | 'live-calls'
  | 'inbox'
  | 'orders'
  | 'call-history'
  | 'customers'
  | 'campaigns'
  | 'agents'
  | 'knowledge'
  | 'automations'
  | 'integrations'
  | 'staff'
  | 'numbers'
  | 'billing'
  | 'reports'
  | 'settings';

export type AdminTabId =
  | 'dashboard'
  | 'customers'
  | 'calls'
  | 'billing'
  | 'plans'
  | 'connections'
  | 'launch'
  | 'demo'
  | 'audit'
  | 'health'
  | 'tickets'
  | 'abuse'
  | 'settings';

export interface KnowledgeCategoryMeta {
  id: KnowledgeCategoryId;
  label: string;
  isCoreSix: boolean;
  tintClass: string;
  iconColorClass: string;
}

export const KNOWLEDGE_CATEGORIES: KnowledgeCategoryMeta[] = [
  {
    id: 'business',
    label: 'ব্যবসা পরিচিতি',
    isCoreSix: true,
    tintClass: 'bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/30',
    iconColorClass: 'text-[#0E6B5C] dark:text-[#6EE7C8]',
  },
  {
    id: 'products',
    label: 'প্রোডাক্ট ও দাম',
    isCoreSix: true,
    tintClass: 'bg-[#E9A426]/14 dark:bg-[#E9A426]/18',
    iconColorClass: 'text-[#A36D0A] dark:text-[#E9A426]',
  },
  {
    id: 'delivery',
    label: 'ডেলিভারি',
    isCoreSix: true,
    tintClass: 'bg-[#12806E]/12 dark:bg-[#12806E]/32',
    iconColorClass: 'text-[#0E6B5C] dark:text-[#7CEAD0]',
  },
  {
    id: 'returns',
    label: 'রিটার্ন ও রিফান্ড',
    isCoreSix: true,
    tintClass: 'bg-[#D99117]/12 dark:bg-[#D99117]/18',
    iconColorClass: 'text-[#9A650B] dark:text-[#F2BE5A]',
  },
  {
    id: 'payment',
    label: 'পেমেন্ট',
    isCoreSix: true,
    tintClass: 'bg-[#2FBF71]/12 dark:bg-[#2FBF71]/18',
    iconColorClass: 'text-[#1D884F] dark:text-[#5BE096]',
  },
  {
    id: 'order_process',
    label: 'অর্ডার প্রক্রিয়া',
    isCoreSix: true,
    tintClass: 'bg-[#0A5347]/14 dark:bg-[#0E6B5C]/38',
    iconColorClass: 'text-[#0A5347] dark:text-[#E9A426]',
  },
  {
    id: 'other',
    label: 'অন্যান্য',
    isCoreSix: false,
    tintClass: 'bg-[#06231E]/8 dark:bg-[#FAF6F0]/10',
    iconColorClass: 'text-[#355952] dark:text-[#B9CFC9]',
  },
];

export const SUGGESTED_QUESTIONS: {
  question: string;
  category: KnowledgeCategoryId;
}[] = [
  { question: 'ডেলিভারি চার্জ কত?', category: 'delivery' },
  { question: 'ক্যাশ অন ডেলিভারি আছে কি?', category: 'payment' },
  { question: 'রিটার্ন করা যাবে কি?', category: 'returns' },
  { question: 'অফিসের সময় কখন?', category: 'business' },
  { question: 'অর্ডার করতে কী লাগবে?', category: 'order_process' },
];

export const LIVE_DATA_TYPE_OPTIONS: {
  key: LiveDataTypeKey;
  label: string;
}[] = [
  { key: 'products_price', label: 'প্রোডাক্ট ও দাম' },
  { key: 'stock', label: 'স্টক' },
  { key: 'order_status', label: 'অর্ডারের অবস্থা' },
];

const BANGLA_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaNumber(value: number | string): string {
  return String(value).replace(/\d/g, (d) => BANGLA_DIGITS[Number(d)] ?? d);
}

export function formatBanglaDate(timestamp?: Timestamp | null): string {
  if (!timestamp || typeof timestamp.toDate !== 'function') {
    return '—';
  }
  try {
    const date = timestamp.toDate();
    return new Intl.DateTimeFormat('bn-BD', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return '—';
  }
}

export function formatBanglaDateTime(timestamp?: Timestamp | null): string {
  if (!timestamp || typeof timestamp.toDate !== 'function') {
    return '—';
  }
  try {
    const date = timestamp.toDate();
    return new Intl.DateTimeFormat('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return '—';
  }
}

export function formatTodayBanglaWithWeekday(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('bn-BD', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  } catch {
    return '';
  }
}

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${toBanglaNumber(mins)}:${toBanglaNumber(secs.toString().padStart(2, '0'))}`;
}

export function getPlanLabel(plan: TenantPlan): string {
  switch (plan) {
    case 'trial':
      return 'ট্রায়াল';
    case 'starter':
      return 'Starter';
    case 'growth':
      return 'Growth';
    case 'business':
      return 'Business';
    default:
      return plan;
  }
}

export function getStatusLabel(status: TenantStatus): string {
  switch (status) {
    case 'active':
      return 'সক্রিয়';
    case 'paused':
      return 'বিরতি';
    case 'suspended':
      return 'স্থগিত';
    default:
      return status;
  }
}

export const BANGLA_WEEKDAYS: { key: WeekdayKey; short: string; full: string }[] = [
  { key: 'sat', short: 'শনি', full: 'শনিবার' },
  { key: 'sun', short: 'রবি', full: 'রবিবার' },
  { key: 'mon', short: 'সোম', full: 'সোমবার' },
  { key: 'tue', short: 'মঙ্গল', full: 'মঙ্গলবার' },
  { key: 'wed', short: 'বুধ', full: 'বুধবার' },
  { key: 'thu', short: 'বৃহঃ', full: 'বৃহস্পতিবার' },
  { key: 'fri', short: 'শুক্র', full: 'শুক্রবার' },
];
