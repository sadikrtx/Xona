package com.xona.staffapp.ui

import android.Manifest
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CallEnd
import androidx.compose.material.icons.rounded.PhoneInTalk
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.xona.staffapp.data.FirebaseAuthRestClient
import com.xona.staffapp.data.FirestoreStaffClient
import com.xona.staffapp.data.FirstAnswerResult
import com.xona.staffapp.data.IncomingHandoffCall
import com.xona.staffapp.data.SecureAuthStore
import com.xona.staffapp.data.StaffAvailability
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.data.VoiceConnectionState
import com.xona.staffapp.rtc.HandoffWebRtcClient
import com.xona.staffapp.service.RingtoneVibrationPlayer
import com.xona.staffapp.service.StaffPresenceService
import com.xona.staffapp.service.StaffRuntimeBus
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaCoral
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaEmerald
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaStaffTheme
import com.xona.staffapp.ui.theme.XonaSurface
import com.xona.staffapp.ui.theme.XonaTeal
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Full-screen lock-screen capable incoming handoff ring & live WebRTC talk stage.
 * - Shows caller number, AI summary, and transfer reason BEFORE answering
 * - Runs the exact same atomic Firestore first-answer transaction lock as web staff
 * - Stops ringing immediately and shows "কলটি {name} ধরেছেন" if another web/app staff won first
 */
class IncomingCallActivity : ComponentActivity() {

    private lateinit var ringPlayer: RingtoneVibrationPlayer
    private lateinit var store: SecureAuthStore
    private val authClient = FirebaseAuthRestClient()
    private val firestore = FirestoreStaffClient()
    private var webRtcClient: HandoffWebRtcClient? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }

        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching { km?.requestDismissKeyguard(this, null) }
        }

        store = SecureAuthStore(applicationContext)
        ringPlayer = RingtoneVibrationPlayer(applicationContext)

        setContent {
            XonaStaffTheme {
                IncomingOrActiveStage()
            }
        }
    }

    @Composable
    private fun IncomingOrActiveStage() {
        val runtime by StaffRuntimeBus.state.collectAsState()
        val scope = rememberCoroutineScope()

        var answering by remember { mutableStateOf(false) }
        var lostMessage by remember { mutableStateOf<String?>(runtime.lostToBanner) }
        var voiceState by remember { mutableStateOf(VoiceConnectionState.IDLE) }
        var micMuted by remember { mutableStateOf(false) }
        var speakerOn by remember { mutableStateOf(false) }
        var fallbackTicketCreated by remember { mutableStateOf(false) }
        var showMicDisclosure by remember { mutableStateOf(false) }
        var pendingAnswerCall by remember { mutableStateOf<IncomingHandoffCall?>(null) }

        val ringingCall = runtime.ringingCall
        val activeCall = runtime.activeCall

        fun cancelNotification() {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(StaffPresenceService.NOTIF_ID_INCOMING)
        }

        fun executeAnswer(call: IncomingHandoffCall) {
            if (answering) return
            answering = true
            ringPlayer.stop()
            cancelNotification()

            scope.launch {
                val session = firestore.ensureFreshToken(store, authClient)
                if (session == null) {
                    answering = false
                    finish()
                    return@launch
                }

                when (val result = firestore.answerIncomingCallTx(session, call.callId)) {
                    is FirstAnswerResult.Won -> {
                        store.updateAvailability(StaffAvailability.BUSY)
                        StaffRuntimeBus.update {
                            it.copy(
                                session = session.copy(availability = StaffAvailability.BUSY),
                                ringingCall = null,
                                activeCall = result.call,
                                lostToBanner = null
                            )
                        }
                        answering = false
                    }
                    is FirstAnswerResult.LostToOther -> {
                        lostMessage = "কলটি ${result.winnerName} ধরেছেন"
                        StaffRuntimeBus.update {
                            it.copy(ringingCall = null, lostToBanner = lostMessage)
                        }
                        answering = false
                        delay(2600L)
                        finish()
                    }
                    is FirstAnswerResult.AlreadyEndedOrMissed -> {
                        lostMessage = "কলটি ইতিমধ্যেই শেষ বা মিস হয়েছে"
                        StaffRuntimeBus.update { it.copy(ringingCall = null) }
                        answering = false
                        delay(1800L)
                        finish()
                    }
                    is FirstAnswerResult.Error -> {
                        lostMessage = result.messageBn
                        answering = false
                    }
                }
            }
        }

        val micPermissionLauncher = rememberLauncherForActivityResult(
            ActivityResultContracts.RequestPermission()
        ) { granted ->
            val target = pendingAnswerCall
            pendingAnswerCall = null
            if (granted && target != null) {
                executeAnswer(target)
            } else {
                lostMessage = "মাইক্রোফোনের অনুমতি ছাড়া কথা বলা যাবে না — কলটি অন্য স্টাফের জন্য ছেড়ে দেওয়া হয়েছে।"
            }
        }

        fun requestAnswerWithMicCheck(call: IncomingHandoffCall) {
            val hasMic = ContextCompat.checkSelfPermission(
                this@IncomingCallActivity,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (hasMic) {
                executeAnswer(call)
            } else {
                pendingAnswerCall = call
                showMicDisclosure = true
            }
        }

        // Start/stop ringtone + vibration automatically while ringing
        LaunchedEffect(ringingCall?.callId, activeCall?.callId) {
            if (ringingCall != null && activeCall == null) {
                ringPlayer.start(store.getRingtoneUri(), store.isVibrationEnabled())
            } else {
                ringPlayer.stop()
            }
        }

        // Hook Android Telecom ConnectionService answer/reject callbacks
        DisposableEffect(ringingCall?.callId) {
            StaffRuntimeBus.onSystemAnswer = { callId ->
                if (ringingCall != null && ringingCall.callId == callId) {
                    requestAnswerWithMicCheck(ringingCall)
                }
            }
            StaffRuntimeBus.onSystemReject = { callId ->
                if (ringingCall != null && ringingCall.callId == callId) {
                    ringPlayer.stop()
                    cancelNotification()
                    scope.launch {
                        val s = firestore.ensureFreshToken(store, authClient)
                        if (s != null) firestore.declineIncomingCall(s, ringingCall.callId)
                        StaffRuntimeBus.update { it.copy(ringingCall = null) }
                        finish()
                    }
                }
            }
            onDispose {
                StaffRuntimeBus.onSystemAnswer = null
                StaffRuntimeBus.onSystemReject = null
            }
        }

        // Handle losing the lock from another device while screen is open
        LaunchedEffect(runtime.lostToBanner) {
            if (!runtime.lostToBanner.isNullOrBlank() && activeCall == null) {
                lostMessage = runtime.lostToBanner
                ringPlayer.stop()
                delay(2400L)
                finish()
            }
        }

        // Auto-close if call disappeared and no banner
        LaunchedEffect(ringingCall, activeCall, lostMessage) {
            if (ringingCall == null && activeCall == null && lostMessage == null) {
                delay(400L)
                finish()
            }
        }

        // Start WebRTC engine once activeCall is won
        LaunchedEffect(activeCall?.callId) {
            webRtcClient?.stop()
            webRtcClient = null
            fallbackTicketCreated = false

            val active = activeCall ?: return@LaunchedEffect
            if (active.isTest) {
                voiceState = VoiceConnectionState.TEST_MODE
                return@LaunchedEffect
            }

            val client = HandoffWebRtcClient(
                context = applicationContext,
                onStateChange = { st ->
                    voiceState = st
                    if (st == VoiceConnectionState.FAILED && !fallbackTicketCreated && !active.customerPhone.isNullOrBlank()) {
                        scope.launch {
                            val s = firestore.ensureFreshToken(store, authClient) ?: return@launch
                            val ok = firestore.createFallbackCallbackTicket(
                                session = s,
                                customerName = active.customerName,
                                customerPhone = active.customerPhone,
                                reason = "নেটওয়ার্ক সমস্যায় ভয়েস কল বিচ্ছিন্ন হয়েছে",
                                summary = active.summary,
                                callId = active.callId
                            )
                            if (ok) fallbackTicketCreated = true
                        }
                    }
                },
                onLocalAnswer = { sdpJson ->
                    scope.launch {
                        val s = firestore.ensureFreshToken(store, authClient) ?: return@launch
                        firestore.writeStaffWebRtcAnswer(s, active.callId, sdpJson)
                    }
                },
                onLocalIce = { iceJson ->
                    scope.launch {
                        val s = firestore.ensureFreshToken(store, authClient) ?: return@launch
                        firestore.appendStaffWebRtcIce(s, active.callId, iceJson)
                    }
                }
            )
            webRtcClient = client
            client.start()
        }

        // Apply customerOffer and customerIce whenever Firestore updates arrive
        LaunchedEffect(activeCall?.customerOffer, activeCall?.customerIce) {
            val active = activeCall ?: return@LaunchedEffect
            if (!active.customerOffer.isNullOrBlank()) {
                webRtcClient?.applyCustomerOfferJson(active.customerOffer)
            }
            if (active.customerIce.isNotEmpty()) {
                webRtcClient?.applyCustomerIceList(active.customerIce)
            }
        }

        DisposableEffect(Unit) {
            onDispose {
                ringPlayer.stop()
                webRtcClient?.stop()
                webRtcClient = null
            }
        }

        when {
            activeCall != null -> {
                ActiveCallScreen(
                    call = activeCall,
                    voiceState = voiceState,
                    micMuted = micMuted,
                    speakerOn = speakerOn,
                    recordingEnabled = runtime.session?.recordingEnabled == true,
                    fallbackTicketCreated = fallbackTicketCreated,
                    onToggleMute = {
                        micMuted = !micMuted
                        webRtcClient?.setMuted(micMuted)
                    },
                    onToggleSpeaker = {
                        speakerOn = !speakerOn
                        webRtcClient?.setSpeakerphone(speakerOn)
                    },
                    onSendDtmf = { digit -> webRtcClient?.sendDtmf(digit) },
                    onCreateFallbackTicket = {
                        val phone = activeCall.customerPhone ?: return@ActiveCallScreen
                        scope.launch {
                            val s = firestore.ensureFreshToken(store, authClient) ?: return@launch
                            val ok = firestore.createFallbackCallbackTicket(
                                session = s,
                                customerName = activeCall.customerName,
                                customerPhone = phone,
                                reason = "ভয়েস সংযোগ বিচ্ছিন্ন — পুনরায় কল ব্যাক প্রয়োজন",
                                summary = activeCall.summary,
                                callId = activeCall.callId
                            )
                            if (ok) fallbackTicketCreated = true
                        }
                    },
                    onEndCall = { durationSec ->
                        webRtcClient?.stop()
                        webRtcClient = null
                        scope.launch {
                            val s = firestore.ensureFreshToken(store, authClient)
                            if (s != null) {
                                firestore.endAnsweredCall(s, activeCall.callId, durationSec)
                                store.updateAvailability(StaffAvailability.AVAILABLE)
                                StaffRuntimeBus.update {
                                    it.copy(
                                        session = s.copy(availability = StaffAvailability.AVAILABLE),
                                        activeCall = null
                                    )
                                }
                            } else {
                                StaffRuntimeBus.update { it.copy(activeCall = null) }
                            }
                            finish()
                        }
                    }
                )
            }

            ringingCall != null -> {
                IncomingRingStage(
                    call = ringingCall,
                    answering = answering,
                    onAnswer = { requestAnswerWithMicCheck(ringingCall) },
                    onReject = {
                        ringPlayer.stop()
                        cancelNotification()
                        scope.launch {
                            val s = firestore.ensureFreshToken(store, authClient)
                            if (s != null) {
                                firestore.declineIncomingCall(s, ringingCall.callId)
                            }
                            StaffRuntimeBus.update { it.copy(ringingCall = null) }
                            finish()
                        }
                    }
                )
            }

            else -> {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(XonaDarkBg)
                        .padding(24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Surface(
                        shape = RoundedCornerShape(24.dp),
                        color = XonaSurface,
                        border = BorderStroke(1.dp, XonaMarigold.copy(alpha = 0.45f))
                    ) {
                        Text(
                            text = lostMessage ?: "কলটি সম্পন্ন হয়েছে",
                            color = XonaIvory,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Bold,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(24.dp)
                        )
                    }
                }
            }
        }

        if (showMicDisclosure) {
            PermissionExplainerDialog(
                disclosure = PermissionDisclosure(
                    titleBn = "কথা বলার জন্য মাইক্রোফোন অনুমতি",
                    whyBn = "কাস্টমারের সাথে সরাসরি দুই-তরফা ভয়েস কলে কথা বলার জন্য আপনার মাইক্রোফোন প্রয়োজন।",
                    deniedImpactBn = "আপনি কলটি ধরতে পারবেন না; কলটি রিং গ্রুপের অন্য স্টাফের কাছে চলে যাবে।"
                ),
                onConfirm = {
                    showMicDisclosure = false
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                },
                onDismiss = {
                    showMicDisclosure = false
                    pendingAnswerCall = null
                }
            )
        }
    }

    override fun onDestroy() {
        ringPlayer.stop()
        webRtcClient?.stop()
        super.onDestroy()
    }
}

@Composable
private fun IncomingRingStage(
    call: IncomingHandoffCall,
    answering: Boolean,
    onAnswer: () -> Unit,
    onReject: () -> Unit
) {
    var remainingSec by remember(call.callId) { mutableIntStateOf(45) }

    LaunchedEffect(call.callId) {
        while (true) {
            val left = (((call.createdAtMs + StaffDomainLogic.INCOMING_RING_TIMEOUT_MS) - System.currentTimeMillis()) / 1000L)
                .toInt()
                .coerceIn(0, 45)
            remainingSec = left
            delay(500L)
        }
    }

    val pulse = rememberInfiniteTransition(label = "ringPulse")
    val ringScale by pulse.animateFloat(
        initialValue = 0.96f,
        targetValue = 1.14f,
        animationSpec = infiniteRepeatable(
            animation = tween(900),
            repeatMode = RepeatMode.Reverse
        ),
        label = "scale"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(XonaMarigold.copy(alpha = 0.24f), XonaTeal.copy(alpha = 0.30f), XonaDarkBg)
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 20.dp, vertical = 32.dp),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // Top bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaMarigold.copy(alpha = 0.2f),
                    border = BorderStroke(1.dp, XonaMarigold)
                ) {
                    Text(
                        text = if (call.isTest) "টেস্ট রিং" else "ইনকামিং হ্যান্ডঅফ কল",
                        color = XonaMarigold,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                    )
                }

                Text(
                    text = "${StaffDomainLogic.toBanglaDigits(remainingSec.toString())} সেকেন্ড",
                    color = XonaMuted,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            // Center beacon + caller + AI summary BEFORE answering
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Surface(
                        modifier = Modifier
                            .size(116.dp)
                            .scale(ringScale),
                        shape = CircleShape,
                        color = XonaMarigold.copy(alpha = 0.16f),
                        border = BorderStroke(2.dp, XonaMarigold.copy(alpha = 0.55f))
                    ) {}
                    Surface(
                        modifier = Modifier.size(80.dp),
                        shape = CircleShape,
                        color = XonaTeal,
                        border = BorderStroke(2.dp, XonaMarigold)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                Icons.Rounded.PhoneInTalk,
                                contentDescription = null,
                                tint = XonaMarigold,
                                modifier = Modifier.size(34.dp)
                            )
                        }
                    }
                }

                Text(
                    text = call.customerName,
                    color = XonaIvory,
                    fontSize = 30.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
                if (!call.customerPhone.isNullOrBlank()) {
                    Text(
                        text = call.customerPhone,
                        color = XonaMarigold,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.Bold
                    )
                }

                // AI Summary + Reason shown BEFORE answering
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = XonaSurface.copy(alpha = 0.94f),
                    border = BorderStroke(1.dp, XonaMarigold.copy(alpha = 0.45f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = "ধরার আগে AI সারাংশ",
                            color = XonaMarigold,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                        Text(
                            text = call.summary,
                            color = XonaIvory,
                            fontSize = 15.sp,
                            lineHeight = 22.sp
                        )
                        if (!call.reason.isNullOrBlank()) {
                            Text(
                                text = "ট্রান্সফারের কারণ: ${call.reason}",
                                color = XonaMuted,
                                fontSize = 13.sp,
                                lineHeight = 18.sp
                            )
                        }
                        if (!call.orderId.isNullOrBlank()) {
                            Text(
                                text = "Order #${call.orderId}",
                                color = XonaMarigold,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }

            // Bottom Thumb-Zone Answer / Reject
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Button(
                    enabled = !answering,
                    onClick = onReject,
                    modifier = Modifier
                        .weight(1f)
                        .height(60.dp),
                    shape = RoundedCornerShape(30.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaCoral,
                        contentColor = XonaIvory
                    )
                ) {
                    Icon(Icons.Rounded.CallEnd, contentDescription = null)
                    Spacer(Modifier.size(8.dp))
                    Text("কাটুন", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                }

                Button(
                    enabled = !answering,
                    onClick = onAnswer,
                    modifier = Modifier
                        .weight(1.15f)
                        .height(60.dp),
                    shape = RoundedCornerShape(30.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaEmerald,
                        contentColor = XonaDarkBg
                    )
                ) {
                    if (answering) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(22.dp),
                            strokeWidth = 2.4.dp,
                            color = XonaDarkBg
                        )
                    } else {
                        Icon(Icons.Rounded.Call, contentDescription = null)
                        Spacer(Modifier.size(8.dp))
                        Text("ধরুন", fontSize = 17.sp, fontWeight = FontWeight.ExtraBold)
                    }
                }
            }
        }
    }
}
