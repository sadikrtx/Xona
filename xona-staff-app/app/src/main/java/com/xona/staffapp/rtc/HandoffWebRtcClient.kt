package com.xona.staffapp.rtc

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import com.xona.staffapp.data.VoiceConnectionState
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpSender
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * Real two-way Android WebRTC voice engine matching Xona web `IncomingCallOverlay.tsx`:
 * - Uses STUN `stun:stun.l.google.com:19302`
 * - Accepts `customerOffer` JSON (`{ type: "offer", sdp: "..." }`)
 * - Generates SDP answer JSON (`{ type: "answer", sdp: "..." }`) -> Firestore `staffAnswer`
 * - Trickles ICE candidates JSON (`{ candidate, sdpMid, sdpMLineIndex }`) -> Firestore `staffIce`
 * - Supports microphone mute, speakerphone routing, DTMF tones, and honest reconnect states.
 */
class HandoffWebRtcClient(
    private val context: Context,
    private val onStateChange: (VoiceConnectionState) -> Unit,
    private val onLocalAnswer: (String) -> Unit,
    private val onLocalIce: (String) -> Unit
) {
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    private var factory: PeerConnectionFactory? = null
    private var audioDeviceModule: JavaAudioDeviceModule? = null
    private var peerConnection: PeerConnection? = null
    private var audioSource: AudioSource? = null
    private var localAudioTrack: AudioTrack? = null
    private var localAudioSender: RtpSender? = null
    private var toneGenerator: ToneGenerator? = null

    private val appliedCustomerIce = HashSet<String>()
    private val queuedCustomerIce = ArrayList<IceCandidate>()
    private var remoteDescriptionSet = false
    private var isMuted = false
    private var isSpeaker = false
    private var closed = false

    fun start() {
        if (closed) return
        onStateChange(VoiceConnectionState.REQUESTING_MIC)

        try {
            configureAudioForCall(speaker = false)

            val initOptions = PeerConnectionFactory.InitializationOptions.builder(context.applicationContext)
                .setEnableInternalTracer(false)
                .createInitializationOptions()
            PeerConnectionFactory.initialize(initOptions)

            val adm = JavaAudioDeviceModule.builder(context.applicationContext)
                .setUseHardwareAcousticEchoCanceler(true)
                .setUseHardwareNoiseSuppressor(true)
                .createAudioDeviceModule()
            audioDeviceModule = adm

            val pcf = PeerConnectionFactory.builder()
                .setAudioDeviceModule(adm)
                .createPeerConnectionFactory()
            factory = pcf

            val audioConstraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
            }

            val src = pcf.createAudioSource(audioConstraints)
            audioSource = src
            val track = pcf.createAudioTrack("xona_staff_audio_0", src)
            track.setEnabled(!isMuted)
            localAudioTrack = track

            val iceServers = listOf(
                PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer()
            )
            val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
                sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
                continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            }

            val pc = pcf.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
                override fun onSignalingChange(newState: PeerConnection.SignalingState?) = Unit

                override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                    if (closed) return
                    when (newState) {
                        PeerConnection.IceConnectionState.CONNECTED,
                        PeerConnection.IceConnectionState.COMPLETED -> onStateChange(VoiceConnectionState.CONNECTED)
                        PeerConnection.IceConnectionState.DISCONNECTED -> onStateChange(VoiceConnectionState.RECONNECTING)
                        PeerConnection.IceConnectionState.FAILED -> onStateChange(VoiceConnectionState.FAILED)
                        else -> Unit
                    }
                }

                override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
                override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) = Unit

                override fun onIceCandidate(candidate: IceCandidate?) {
                    if (closed || candidate == null) return
                    val json = JSONObject()
                        .put("candidate", candidate.sdp)
                        .put("sdpMid", candidate.sdpMid)
                        .put("sdpMLineIndex", candidate.sdpMLineIndex)
                        .toString()
                    onLocalIce(json)
                }

                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit
                override fun onAddStream(stream: MediaStream?) = Unit
                override fun onRemoveStream(stream: MediaStream?) = Unit
                override fun onDataChannel(dc: DataChannel?) = Unit
                override fun onRenegotiationNeeded() = Unit
                override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {
                    receiver?.track()?.setEnabled(true)
                }
            })

            if (pc == null) {
                onStateChange(VoiceConnectionState.FAILED)
                return
            }

            peerConnection = pc
            localAudioSender = pc.addTrack(track, listOf("xona_staff_stream"))
            onStateChange(VoiceConnectionState.WAITING_OFFER)
        } catch (_: Exception) {
            onStateChange(VoiceConnectionState.FAILED)
        }
    }

    fun applyCustomerOfferJson(offerJson: String) {
        if (closed || remoteDescriptionSet) return
        val pc = peerConnection ?: return

        val parsed = runCatching { JSONObject(offerJson) }.getOrNull() ?: return
        val sdp = parsed.optString("sdp").takeIf { it.isNotBlank() } ?: return
        val remoteDesc = SessionDescription(SessionDescription.Type.OFFER, sdp)

        onStateChange(VoiceConnectionState.CONNECTING)
        pc.setRemoteDescription(object : SimpleSdpObserver() {
            override fun onSetSuccess() {
                if (closed) return
                remoteDescriptionSet = true
                synchronized(queuedCustomerIce) {
                    for (cand in queuedCustomerIce) {
                        pc.addIceCandidate(cand)
                    }
                    queuedCustomerIce.clear()
                }
                createAndSendAnswer(pc)
            }

            override fun onSetFailure(error: String?) {
                if (!closed) onStateChange(VoiceConnectionState.FAILED)
            }
        }, remoteDesc)
    }

    private fun createAndSendAnswer(pc: PeerConnection) {
        val constraints = MediaConstraints().apply {
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
            mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "false"))
        }
        pc.createAnswer(object : SimpleSdpObserver() {
            override fun onCreateSuccess(desc: SessionDescription?) {
                if (closed || desc == null) return
                pc.setLocalDescription(object : SimpleSdpObserver() {
                    override fun onSetSuccess() {
                        if (closed) return
                        val json = JSONObject()
                            .put("type", "answer")
                            .put("sdp", desc.description)
                            .toString()
                        onLocalAnswer(json)
                    }

                    override fun onSetFailure(error: String?) {
                        if (!closed) onStateChange(VoiceConnectionState.FAILED)
                    }
                }, desc)
            }

            override fun onCreateFailure(error: String?) {
                if (!closed) onStateChange(VoiceConnectionState.FAILED)
            }
        }, constraints)
    }

    fun applyCustomerIceList(candidates: List<String>) {
        if (closed) return
        val pc = peerConnection ?: return
        for (raw in candidates) {
            if (raw.isBlank() || !appliedCustomerIce.add(raw)) continue
            val obj = runCatching { JSONObject(raw) }.getOrNull() ?: continue
            val candSdp = obj.optString("candidate").takeIf { it.isNotBlank() } ?: continue
            val sdpMid = obj.optString("sdpMid", "0")
            val sdpMLineIndex = obj.optInt("sdpMLineIndex", 0)
            val ice = IceCandidate(sdpMid, sdpMLineIndex, candSdp)
            if (remoteDescriptionSet) {
                pc.addIceCandidate(ice)
            } else {
                synchronized(queuedCustomerIce) {
                    queuedCustomerIce.add(ice)
                }
            }
        }
    }

    fun setMuted(muted: Boolean) {
        isMuted = muted
        localAudioTrack?.setEnabled(!muted)
    }

    fun setSpeakerphone(speaker: Boolean) {
        isSpeaker = speaker
        configureAudioForCall(speaker = speaker)
    }

    fun sendDtmf(digit: Char) {
        runCatching {
            localAudioSender?.dtmf()?.insertDtmf(digit.toString(), 160, 70)
        }
        runCatching {
            val tone = when (digit) {
                '0' -> ToneGenerator.TONE_DTMF_0
                '1' -> ToneGenerator.TONE_DTMF_1
                '2' -> ToneGenerator.TONE_DTMF_2
                '3' -> ToneGenerator.TONE_DTMF_3
                '4' -> ToneGenerator.TONE_DTMF_4
                '5' -> ToneGenerator.TONE_DTMF_5
                '6' -> ToneGenerator.TONE_DTMF_6
                '7' -> ToneGenerator.TONE_DTMF_7
                '8' -> ToneGenerator.TONE_DTMF_8
                '9' -> ToneGenerator.TONE_DTMF_9
                '*' -> ToneGenerator.TONE_DTMF_S
                '#' -> ToneGenerator.TONE_DTMF_P
                else -> return
            }
            if (toneGenerator == null) {
                toneGenerator = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70)
            }
            toneGenerator?.startTone(tone, 140)
        }
    }

    private fun configureAudioForCall(speaker: Boolean) {
        runCatching {
            audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val targetType = if (speaker) {
                    AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                } else {
                    AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
                val device = audioManager.availableCommunicationDevices
                    .firstOrNull { it.type == targetType }
                if (device != null) {
                    audioManager.setCommunicationDevice(device)
                }
            } else {
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = speaker
            }
        }
    }

    fun stop() {
        if (closed) return
        closed = true
        runCatching { toneGenerator?.release() }
        toneGenerator = null

        runCatching { peerConnection?.close() }
        runCatching { peerConnection?.dispose() }
        peerConnection = null

        runCatching { localAudioTrack?.dispose() }
        localAudioTrack = null
        localAudioSender = null

        runCatching { audioSource?.dispose() }
        audioSource = null

        runCatching { audioDeviceModule?.release() }
        audioDeviceModule = null

        runCatching { factory?.dispose() }
        factory = null

        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audioManager.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                audioManager.isSpeakerphoneOn = false
            }
            audioManager.mode = AudioManager.MODE_NORMAL
        }
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription?) = Unit
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = Unit
        override fun onSetFailure(error: String?) = Unit
    }
}
