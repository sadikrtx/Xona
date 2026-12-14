export interface WorkerSessionSuccess {
  ok: true;
  token: string;
  tokenConstrained: boolean;
  model: string;
  wsUrl?: string;
  systemInstruction: string | null;
  businessName: string;
  botName: string;
  greeting: string;
  voice: string;
  sessionId: string;
  sessionReceipt: string;
  maxDurationSeconds: number;
  minutesBalance?: number;
  inOfficeHours?: boolean;
  officeClosed?: boolean;
}

export interface WorkerSessionError {
  ok: false;
  code?: string;
  message?: string;
}

export interface WorkerEndResponse {
  ok: boolean;
  minutesUsed?: number;
  minutesBalance?: number;
  message?: string;
}

export interface TranscriptEntry {
  id: string;
  speaker: 'customer' | 'ai' | 'system';
  text: string;
}

export interface HandoffToolCallPayload {
  id: string;
  name: string;
  args: {
    summary?: string;
    reason?: string;
    customerName?: string;
    customerPhone?: string;
    orderId?: string;
  };
}

export type DemoSalesToolName =
  | 'show_package_card'
  | 'create_pending_order'
  | 'open_payment_session';

export interface DemoSalesToolCallPayload {
  id: string;
  name: DemoSalesToolName;
  args: {
    packageId?: string;
    packageName?: string;
    name?: string;
    mobile?: string;
    email?: string;
    orderId?: string;
  };
}

export interface AudioLevels {
  customer: number;
  ai: number;
}

export interface GeminiLiveCallbacks {
  onStatusChange: (status: 'requesting_mic' | 'connecting' | 'listening' | 'speaking') => void;
  onConnected: (session: WorkerSessionSuccess) => void;
  onTranscriptUpdate: (entries: TranscriptEntry[]) => void;
  onAudioLevels: (levels: AudioLevels) => void;
  onToolCall?: (toolCall: HandoffToolCallPayload) => void;
  onSalesToolCall?: (toolCall: DemoSalesToolCallPayload) => void;
  onRemoteClose: (
    reasonBangla?: string,
    closeInfo?: { code: number; reason: string },
  ) => void;
}

const GEMINI_LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

const WORKLET_PROCESSOR_CODE = `
class XonaPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const channel = input[0];
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('xona-pcm-capture', XonaPcmCaptureProcessor);
`;

function downsampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Float32Array {
  if (inputSampleRate === targetSampleRate) {
    return input;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Float32Array(outputLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function float32ToPcm16Base64(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.length / 2);
  const floats = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

function parsePcmSampleRate(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (match && match[1]) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed;
    }
  }
  return 24000;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.6);
}

export type CallStartErrorCategory =
  | 'MIC_DENIED'
  | 'NO_WORKER'
  | 'WORKER_REJECTED'
  | 'NETWORK'
  | 'WEBSOCKET';

export interface CallStartErrorDetails {
  supportCode: string;
  httpStatus?: number;
  endpoint?: string;
  workerCode?: string;
  wsCloseCode?: number;
  wsCloseReason?: string;
}

export class CallStartError extends Error {
  readonly code: CallStartErrorCategory;
  readonly supportCode: string;
  readonly httpStatus?: number;
  readonly endpoint?: string;
  readonly workerCode?: string;
  readonly wsCloseCode?: number;
  readonly wsCloseReason?: string;

  constructor(
    code: CallStartErrorCategory,
    message: string,
    details?: Partial<CallStartErrorDetails>,
  ) {
    super(message);
    this.code = code;
    this.supportCode = details?.supportCode || code;
    this.httpStatus = details?.httpStatus;
    this.endpoint = details?.endpoint;
    this.workerCode = details?.workerCode;
    this.wsCloseCode = details?.wsCloseCode;
    this.wsCloseReason = details?.wsCloseReason;
  }
}

function buildWorkerSessionError(
  status: number,
  rawCode: string | undefined,
  rawMessage: string | undefined,
): CallStartError {
  const cleanCode = (rawCode || '').trim().toLowerCase();
  const normalizedToken = cleanCode
    ? cleanCode.replace(/[^a-z0-9_]+/gi, '_').toUpperCase()
    : 'UNKNOWN';
  const supportCode = `WORKER_${status || 0}_${normalizedToken}`;
  const trimmedMsg = (rawMessage || '').trim();

  let reasonBn = trimmedMsg;
  if (cleanCode === 'server_error' || status >= 500) {
    reasonBn =
      status === 502 || status === 503 || status === 504
        ? 'ভয়েস সার্ভার সাময়িকভাবে সাড়া দিচ্ছে না। একটু পরে আবার চেষ্টা করুন।'
        : 'ভয়েস সার্ভারে সেশন তৈরি ব্যর্থ হয়েছে (সার্ভার কনফিগারেশন বা AI টোকেন ত্রুটি)।';
  } else if (
    cleanCode === 'origin_not_allowed' ||
    cleanCode === 'domain_not_allowed' ||
    cleanCode === 'forbidden_origin' ||
    status === 403
  ) {
    reasonBn =
      trimmedMsg || 'এই ওয়েবসাইট ডোমেইন থেকে কল করার অনুমতি নেই। ডোমেইন সেটিংস যাচাই করুন।';
  } else if (
    cleanCode === 'widget_not_found' ||
    cleanCode === 'invalid_widget' ||
    cleanCode === 'widget_key_missing' ||
    status === 404
  ) {
    reasonBn =
      trimmedMsg || 'উইজেট কী খুঁজে পাওয়া যায়নি বা নিষ্ক্রিয় আছে। সেটিংস যাচাই করুন।';
  } else if (
    cleanCode === 'insufficient_minutes' ||
    cleanCode === 'no_balance' ||
    cleanCode === 'out_of_minutes' ||
    status === 402
  ) {
    reasonBn =
      trimmedMsg || 'মিনিট ব্যালান্স শেষ হয়ে গেছে। নতুন মিনিট রিচার্জ করে আবার চেষ্টা করুন।';
  } else if (cleanCode === 'rate_limited' || status === 429) {
    reasonBn = trimmedMsg || 'অল্প সময়ে বেশি চেষ্টা হয়েছে। ১ মিনিট পর আবার চেষ্টা করুন।';
  } else if (!reasonBn) {
    reasonBn = 'কল সেশন শুরু করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।';
  }

  return new CallStartError('WORKER_REJECTED', reasonBn, {
    supportCode,
    httpStatus: status || undefined,
    endpoint: '/v1/session',
    workerCode: cleanCode || undefined,
  });
}

export class GeminiLiveCallController {
  private readonly workerUrl: string;
  private readonly widgetKey: string;
  private readonly callbacks: GeminiLiveCallbacks;

  private ws: WebSocket | null = null;
  private micStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;

  private session: WorkerSessionSuccess | null = null;
  private setupComplete = false;
  private isMuted = false;
  private handoffMicPaused = false;
  private detachedForStaff = false;
  private isDisposed = false;
  private hasSentEnd = false;
  private connectedAtMs: number | null = null;

  private latestCustomerLevel = 0;
  private levelRafId: number | null = null;
  private pcmPendingChunks: Float32Array[] = [];
  private pcmPendingSamples = 0;
  private workletBlobUrl: string | null = null;

  private transcriptEntries: TranscriptEntry[] = [];
  private activeTurnSpeaker: 'customer' | 'ai' | null = null;
  private turnSeq = 0;
  private isAiSpeaking = false;

  private readonly greetingInstruction?: string;

  constructor(
    workerUrl: string,
    widgetKey: string,
    callbacks: GeminiLiveCallbacks,
    options?: { greetingInstruction?: string },
  ) {
    this.workerUrl = workerUrl.trim().replace(/\/+$/, '');
    this.widgetKey = widgetKey.trim();
    this.callbacks = callbacks;
    this.greetingInstruction = options?.greetingInstruction;
  }

  public async start(): Promise<WorkerSessionSuccess> {
    if (!this.workerUrl) {
      throw new CallStartError(
        'NO_WORKER',
        'ভয়েস সার্ভার URL যুক্ত নেই — অ্যাডমিন সেটিংস যাচাই করুন।',
        { supportCode: 'CFG_NO_WORKER_URL', endpoint: '/v1/session' },
      );
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new CallStartError(
        'MIC_DENIED',
        'আপনার ব্রাউজারে মাইক্রোফোন সাপোর্ট পাওয়া যায়নি। Chrome বা Safari দিয়ে চেষ্টা করুন।',
        { supportCode: 'MIC_UNSUPPORTED' },
      );
    }

    this.callbacks.onStatusChange('requesting_mic');

    // 1. Request microphone permission + initialize AudioContexts inside the user gesture
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        throw new CallStartError(
          'MIC_DENIED',
          'কোনো মাইক্রোফোন খুঁজে পাওয়া যায়নি। মাইক্রোফোন সংযুক্ত করে আবার চেষ্টা করুন।',
          { supportCode: 'MIC_NOT_FOUND' },
        );
      }
      throw new CallStartError(
        'MIC_DENIED',
        'মাইক্রোফোনের অনুমতি মেলেনি। ব্রাউজারের মাইক্রোফোন অনুমতি চালু করে আবার চেষ্টা করুন।',
        { supportCode: errName ? `MIC_${errName.toUpperCase()}` : 'MIC_PERMISSION_DENIED' },
      );
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    try {
      this.playbackCtx = new AudioCtx({ sampleRate: 24000 });
    } catch {
      this.playbackCtx = new AudioCtx();
    }
    this.playbackAnalyser = this.playbackCtx.createAnalyser();
    this.playbackAnalyser.fftSize = 256;
    this.playbackAnalyser.connect(this.playbackCtx.destination);
    if (this.playbackCtx.state === 'suspended') {
      await this.playbackCtx.resume().catch(() => undefined);
    }

    try {
      this.captureCtx = new AudioCtx({ sampleRate: 16000 });
    } catch {
      this.captureCtx = new AudioCtx();
    }
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume().catch(() => undefined);
    }

    this.callbacks.onStatusChange('connecting');

    // 2. Request ephemeral session from xona-brain Worker
    let sessionData: WorkerSessionSuccess | WorkerSessionError | null = null;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(`${this.workerUrl}/v1/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ widgetKey: this.widgetKey }),
          signal: controller.signal,
        });
        const rawText = await response.text();
        try {
          sessionData = rawText
            ? (JSON.parse(rawText) as WorkerSessionSuccess | WorkerSessionError)
            : null;
        } catch {
          sessionData = null;
        }

        if (!response.ok || !sessionData || !sessionData.ok) {
          const workerCode =
            sessionData && 'code' in sessionData && typeof sessionData.code === 'string'
              ? sessionData.code
              : !sessionData
                ? 'INVALID_JSON'
                : undefined;
          const workerMsg =
            sessionData && 'message' in sessionData && typeof sessionData.message === 'string'
              ? sessionData.message
              : undefined;
          this.cleanupMediaAndSocket();
          throw buildWorkerSessionError(response.status, workerCode, workerMsg);
        }

        if (!sessionData.token || !sessionData.model) {
          this.cleanupMediaAndSocket();
          throw new CallStartError(
            'WORKER_REJECTED',
            'ভয়েস সার্ভার থেকে বৈধ AI টোকেন পাওয়া যায়নি।',
            {
              supportCode: 'WORKER_200_MISSING_TOKEN',
              httpStatus: response.status,
              endpoint: '/v1/session',
            },
          );
        }
      } finally {
        window.clearTimeout(timeout);
      }
    } catch (err) {
      this.cleanupMediaAndSocket();
      if (err instanceof CallStartError) throw err;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      throw new CallStartError(
        'NETWORK',
        isAbort
          ? 'কল সার্ভার নির্ধারিত সময়ে সাড়া দেয়নি। ইন্টারনেট যাচাই করে আবার চেষ্টা করুন।'
          : 'সার্ভারের সাথে সংযোগ করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
        {
          supportCode: isAbort ? 'NET_SESSION_TIMEOUT' : 'NET_SESSION_UNREACHABLE',
          endpoint: '/v1/session',
        },
      );
    }

    if (this.isDisposed) {
      this.cleanupMediaAndSocket();
      throw new CallStartError('WEBSOCKET', 'কল বাতিল করা হয়েছে।', {
        supportCode: 'CALL_CANCELLED',
      });
    }

    this.session = sessionData;

    // 3. Connect Gemini Live WebSocket
    try {
      await this.connectWebSocket(sessionData);
    } catch (wsErr) {
      // Never retain session receipt if WebSocket handshake failed before connecting
      this.session = null;
      throw wsErr;
    }
    return sessionData;
  }

  private connectWebSocket(session: WorkerSessionSuccess): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const baseWsUrl =
        typeof session.wsUrl === 'string' && session.wsUrl.trim().startsWith('wss://')
          ? session.wsUrl.trim()
          : GEMINI_LIVE_WS_BASE;
      const wsSeparator = baseWsUrl.includes('?') ? '&' : '?';
      const wsUrl = `${baseWsUrl}${wsSeparator}access_token=${encodeURIComponent(session.token)}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      let settled = false;
      const modelPath = session.model.startsWith('models/')
        ? session.model
        : `models/${session.model}`;

      const connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.cleanupMediaAndSocket();
          reject(
            new CallStartError(
              'WEBSOCKET',
              'AI ভয়েস সার্ভারে সংযোগ হতে বেশি সময় লাগছে। আবার চেষ্টা করুন।',
              { supportCode: 'WS_HANDSHAKE_TIMEOUT', endpoint: 'gemini-live-ws' },
            ),
          );
        }
      }, 16000);

      ws.onopen = () => {
        if (this.isDisposed) {
          ws.close();
          return;
        }
        // Constrained ephemeral token already locks systemInstruction, voice, tools & transcription.
        // First message after open must contain ONLY setup.model.
        ws.send(JSON.stringify({ setup: { model: modelPath } }));
      };

      ws.onmessage = async (event) => {
        if (this.isDisposed) return;
        let rawText = '';
        try {
          if (typeof event.data === 'string') {
            rawText = event.data;
          } else if (event.data instanceof ArrayBuffer) {
            rawText = new TextDecoder('utf-8').decode(event.data);
          } else if (event.data instanceof Blob) {
            rawText = await event.data.text();
          } else {
            return;
          }
          const msg = JSON.parse(rawText) as Record<string, unknown>;
          this.handleServerMessage(msg, () => {
            if (!settled) {
              settled = true;
              window.clearTimeout(connectTimeout);
              resolve();
            }
          });
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(connectTimeout);
          this.cleanupMediaAndSocket();
          reject(
            new CallStartError(
              'WEBSOCKET',
              'AI ভয়েস সার্ভারে সংযোগ স্থাপন করা যায়নি। আবার চেষ্টা করুন।',
              { supportCode: 'WS_CONNECT_ERROR', endpoint: 'gemini-live-ws' },
            ),
          );
        }
      };

      ws.onclose = (closeEvent) => {
        window.clearTimeout(connectTimeout);
        const wsCode = closeEvent?.code || 0;
        const wsReason = typeof closeEvent?.reason === 'string' ? closeEvent.reason.trim() : '';

        if (!settled) {
          settled = true;
          this.cleanupMediaAndSocket();
          const reasonHint =
            wsCode === 1008
              ? 'AI ভয়েস টোকেন বা মডেল অনুমোদিত হয়নি — সার্ভার কনফিগারেশন যাচাই করুন।'
              : 'AI ভয়েস সংযোগ শুরু হওয়ার আগেই বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।';
          reject(
            new CallStartError('WEBSOCKET', reasonHint, {
              supportCode: wsCode ? `WS_CLOSE_${wsCode}` : 'WS_CLOSED_EARLY',
              endpoint: 'gemini-live-ws',
              wsCloseCode: wsCode || undefined,
              wsCloseReason: wsReason || undefined,
            }),
          );
          return;
        }
        if (!this.isDisposed && !this.hasSentEnd) {
          const detail = wsCode
            ? `সংযোগ বিচ্ছিন্ন হয়েছে (WS_CLOSE_${wsCode}${wsReason ? ` · ${wsReason}` : ''})`
            : 'সংযোগ বিচ্ছিন্ন হয়েছে';
          this.callbacks.onRemoteClose(detail, { code: wsCode, reason: wsReason });
        }
      };
    });
  }

  private handleServerMessage(msg: Record<string, unknown>, onSetupDone: () => void) {
    if ('setupComplete' in msg) {
      if (!this.setupComplete) {
        this.setupComplete = true;
        this.connectedAtMs = Date.now();
        this.startMicStreaming().catch(() => undefined);
        this.startLevelLoop();

        // Trigger the Bangla greeting immediately after setupComplete
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text:
                          this.greetingInstruction?.trim() ||
                          'কল শুরু হয়েছে, সালাম দিয়ে বাংলায় কথা শুরু করুন।',
                      },
                    ],
                  },
                ],
                turnComplete: true,
              },
            }),
          );
        }

        this.callbacks.onStatusChange('listening');
        if (this.session) {
          this.callbacks.onConnected(this.session);
        }
        onSetupDone();
      }
      return;
    }

    const toolCall = msg.toolCall as
      | {
          functionCalls?: Array<{
            id?: string;
            name?: string;
            args?: Record<string, unknown>;
          }>;
        }
      | undefined;

    if (toolCall && Array.isArray(toolCall.functionCalls)) {
      for (const fnCall of toolCall.functionCalls) {
        if (!fnCall?.id || !fnCall.name) continue;
        const rawArgs = fnCall.args ?? {};
        if (fnCall.name === 'request_human_handoff') {
          this.callbacks.onToolCall?.({
            id: fnCall.id,
            name: fnCall.name,
            args: {
              summary: typeof rawArgs.summary === 'string' ? rawArgs.summary : undefined,
              reason: typeof rawArgs.reason === 'string' ? rawArgs.reason : undefined,
              customerName:
                typeof rawArgs.customerName === 'string' ? rawArgs.customerName : undefined,
              customerPhone:
                typeof rawArgs.customerPhone === 'string' ? rawArgs.customerPhone : undefined,
              orderId: typeof rawArgs.orderId === 'string' ? rawArgs.orderId : undefined,
            },
          });
        } else if (
          fnCall.name === 'show_package_card' ||
          fnCall.name === 'create_pending_order' ||
          fnCall.name === 'open_payment_session'
        ) {
          this.callbacks.onSalesToolCall?.({
            id: fnCall.id,
            name: fnCall.name,
            args: {
              packageId:
                typeof rawArgs.packageId === 'string'
                  ? rawArgs.packageId
                  : typeof rawArgs.planId === 'string'
                    ? rawArgs.planId
                    : typeof rawArgs.package === 'string'
                      ? rawArgs.package
                      : undefined,
              packageName:
                typeof rawArgs.packageName === 'string' ? rawArgs.packageName : undefined,
              name:
                typeof rawArgs.name === 'string'
                  ? rawArgs.name
                  : typeof rawArgs.customerName === 'string'
                    ? rawArgs.customerName
                    : undefined,
              mobile:
                typeof rawArgs.mobile === 'string'
                  ? rawArgs.mobile
                  : typeof rawArgs.phone === 'string'
                    ? rawArgs.phone
                    : typeof rawArgs.customerPhone === 'string'
                      ? rawArgs.customerPhone
                      : undefined,
              email:
                typeof rawArgs.email === 'string'
                  ? rawArgs.email
                  : typeof rawArgs.customerEmail === 'string'
                    ? rawArgs.customerEmail
                    : undefined,
              orderId: typeof rawArgs.orderId === 'string' ? rawArgs.orderId : undefined,
            },
          });
        }
      }
    }

    const serverContent = msg.serverContent as
      | {
          interrupted?: boolean;
          turnComplete?: boolean;
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: {
            parts?: Array<{
              inlineData?: { data?: string; mimeType?: string };
            }>;
          };
        }
      | undefined;

    if (!serverContent) return;

    // Barge-in: customer spoke over AI -> stop all queued playback immediately
    if (serverContent.interrupted === true) {
      this.stopAiPlaybackImmediately();
      this.activeTurnSpeaker = null;
      this.callbacks.onStatusChange('listening');
    }

    // Customer speech transcription
    if (
      serverContent.inputTranscription &&
      typeof serverContent.inputTranscription.text === 'string' &&
      serverContent.inputTranscription.text.length > 0
    ) {
      this.appendTranscript('customer', serverContent.inputTranscription.text);
    }

    // AI speech transcription
    if (
      serverContent.outputTranscription &&
      typeof serverContent.outputTranscription.text === 'string' &&
      serverContent.outputTranscription.text.length > 0
    ) {
      this.appendTranscript('ai', serverContent.outputTranscription.text);
    }

    // AI PCM audio chunks
    const parts = serverContent.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        const inline = part?.inlineData;
        if (
          inline &&
          typeof inline.data === 'string' &&
          inline.data.length > 0 &&
          (!inline.mimeType || inline.mimeType.startsWith('audio/'))
        ) {
          const sampleRate = parsePcmSampleRate(inline.mimeType);
          this.enqueueAiAudio(inline.data, sampleRate);
        }
      }
    }

    if (serverContent.turnComplete) {
      this.activeTurnSpeaker = null;
    }
  }

  private appendTranscript(speaker: 'customer' | 'ai', fragment: string) {
    const cleaned = fragment.replace(/\s+/g, ' ');
    if (!cleaned.trim()) return;

    const last = this.transcriptEntries[this.transcriptEntries.length - 1];
    if (last && last.speaker === speaker && this.activeTurnSpeaker === speaker) {
      const needsSpace =
        last.text.length > 0 &&
        !last.text.endsWith(' ') &&
        !cleaned.startsWith(' ') &&
        !/^[।,.!?]/.test(cleaned);
      last.text = `${last.text}${needsSpace ? ' ' : ''}${cleaned}`.trim();
    } else {
      this.turnSeq += 1;
      this.transcriptEntries.push({
        id: `turn_${this.turnSeq}`,
        speaker,
        text: cleaned.trim(),
      });
      this.activeTurnSpeaker = speaker;
    }

    this.callbacks.onTranscriptUpdate(
      this.transcriptEntries.map((entry) => ({ ...entry })),
    );
  }

  private async startMicStreaming() {
    if (!this.captureCtx || !this.micStream || this.isDisposed) return;

    const inputRate = this.captureCtx.sampleRate;
    const source = this.captureCtx.createMediaStreamSource(this.micStream);
    this.micSource = source;

    const handlePcmFrame = (floatFrame: Float32Array) => {
      if (this.isDisposed || !this.setupComplete || this.detachedForStaff) return;
      if (this.isMuted || this.handoffMicPaused) {
        this.latestCustomerLevel = 0;
        return;
      }

      this.latestCustomerLevel = computeRms(floatFrame);
      const downsampled = downsampleFloat32(floatFrame, inputRate, 16000);
      this.pcmPendingChunks.push(downsampled);
      this.pcmPendingSamples += downsampled.length;

      // Batch ~100ms chunks (1600 samples at 16kHz) for efficient WebSocket streaming
      if (this.pcmPendingSamples >= 1600) {
        const merged = new Float32Array(this.pcmPendingSamples);
        let offset = 0;
        for (const chunk of this.pcmPendingChunks) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        this.pcmPendingChunks = [];
        this.pcmPendingSamples = 0;

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          const base64 = float32ToPcm16Base64(merged);
          this.ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: {
                  data: base64,
                  mimeType: 'audio/pcm;rate=16000',
                },
              },
            }),
          );
        }
      }
    };

    if (this.captureCtx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript',
        });
        this.workletBlobUrl = URL.createObjectURL(blob);
        await this.captureCtx.audioWorklet.addModule(this.workletBlobUrl);
        if (this.isDisposed || !this.captureCtx) return;

        const worklet = new AudioWorkletNode(this.captureCtx, 'xona-pcm-capture');
        worklet.port.onmessage = (evt) => {
          if (evt.data instanceof Float32Array) {
            handlePcmFrame(evt.data);
          }
        };
        source.connect(worklet);
        this.workletNode = worklet;
        return;
      } catch {
        // Fall through to ScriptProcessorNode fallback
      }
    }

    // Fallback for browsers without AudioWorklet support
    const scriptNode = this.captureCtx.createScriptProcessor(2048, 1, 1);
    scriptNode.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      handlePcmFrame(copy);
    };
    source.connect(scriptNode);
    scriptNode.connect(this.captureCtx.destination);
    this.scriptNode = scriptNode;
  }

  private enqueueAiAudio(base64Data: string, sampleRate: number) {
    if (!this.playbackCtx || !this.playbackAnalyser || this.isDisposed) return;

    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume().catch(() => undefined);
    }

    const floats = base64Pcm16ToFloat32(base64Data);
    if (floats.length === 0) return;

    const audioBuffer = this.playbackCtx.createBuffer(1, floats.length, sampleRate);
    audioBuffer.copyToChannel(floats, 0);

    const source = this.playbackCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.playbackAnalyser);

    const now = this.playbackCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    if (!this.isAiSpeaking) {
      this.isAiSpeaking = true;
      this.callbacks.onStatusChange('speaking');
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.isDisposed) {
        this.isAiSpeaking = false;
        this.callbacks.onStatusChange('listening');
      }
    };

    try {
      source.start(startAt);
    } catch {
      this.activeSources.delete(source);
    }
  }

  private stopAiPlaybackImmediately() {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
    this.isAiSpeaking = false;
  }

  private startLevelLoop() {
    if (this.levelRafId !== null) return;
    const freqData = new Uint8Array(128);

    const tick = () => {
      if (this.isDisposed) return;
      let aiLevel = 0;
      if (this.playbackAnalyser && this.activeSources.size > 0) {
        this.playbackAnalyser.getByteTimeDomainData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) {
          const v = (freqData[i] - 128) / 128;
          sum += v * v;
        }
        aiLevel = Math.min(1, Math.sqrt(sum / freqData.length) * 3.8);
      }

      this.callbacks.onAudioLevels({
        customer: this.isMuted ? 0 : this.latestCustomerLevel,
        ai: aiLevel,
      });

      this.levelRafId = window.requestAnimationFrame(tick);
    };

    this.levelRafId = window.requestAnimationFrame(tick);
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (muted) {
      this.latestCustomerLevel = 0;
    }
    if (this.micStream) {
      for (const track of this.micStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
  }

  public getSession(): WorkerSessionSuccess | null {
    return this.session;
  }

  public getMicStream(): MediaStream | null {
    return this.micStream;
  }

  public getTranscript(): TranscriptEntry[] {
    return this.transcriptEntries.map((entry) => ({ ...entry }));
  }

  public setHandoffMicPaused(paused: boolean) {
    this.handoffMicPaused = paused;
    if (paused) {
      this.latestCustomerLevel = 0;
      this.pcmPendingChunks = [];
      this.pcmPendingSamples = 0;
    }
  }

  public sendToolResponse(
    id: string,
    name: string,
    responseObj: Record<string, unknown>,
  ): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(
        JSON.stringify({
          toolResponse: {
            functionResponses: [
              {
                id,
                name,
                response: responseObj,
              },
            ],
          },
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  public sendClientInstruction(text: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text }] }],
            turnComplete: true,
          },
        }),
      );
      return true;
    } catch {
      return false;
    }
  }

  public detachGeminiKeepCallForStaff(staffName: string) {
    if (this.detachedForStaff) return;
    this.detachedForStaff = true;
    this.handoffMicPaused = true;
    this.activeTurnSpeaker = null;
    this.latestCustomerLevel = 0;

    this.turnSeq += 1;
    this.transcriptEntries.push({
      id: `turn_${this.turnSeq}`,
      speaker: 'system',
      text: `স্টাফের সাথে কথা হয়েছে (${staffName})`,
    });
    this.callbacks.onTranscriptUpdate(
      this.transcriptEntries.map((entry) => ({ ...entry })),
    );

    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }

    this.stopAiPlaybackImmediately();

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.onaudioprocess = null;
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => undefined);
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => undefined);
      this.playbackCtx = null;
    }
    this.playbackAnalyser = null;

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Staff handoff connected');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  public getFormattedTranscript(): string {
    return this.transcriptEntries
      .map((entry) => {
        if (entry.speaker === 'customer') return `কাস্টমার: ${entry.text}`;
        if (entry.speaker === 'ai') return `AI: ${entry.text}`;
        return entry.text;
      })
      .join('\n');
  }

  public getElapsedSeconds(): number {
    if (this.connectedAtMs === null) return 0;
    return Math.max(0, Math.round((Date.now() - this.connectedAtMs) / 1000));
  }

  private cleanupMediaAndSocket() {
    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }

    this.stopAiPlaybackImmediately();

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.onaudioprocess = null;
        this.scriptNode.disconnect();
      } catch {
        // ignore
      }
      this.scriptNode = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => undefined);
      this.captureCtx = null;
    }
    if (this.playbackCtx) {
      void this.playbackCtx.close().catch(() => undefined);
      this.playbackCtx = null;
    }
    this.playbackAnalyser = null;

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Call ended');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  public sendEndBeaconIfActive() {
    if (this.hasSentEnd || !this.setupComplete || !this.session || !this.workerUrl) return;
    this.hasSentEnd = true;
    this.isDisposed = true;

    const payload = {
      sessionReceipt: this.session.sessionReceipt,
      durationSeconds: this.getElapsedSeconds(),
      transcript: this.getFormattedTranscript(),
    };

    this.cleanupMediaAndSocket();

    const endUrl = `${this.workerUrl}/v1/session/end`;
    const bodyStr = JSON.stringify(payload);

    let sent = false;
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        const blob = new Blob([bodyStr], { type: 'application/json' });
        sent = navigator.sendBeacon(endUrl, blob);
      } catch {
        sent = false;
      }
    }

    if (!sent) {
      void fetch(endUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        keepalive: true,
      }).catch(() => undefined);
    }
  }

  public async end(metadata?: {
    customerName?: string;
    customerPhone?: string;
    summary?: string;
    handoffStaffName?: string;
    outcome?: string;
  }): Promise<{
    durationSeconds: number;
    response: WorkerEndResponse | null;
  }> {
    this.isDisposed = true;
    const wasConnected = this.setupComplete;
    const durationSeconds = this.getElapsedSeconds();
    const transcript = this.getFormattedTranscript();
    const receipt = this.session?.sessionReceipt;

    this.cleanupMediaAndSocket();

    if (this.hasSentEnd || !wasConnected || !receipt || !this.workerUrl) {
      return { durationSeconds: wasConnected ? durationSeconds : 0, response: null };
    }

    this.hasSentEnd = true;
    const endUrl = `${this.workerUrl}/v1/session/end`;

    const payload: Record<string, unknown> = {
      sessionReceipt: receipt,
      durationSeconds,
      transcript,
    };
    if (metadata?.customerName?.trim()) payload.customerName = metadata.customerName.trim();
    if (metadata?.customerPhone?.trim()) payload.customerPhone = metadata.customerPhone.trim();
    if (metadata?.summary?.trim()) payload.summary = metadata.summary.trim();
    if (metadata?.handoffStaffName?.trim()) {
      payload.handoffStaffName = metadata.handoffStaffName.trim();
    }
    if (metadata?.outcome?.trim()) payload.outcome = metadata.outcome.trim();

    try {
      const res = await fetch(endUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      });
      const data = (await res.json()) as WorkerEndResponse;
      return { durationSeconds, response: data };
    } catch {
      return { durationSeconds, response: null };
    }
  }
}
