import { UA, WebSocketInterface, type RTCSession } from 'jssip';
import type {
  AudioLevels,
  TranscriptEntry,
  WorkerEndResponse,
  WorkerSessionError,
  WorkerSessionSuccess,
} from './geminiLiveSession';
import {
  buildSipTargetUri,
  buildSipUri,
  mapSipFailureCauseToBangla,
  mapSipFailureToRecordStatus,
} from './sipUtils';
import type { CampaignType, SipSettingsRecord } from '../types/xona';

const GEMINI_LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

const WORKLET_PROCESSOR_CODE = `
class XonaSipPcmCaptureProcessor extends AudioWorkletProcessor {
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
registerProcessor('xona-sip-pcm-capture', XonaSipPcmCaptureProcessor);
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

export type OutboundDialPhase =
  | 'idle'
  | 'registering'
  | 'ringing'
  | 'connected_staff'
  | 'connecting_ai'
  | 'connected_ai'
  | 'supervisor_takeover'
  | 'ending'
  | 'ended'
  | 'error';

export type CampaignOutcomeValue = 'confirmed' | 'cancelled' | 'callback' | 'failed';

export interface RecordedCallOutcome {
  outcome: CampaignOutcomeValue;
  note?: string;
  callbackTime?: string;
}

export interface CampaignCallContext {
  campaignId: string;
  campaignName: string;
  businessName?: string;
  orderId?: string;
  amount?: number;
  type?: CampaignType;
}

export interface OutboundCallFinishPayload {
  status: 'completed' | 'no-answer' | 'busy' | 'failed';
  durationSeconds: number;
  aiDurationSeconds: number;
  transcript: string;
  workerSessionId: string | null;
  workerEndResponse: WorkerEndResponse | null;
  recordedOutcome: RecordedCallOutcome | null;
  reasonMessage?: string;
}

export interface SipOutboundStartOptions {
  mode: 'staff' | 'ai';
  sip: SipSettingsRecord;
  targetPhone: string;
  customerName?: string;
  useCustomerNameInGreeting?: boolean;
  callPurpose?: string;
  extraInstruction?: string;
  campaignContext?: CampaignCallContext;
  workerUrl?: string;
  widgetKey?: string;
  remoteAudioElement: HTMLAudioElement | null;
}

export interface SipOutboundCallbacks {
  onPhaseChange: (phase: OutboundDialPhase, detail?: string) => void;
  onTranscriptUpdate: (entries: TranscriptEntry[]) => void;
  onAudioLevels: (levels: AudioLevels) => void;
  onAiSessionStarted?: (session: WorkerSessionSuccess) => void;
  onHandoffTriggered?: (reason: string) => void;
  onOutcomeRecorded?: (outcome: RecordedCallOutcome) => void;
  onFinished: (payload: OutboundCallFinishPayload) => void;
}

export class SipOutboundController {
  private readonly callbacks: SipOutboundCallbacks;
  private options: SipOutboundStartOptions | null = null;

  private ua: UA | null = null;
  private rtcSession: RTCSession | null = null;
  private micStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;

  // Audio contexts
  private bridgeCtx: AudioContext | null = null;
  private sipOutboundDest: MediaStreamAudioDestinationNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private captureCtx: AudioContext | null = null;
  private remoteSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private workletBlobUrl: string | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;

  // Gemini Live session state (for AI mode)
  private ws: WebSocket | null = null;
  private workerSession: WorkerSessionSuccess | null = null;
  private setupComplete = false;
  private setupFallbackTimer: number | null = null;
  private hasSentWorkerEnd = false;
  private aiStartedAtMs: number | null = null;
  private aiDurationSaved = 0;
  private pcmPendingChunks: Float32Array[] = [];
  private pcmPendingSamples = 0;
  private latestCustomerLevel = 0;
  private levelRafId: number | null = null;

  // Call lifecycle state
  private callConnectedAtMs: number | null = null;
  private isMuted = false;
  private isOnHold = false;
  private isSupervisorLive = false;
  private isDisposed = false;
  private hasFinished = false;
  private endWorkerResponse: WorkerEndResponse | null = null;

  private transcriptEntries: TranscriptEntry[] = [];
  private activeTurnSpeaker: 'customer' | 'ai' | null = null;
  private turnSeq = 0;
  private recordedOutcome: RecordedCallOutcome | null = null;

  constructor(callbacks: SipOutboundCallbacks) {
    this.callbacks = callbacks;
  }

  public async start(options: SipOutboundStartOptions): Promise<void> {
    this.options = options;
    this.isDisposed = false;
    this.hasFinished = false;
    this.isSupervisorLive = options.mode === 'staff';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.failImmediate('আপনার ব্রাউজারে মাইক্রোফোন সাপোর্ট নেই।');
      return;
    }

    // 1. Acquire microphone permission cleanly inside user gesture
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      this.failImmediate('মাইক্রোফোনের অনুমতি মেলেনি। অনুমতি চালু করে আবার চেষ্টা করুন।');
      return;
    }

    // 2. Prepare Web Audio outbound stream if AI mode (so AI 24kHz PCM feeds into RTP track; mic is swapped in on handoff)
    let initialSipMediaStream: MediaStream = this.micStream;

    if (options.mode === 'ai') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      try {
        this.bridgeCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.bridgeCtx = new AudioCtx();
      }
      if (this.bridgeCtx.state === 'suspended') {
        await this.bridgeCtx.resume().catch(() => undefined);
      }

      this.sipOutboundDest = this.bridgeCtx.createMediaStreamDestination();
      this.playbackAnalyser = this.bridgeCtx.createAnalyser();
      this.playbackAnalyser.fftSize = 256;
      // Supervising staff hears AI output in browser AND customer hears it over SIP RTP
      this.playbackAnalyser.connect(this.bridgeCtx.destination);
      this.playbackAnalyser.connect(this.sipOutboundDest);

      // Keep a silent keepalive oscillator at -90dB on sipOutboundDest so WebRTC ICE sends steady RTP frames before AI speaks
      const silenceOsc = this.bridgeCtx.createOscillator();
      const silenceGain = this.bridgeCtx.createGain();
      silenceGain.gain.value = 0.00001;
      silenceOsc.connect(silenceGain);
      silenceGain.connect(this.sipOutboundDest);
      silenceOsc.start();

      initialSipMediaStream = this.sipOutboundDest.stream;
    }

    this.callbacks.onPhaseChange('registering');

    // 3. Connect JsSIP UA over WSS and register
    try {
      await this.connectUaAndDial(options, initialSipMediaStream);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SIP সংযোগ শুরু করা যায়নি';
      this.finishCall('failed', msg);
    }
  }

  private connectUaAndDial(
    options: SipOutboundStartOptions,
    initialMediaStream: MediaStream,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const { sip } = options;
      const socket = new WebSocketInterface(sip.wssUrl.trim());
      const { uri, registrarServer } = buildSipUri(sip.sipUsername, sip.sipServer);

      const ua = new UA({
        sockets: [socket],
        uri,
        password: sip.sipPassword,
        registrar_server: registrarServer,
        display_name: sip.callerIdName?.trim() || sip.sipNumber,
        register: true,
        register_expires: 120,
      });

      this.ua = ua;
      let dialed = false;
      let settled = false;

      const regTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('SIP সার্ভার থেকে নিবন্ধনের উত্তর পাওয়া যায়নি'));
        }
      }, 12_000);

      ua.on('registered', () => {
        if (dialed || this.isDisposed) return;
        dialed = true;
        settled = true;
        window.clearTimeout(regTimeout);

        try {
          this.placeSipInvite(options, initialMediaStream);
          resolve();
        } catch (err) {
          reject(err);
        }
      });

      ua.on('registrationFailed', (evt) => {
        if (dialed || settled) return;
        settled = true;
        window.clearTimeout(regTimeout);
        const msg = mapSipFailureCauseToBangla(
          typeof evt?.cause === 'string' ? evt.cause : undefined,
          evt?.response?.status_code,
        );
        reject(new Error(msg));
      });

      ua.on('disconnected', (evt) => {
        if (!dialed && !settled && evt?.error) {
          settled = true;
          window.clearTimeout(regTimeout);
          reject(new Error('SIP সার্ভারে পৌঁছানো যাচ্ছে না'));
        }
      });

      ua.start();
    });
  }

  private placeSipInvite(
    options: SipOutboundStartOptions,
    initialMediaStream: MediaStream,
  ) {
    if (!this.ua || this.isDisposed) return;
    const targetUri = buildSipTargetUri(options.targetPhone, options.sip.sipServer);

    const session = this.ua.call(targetUri, {
      mediaStream: initialMediaStream,
      pcConfig: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      },
      rtcOfferConstraints: {
        offerToReceiveAudio: true,
        offerToReceiveVideo: false,
      },
    });

    this.rtcSession = session;
    this.callbacks.onPhaseChange('ringing');

    session.on('peerconnection', ({ peerconnection }) => {
      peerconnection.addEventListener('track', (evt) => {
        if (evt.track.kind !== 'audio') return;
        const stream =
          evt.streams && evt.streams[0]
            ? evt.streams[0]
            : new MediaStream([evt.track]);
        this.remoteStream = stream;

        if (options.remoteAudioElement) {
          options.remoteAudioElement.srcObject = stream;
          void options.remoteAudioElement.play().catch(() => undefined);
        }

        if (options.mode === 'ai' && this.setupComplete && !this.isSupervisorLive) {
          void this.startRemoteAudioCapture();
        }
      });
    });

    session.on('progress', () => {
      if (!this.isDisposed && !this.callConnectedAtMs) {
        this.callbacks.onPhaseChange('ringing');
      }
    });

    session.on('accepted', () => {
      if (this.isDisposed) return;
      if (!this.callConnectedAtMs) {
        this.callConnectedAtMs = Date.now();
      }

      if (options.mode === 'staff') {
        this.callbacks.onPhaseChange('connected_staff');
        this.startLevelLoop();
      } else {
        this.callbacks.onPhaseChange('connecting_ai');
        void this.startGeminiBridgeAfterAnswer();
      }
    });

    session.on('ended', () => {
      if (!this.isDisposed && !this.hasFinished) {
        this.finishCall('completed');
      }
    });

    session.on('failed', (evt) => {
      if (!this.isDisposed && !this.hasFinished) {
        const cause = typeof evt?.cause === 'string' ? evt.cause : undefined;
        const statusCode =
          evt?.message && 'status_code' in evt.message
            ? (evt.message as { status_code?: number }).status_code
            : undefined;
        const msg = mapSipFailureCauseToBangla(cause, statusCode);
        const recStatus = mapSipFailureToRecordStatus(cause, statusCode);
        this.finishCall(recStatus, msg);
      }
    });
  }

  private async startGeminiBridgeAfterAnswer() {
    if (!this.options || this.isDisposed || this.isSupervisorLive) return;
    const workerUrl = (this.options.workerUrl || '').trim().replace(/\/+$/, '');
    const widgetKey = (this.options.widgetKey || '').trim();

    if (!workerUrl || !widgetKey) {
      // Fallback safely to supervisor mic if worker/widget not configured
      await this.handoffToSupervisor('AI সংযোগ পাওয়া যায়নি — আপনি কথা বলুন');
      return;
    }

    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 14_000);
      let sessionData: WorkerSessionSuccess | WorkerSessionError;
      try {
        const res = await fetch(`${workerUrl}/v1/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ widgetKey }),
          signal: controller.signal,
        });
        sessionData = (await res.json()) as WorkerSessionSuccess | WorkerSessionError;
        if (!res.ok || !sessionData || !sessionData.ok) {
          const workerMsg =
            sessionData && 'message' in sessionData && sessionData.message
              ? sessionData.message
              : 'AI সেশন শুরু করা যায়নি';
          throw new Error(workerMsg);
        }
      } finally {
        window.clearTimeout(timer);
      }

      if (this.isDisposed || this.isSupervisorLive) return;
      this.workerSession = sessionData;
      this.callbacks.onAiSessionStarted?.(sessionData);

      await this.connectGeminiLiveWs(sessionData);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI সংযোগ ব্যর্থ হয়েছে';
      // Still on a live SIP call: immediately hand audio to supervising staff instead of dropping the customer!
      await this.handoffToSupervisor(`${msg} — কলটি আপনার কাছে দেওয়া হয়েছে`);
    }
  }

  private connectGeminiLiveWs(session: WorkerSessionSuccess): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const wsUrl = `${GEMINI_LIVE_WS_BASE}?access_token=${encodeURIComponent(session.token)}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      let settled = false;
      const modelPath = session.model.startsWith('models/')
        ? session.model
        : `models/${session.model}`;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('AI ভয়েস সার্ভারে সংযোগ হচ্ছে না'));
        }
      }, 14_000);

      ws.onopen = () => {
        if (this.isDisposed || this.isSupervisorLive) {
          ws.close();
          return;
        }
        if (!session.tokenConstrained) {
          const outboundPromptSuffix = this.buildOutboundPromptBlock();
          const fullSystemInstruction = [
            session.systemInstruction || '',
            outboundPromptSuffix,
          ]
            .filter(Boolean)
            .join('\n\n');

          ws.send(
            JSON.stringify({
              setup: {
                model: modelPath,
                generationConfig: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: {
                        voiceName: session.voice,
                      },
                    },
                  },
                },
                systemInstruction: {
                  parts: [{ text: fullSystemInstruction }],
                },
                tools: [
                  {
                    functionDeclarations: [
                      {
                        name: 'request_human_handoff',
                        description:
                          'Transfers the active outbound phone call to the supervising human staff member immediately when the customer asks for a person or requires human support.',
                        parameters: {
                          type: 'OBJECT',
                          properties: {
                            reason: {
                              type: 'STRING',
                              description: 'Short Bangla reason why human handoff is needed',
                            },
                          },
                          required: ['reason'],
                        },
                      },
                      ...(this.options?.campaignContext
                        ? [
                            {
                              name: 'record_outcome',
                              description:
                                'Records the final outcome of an outbound campaign or order confirmation call once the customer clearly confirms, cancels, asks for callback later, or says wrong number.',
                              parameters: {
                                type: 'OBJECT',
                                properties: {
                                  outcome: {
                                    type: 'STRING',
                                    description:
                                      'Must be one of: confirmed, cancelled, callback, failed',
                                  },
                                  note: {
                                    type: 'STRING',
                                    description:
                                      'Short Bangla note such as cancel reason, callback preference, or wrong-person explanation',
                                  },
                                  callbackTime: {
                                    type: 'STRING',
                                    description:
                                      'If outcome is callback, preferred callback time in Bangla/digits',
                                  },
                                },
                                required: ['outcome'],
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                ],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
              },
            }),
          );
        } else {
          this.setupFallbackTimer = window.setTimeout(() => {
            if (!this.setupComplete && this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(JSON.stringify({ setup: { model: modelPath } }));
            }
          }, 1500);
        }
      };

      ws.onmessage = async (event) => {
        if (this.isDisposed || this.isSupervisorLive) return;
        let rawText = '';
        try {
          if (typeof event.data === 'string') rawText = event.data;
          else if (event.data instanceof ArrayBuffer)
            rawText = new TextDecoder('utf-8').decode(event.data);
          else if (event.data instanceof Blob) rawText = await event.data.text();
          else return;

          const msg = JSON.parse(rawText) as Record<string, unknown>;
          this.handleGeminiMessage(msg, () => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timeout);
              resolve();
            }
          });
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(new Error('AI ভয়েস সংযোগ ব্যর্থ হয়েছে'));
        }
      };

      ws.onclose = () => {
        window.clearTimeout(timeout);
        if (!settled) {
          settled = true;
          reject(new Error('AI ভয়েস সংযোগ বিচ্ছিন্ন হয়েছে'));
        }
      };
    });
  }

  private buildOutboundPromptBlock(): string {
    const purpose = this.options?.callPurpose?.trim() || 'কাস্টমারের সাথে কথা বলা';
    const customer = this.options?.customerName?.trim() || '';
    const extra = this.options?.extraInstruction?.trim() || '';
    const ctx = this.options?.campaignContext;
    const shouldGreetByName = Boolean(ctx) || Boolean(this.options?.useCustomerNameInGreeting);

    const lines = [
      'আউটবাউন্ড ফোন কল নির্দেশনা:',
      shouldGreetByName && customer
        ? `- এটি একটি আউটগোয়িং ফোন কল। আপনি ${customer}-কে কল করেছেন। সালাম দিয়ে নামটি উল্লেখ করে আন্তরিকভাবে কথা শুরু করুন।`
        : '- এটি একটি আউটগোয়িং ফোন কল। আপনি কাস্টমারকে কল করেছেন।',
      ctx?.businessName ? `- আপনার ব্যবসার নাম: ${ctx.businessName}` : '',
      `- কলের উদ্দেশ্য: ${purpose}`,
      ctx?.orderId ? `- অর্ডার আইডি: ${ctx.orderId}` : '',
      typeof ctx?.amount === 'number' && ctx.amount > 0
        ? `- মোট অর্ডার মূল্য: ${ctx.amount} টাকা`
        : '',
      extra ? `- মালিকের নির্দেশনা: ${extra}` : '',
      '- গুরুত্বপূর্ণ নিয়ম: শুধুমাত্র এখানে দেওয়া অর্ডার তথ্য ও আপনার ব্যবসার জ্ঞানভাণ্ডারের সত্য তথ্য বলুন। কখনোই পণ্যের দাম, ডেলিভারি সময় বা অন্য কোনো তথ্য নিজের মন থেকে বানিয়ে বলবেন না।',
      '- কাস্টমার ফোন ধরার সাথে সাথে সালাম দিয়ে আপনার ও ব্যবসার নাম বলুন এবং কলের উদ্দেশ্য জানান।',
      ctx
        ? '- অর্ডার কনফার্মেশন হলে স্পষ্টভাবে জিজ্ঞাসা করুন: "অর্ডারটি কনফার্ম করবো?"। কাস্টমার হ্যাঁ বললে record_outcome(outcome="confirmed") কল করুন; বাতিল চাইলে ভদ্রভাবে কারণ জেনে record_outcome(outcome="cancelled", note="...") কল করুন; পরে কল করতে বললে সময় জেনে record_outcome(outcome="callback", callbackTime="...", note="...") কল করুন; ভুল নাম্বার/ভুল মানুষ হলে দুঃখ প্রকাশ করে record_outcome(outcome="failed", note="ভুল নাম্বার") কল করুন। (টুল না থাকলে উত্তরের শেষে গোপন ট্যাগ [OUTCOME:confirmed] / [OUTCOME:cancelled] / [OUTCOME:callback] / [OUTCOME:failed] লিখুন)।'
        : '',
      '- কাস্টমার যদি মানুষের/প্রতিনিধির সাথে কথা বলতে চান বা অর্ডার/সমস্যা মানুষের সাহায্যের প্রয়োজন হয়, তবে request_human_handoff ফাংশন কল করুন এবং বলুন "আমি এখনই আমাদের প্রতিনিধির কাছে কলটি দিচ্ছি"।',
    ];

    return lines.filter(Boolean).join('\n');
  }

  private handleGeminiMessage(msg: Record<string, unknown>, onSetupDone: () => void) {
    if ('setupComplete' in msg) {
      if (!this.setupComplete) {
        this.setupComplete = true;
        this.aiStartedAtMs = Date.now();
        if (this.setupFallbackTimer !== null) {
          window.clearTimeout(this.setupFallbackTimer);
          this.setupFallbackTimer = null;
        }
        this.callbacks.onPhaseChange('connected_ai');
        this.startLevelLoop();
        void this.startRemoteAudioCapture();

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(
            JSON.stringify({
              clientContent: {
                turns: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: `কাস্টমার ফোন রিসিভ করেছেন। এখন শুরু করুন।\n${this.buildOutboundPromptBlock()}`,
                      },
                    ],
                  },
                ],
                turnComplete: true,
              },
            }),
          );
        }
        onSetupDone();
      }
      return;
    }

    // Handle function toolCall (e.g. request_human_handoff)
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
      for (const call of toolCall.functionCalls) {
        if (call.name === 'record_outcome') {
          const rawOutcome =
            typeof call.args?.outcome === 'string'
              ? call.args.outcome.trim().toLowerCase()
              : '';
          const validOutcome: CampaignOutcomeValue =
            rawOutcome === 'confirmed' ||
            rawOutcome === 'cancelled' ||
            rawOutcome === 'callback' ||
            rawOutcome === 'failed'
              ? rawOutcome
              : 'confirmed';

          const note =
            typeof call.args?.note === 'string' && call.args.note.trim()
              ? call.args.note.trim().slice(0, 400)
              : undefined;
          const callbackTime =
            typeof call.args?.callbackTime === 'string' && call.args.callbackTime.trim()
              ? call.args.callbackTime.trim().slice(0, 120)
              : undefined;

          this.recordedOutcome = {
            outcome: validOutcome,
            ...(note ? { note } : {}),
            ...(callbackTime ? { callbackTime } : {}),
          };
          this.callbacks.onOutcomeRecorded?.(this.recordedOutcome);

          if (this.ws && this.ws.readyState === WebSocket.OPEN && call.id) {
            this.ws.send(
              JSON.stringify({
                toolResponse: {
                  functionResponses: [
                    {
                      id: call.id,
                      name: call.name,
                      response: { ok: true, recorded: true, outcome: validOutcome },
                    },
                  ],
                },
              }),
            );
          }
          continue;
        }

        if (call.name === 'request_human_handoff') {
          const reason =
            typeof call.args?.reason === 'string' && call.args.reason.trim()
              ? call.args.reason.trim()
              : 'AI কাস্টমারকে আপনার সাথে যুক্ত করেছে';

          if (this.ws && this.ws.readyState === WebSocket.OPEN && call.id) {
            this.ws.send(
              JSON.stringify({
                toolResponse: {
                  functionResponses: [
                    {
                      id: call.id,
                      name: call.name,
                      response: { ok: true, transferredToSupervisor: true },
                    },
                  ],
                },
              }),
            );
          }

          window.setTimeout(() => {
            if (!this.isDisposed && !this.isSupervisorLive) {
              void this.handoffToSupervisor(reason);
            }
          }, 900);
          return;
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

    if (serverContent.interrupted === true) {
      this.stopAiPlaybackImmediately();
      this.activeTurnSpeaker = null;
    }

    if (serverContent.inputTranscription?.text) {
      this.appendTranscript('customer', serverContent.inputTranscription.text);
    }

    if (serverContent.outputTranscription?.text) {
      const text = serverContent.outputTranscription.text;
      this.appendTranscript('ai', text);
      if (text.includes('[HANDOFF]') && !this.isSupervisorLive) {
        void this.handoffToSupervisor('AI কাস্টমারকে আপনার সাথে যুক্ত করেছে');
      }
    }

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
          this.enqueueAiAudio(inline.data, parsePcmSampleRate(inline.mimeType));
        }
      }
    }

    if (serverContent.turnComplete) {
      this.activeTurnSpeaker = null;
    }
  }

  private async startRemoteAudioCapture() {
    if (!this.remoteStream || this.isDisposed || this.isSupervisorLive || this.captureCtx) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      this.captureCtx = new AudioCtx({ sampleRate: 16000 });
    } catch {
      this.captureCtx = new AudioCtx();
    }
    if (this.captureCtx.state === 'suspended') {
      await this.captureCtx.resume().catch(() => undefined);
    }

    const inputRate = this.captureCtx.sampleRate;
    const source = this.captureCtx.createMediaStreamSource(this.remoteStream);
    this.remoteSource = source;

    const handleFrame = (floatFrame: Float32Array) => {
      if (this.isDisposed || this.isSupervisorLive || !this.setupComplete) return;
      let sum = 0;
      for (let i = 0; i < floatFrame.length; i++) {
        sum += floatFrame[i] * floatFrame[i];
      }
      this.latestCustomerLevel = Math.min(1, Math.sqrt(sum / Math.max(1, floatFrame.length)) * 4);

      const downsampled = downsampleFloat32(floatFrame, inputRate, 16000);
      this.pcmPendingChunks.push(downsampled);
      this.pcmPendingSamples += downsampled.length;

      if (this.pcmPendingSamples >= 1600) {
        const merged = new Float32Array(this.pcmPendingSamples);
        let offset = 0;
        for (const c of this.pcmPendingChunks) {
          merged.set(c, offset);
          offset += c.length;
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

        const worklet = new AudioWorkletNode(this.captureCtx, 'xona-sip-pcm-capture');
        worklet.port.onmessage = (evt) => {
          if (evt.data instanceof Float32Array) handleFrame(evt.data);
        };
        source.connect(worklet);
        this.workletNode = worklet;
        return;
      } catch {
        // fallback below
      }
    }

    const scriptNode = this.captureCtx.createScriptProcessor(2048, 1, 1);
    scriptNode.onaudioprocess = (event) => {
      const ch = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(ch.length);
      copy.set(ch);
      handleFrame(copy);
    };
    source.connect(scriptNode);
    scriptNode.connect(this.captureCtx.destination);
    this.scriptNode = scriptNode;
  }

  private enqueueAiAudio(base64Data: string, sampleRate: number) {
    if (!this.bridgeCtx || !this.playbackAnalyser || this.isDisposed || this.isSupervisorLive) {
      return;
    }

    if (this.bridgeCtx.state === 'suspended') {
      void this.bridgeCtx.resume().catch(() => undefined);
    }

    const floats = base64Pcm16ToFloat32(base64Data);
    if (floats.length === 0) return;

    const buffer = this.bridgeCtx.createBuffer(1, floats.length, sampleRate);
    buffer.copyToChannel(floats, 0);

    const src = this.bridgeCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.playbackAnalyser);

    const now = this.bridgeCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };

    try {
      src.start(startAt);
    } catch {
      this.activeSources.delete(src);
    }
  }

  private stopAiPlaybackImmediately() {
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
  }

  /**
   * Seamlessly switches the active SIP RTP outbound audio track from AI to the supervising
   * staff member's microphone in the browser (zero ring-group delay).
   */
  public async handoffToSupervisor(reason = 'আপনি কলটির দায়িত্ব নিয়েছেন'): Promise<void> {
    if (this.isDisposed || this.isSupervisorLive) return;
    this.isSupervisorLive = true;

    // 1. Capture AI active duration & close Gemini Live session cleanly
    this.aiDurationSaved = this.aiStartedAtMs
      ? Math.max(1, Math.round((Date.now() - this.aiStartedAtMs) / 1000))
      : 0;
    await this.closeGeminiAndSendEnd();

    // 2. Replace SIP peerconnection outbound audio track with supervising staff mic track
    const micTrack = this.micStream?.getAudioTracks()[0] ?? null;
    const pc = this.rtcSession?.connection;
    if (pc && micTrack) {
      micTrack.enabled = !this.isMuted;
      const senders = pc.getSenders();
      const audioSender = senders.find((s) => s.track?.kind === 'audio');
      if (audioSender) {
        try {
          await audioSender.replaceTrack(micTrack);
        } catch (err) {
          console.warn('Could not swap RTP track to supervisor mic:', err);
        }
      }
    }

    this.callbacks.onHandoffTriggered?.(reason);
    this.callbacks.onPhaseChange('supervisor_takeover', reason);
  }

  private appendTranscript(speaker: 'customer' | 'ai', fragment: string) {
    if (speaker === 'ai') {
      const outcomeMatch = fragment.match(
        /\[OUTCOME:(confirmed|cancelled|callback|failed)(?:\|note=([^\]]+))?\]/i,
      );
      if (outcomeMatch && !this.recordedOutcome) {
        const parsedOutcome = outcomeMatch[1].toLowerCase() as CampaignOutcomeValue;
        const parsedNote = outcomeMatch[2]?.trim();
        this.recordedOutcome = {
          outcome: parsedOutcome,
          ...(parsedNote ? { note: parsedNote.slice(0, 400) } : {}),
        };
        this.callbacks.onOutcomeRecorded?.(this.recordedOutcome);
      }
    }

    const cleaned = fragment
      .replace(/\[HANDOFF\]/g, '')
      .replace(/\[OUTCOME:[^\]]+\]/gi, '')
      .replace(/\s+/g, ' ');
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
        id: `sip_turn_${this.turnSeq}`,
        speaker,
        text: cleaned.trim(),
      });
      this.activeTurnSpeaker = speaker;
    }

    this.callbacks.onTranscriptUpdate(
      this.transcriptEntries.map((entry) => ({ ...entry })),
    );
  }

  public getFormattedTranscript(): string {
    return this.transcriptEntries
      .map((entry) => `${entry.speaker === 'customer' ? 'কাস্টমার' : 'AI'}: ${entry.text}`)
      .join('\n');
  }

  private startLevelLoop() {
    if (this.levelRafId !== null) return;
    const freqData = new Uint8Array(128);

    const tick = () => {
      if (this.isDisposed) return;
      let aiLevel = 0;
      if (this.playbackAnalyser && this.activeSources.size > 0 && !this.isSupervisorLive) {
        this.playbackAnalyser.getByteTimeDomainData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) {
          const v = (freqData[i] - 128) / 128;
          sum += v * v;
        }
        aiLevel = Math.min(1, Math.sqrt(sum / freqData.length) * 3.8);
      }

      this.callbacks.onAudioLevels({
        customer: this.latestCustomerLevel,
        ai: aiLevel,
      });

      this.levelRafId = window.requestAnimationFrame(tick);
    };

    this.levelRafId = window.requestAnimationFrame(tick);
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (this.micStream) {
      for (const t of this.micStream.getAudioTracks()) {
        t.enabled = !muted;
      }
    }
    if (this.rtcSession && this.isSupervisorLive) {
      try {
        if (muted) this.rtcSession.mute({ audio: true });
        else this.rtcSession.unmute({ audio: true });
      } catch {
        // ignore if unsupported mid-state
      }
    }
  }

  public sendDtmf(tone: string) {
    if (!this.rtcSession || !this.rtcSession.isEstablished()) return;
    try {
      this.rtcSession.sendDTMF(tone);
    } catch {
      // ignore if SIP DTMF unavailable in current state
    }
  }

  public toggleHold(): Promise<{ ok: boolean; held: boolean; message?: string }> {
    return new Promise((resolve) => {
      if (!this.rtcSession || !this.rtcSession.isEstablished()) {
        resolve({
          ok: false,
          held: this.isOnHold,
          message: 'কল সংযুক্ত হলে হোল্ড ব্যবহার করা যাবে',
        });
        return;
      }

      const nextHold = !this.isOnHold;
      try {
        const started = nextHold
          ? this.rtcSession.hold({ useUpdate: false }, () => {
              this.isOnHold = true;
              resolve({ ok: true, held: true });
            })
          : this.rtcSession.unhold({ useUpdate: false }, () => {
              this.isOnHold = false;
              resolve({ ok: true, held: false });
            });

        if (!started) {
          resolve({
            ok: false,
            held: this.isOnHold,
            message: 'এই প্রোভাইডার বা কল অবস্থায় হোল্ড সাপোর্ট করছে না',
          });
        }
      } catch {
        resolve({
          ok: false,
          held: this.isOnHold,
          message: 'হোল্ড পরিবর্তন করা যায়নি',
        });
      }
    });
  }

  private async closeGeminiAndSendEnd(): Promise<void> {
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
    if (this.remoteSource) {
      try {
        this.remoteSource.disconnect();
      } catch {
        // ignore
      }
      this.remoteSource = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close().catch(() => undefined);
      this.captureCtx = null;
    }
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Gemini stream closed');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const workerUrl = (this.options?.workerUrl || '').trim().replace(/\/+$/, '');
    if (this.hasSentWorkerEnd || !this.workerSession || !workerUrl) {
      return;
    }
    this.hasSentWorkerEnd = true;

    const aiSeconds =
      this.aiDurationSaved > 0
        ? this.aiDurationSaved
        : this.aiStartedAtMs
          ? Math.max(0, Math.round((Date.now() - this.aiStartedAtMs) / 1000))
          : 0;

    try {
      const res = await fetch(`${workerUrl}/v1/session/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionReceipt: this.workerSession.sessionReceipt,
          durationSeconds: aiSeconds,
          transcript: this.getFormattedTranscript(),
        }),
        keepalive: true,
      });
      this.endWorkerResponse = (await res.json()) as WorkerEndResponse;
    } catch {
      this.endWorkerResponse = null;
    }
  }

  public async hangup(): Promise<void> {
    if (this.hasFinished) return;
    this.callbacks.onPhaseChange('ending');

    if (this.rtcSession && !this.rtcSession.isEnded()) {
      try {
        this.rtcSession.terminate();
      } catch {
        // ignore
      }
    }

    await this.finishCall('completed');
  }

  private failImmediate(message: string) {
    this.cleanupAll();
    this.callbacks.onPhaseChange('error', message);
    this.callbacks.onFinished({
      status: 'failed',
      durationSeconds: 0,
      aiDurationSeconds: 0,
      transcript: '',
      workerSessionId: null,
      workerEndResponse: null,
      recordedOutcome: this.recordedOutcome,
      reasonMessage: message,
    });
  }

  private async finishCall(
    status: 'completed' | 'no-answer' | 'busy' | 'failed',
    reasonMessage?: string,
  ) {
    if (this.hasFinished) return;
    this.hasFinished = true;
    this.isDisposed = true;

    const totalDurationSeconds = this.callConnectedAtMs
      ? Math.max(1, Math.round((Date.now() - this.callConnectedAtMs) / 1000))
      : 0;

    if (this.aiStartedAtMs && this.aiDurationSaved === 0) {
      this.aiDurationSaved = Math.max(1, Math.round((Date.now() - this.aiStartedAtMs) / 1000));
    }

    await this.closeGeminiAndSendEnd();
    const transcript = this.getFormattedTranscript();
    const workerSessionId = this.workerSession?.sessionId ?? null;
    const workerEndResponse = this.endWorkerResponse;
    const recordedOutcome = this.recordedOutcome;

    this.cleanupAll();

    if (status === 'failed' || (status === 'busy' && totalDurationSeconds === 0) || (status === 'no-answer' && totalDurationSeconds === 0)) {
      this.callbacks.onPhaseChange(
        status === 'failed' ? 'error' : 'ended',
        reasonMessage,
      );
    } else {
      this.callbacks.onPhaseChange('ended', reasonMessage);
    }

    this.callbacks.onFinished({
      status,
      durationSeconds: totalDurationSeconds,
      aiDurationSeconds: this.aiDurationSaved,
      transcript,
      workerSessionId,
      workerEndResponse,
      recordedOutcome,
      reasonMessage,
    });
  }

  private cleanupAll() {
    if (this.setupFallbackTimer !== null) {
      window.clearTimeout(this.setupFallbackTimer);
      this.setupFallbackTimer = null;
    }
    if (this.levelRafId !== null) {
      window.cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }

    if (this.rtcSession) {
      try {
        if (!this.rtcSession.isEnded()) {
          this.rtcSession.terminate();
        }
      } catch {
        // ignore
      }
      this.rtcSession = null;
    }

    if (this.ua) {
      try {
        this.ua.stop();
      } catch {
        // ignore
      }
      this.ua = null;
    }

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }

    if (this.options?.remoteAudioElement) {
      this.options.remoteAudioElement.srcObject = null;
    }
    this.remoteStream = null;

    if (this.bridgeCtx) {
      void this.bridgeCtx.close().catch(() => undefined);
      this.bridgeCtx = null;
    }
    this.sipOutboundDest = null;
    this.playbackAnalyser = null;
  }

  public disposeImmediately() {
    this.isDisposed = true;
    const workerUrl = (this.options?.workerUrl || '').trim().replace(/\/+$/, '');
    if (!this.hasSentWorkerEnd && this.workerSession && workerUrl) {
      this.hasSentWorkerEnd = true;
      const aiSeconds = this.aiStartedAtMs
        ? Math.max(0, Math.round((Date.now() - this.aiStartedAtMs) / 1000))
        : 0;
      const bodyStr = JSON.stringify({
        sessionReceipt: this.workerSession.sessionReceipt,
        durationSeconds: aiSeconds,
        transcript: this.getFormattedTranscript(),
      });
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          navigator.sendBeacon(
            `${workerUrl}/v1/session/end`,
            new Blob([bodyStr], { type: 'application/json' }),
          );
        } catch {
          // ignore
        }
      }
    }
    this.cleanupAll();
  }
}
