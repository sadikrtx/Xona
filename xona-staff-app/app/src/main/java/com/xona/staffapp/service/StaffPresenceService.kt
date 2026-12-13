package com.xona.staffapp.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.xona.staffapp.MainActivity
import com.xona.staffapp.data.CallbackTicket
import com.xona.staffapp.data.FirebaseAuthRestClient
import com.xona.staffapp.data.FirestoreStaffClient
import com.xona.staffapp.data.IncomingHandoffCall
import com.xona.staffapp.data.LiveAiCall
import com.xona.staffapp.data.MyCallHistoryEntry
import com.xona.staffapp.data.RingGroupPeer
import com.xona.staffapp.data.SecureAuthStore
import com.xona.staffapp.data.StaffAvailability
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.data.StaffSession
import com.xona.staffapp.ui.IncomingCallActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class StaffRuntimeState(
    val session: StaffSession? = null,
    val ringingCall: IncomingHandoffCall? = null,
    val activeCall: IncomingHandoffCall? = null,
    val lostToBanner: String? = null,
    val missedRingAlert: Triple<String, String, Long>? = null,
    val ringGroupPeers: List<RingGroupPeer> = emptyList(),
    val liveAiCalls: List<LiveAiCall> = emptyList(),
    val callbacks: List<CallbackTicket> = emptyList(),
    val todayHistory: List<MyCallHistoryEntry> = emptyList(),
    val revokedMessage: String? = null,
    val telecomRegistered: Boolean = false,
    val lastSyncMs: Long = 0L
)

object StaffRuntimeBus {
    private val _state = MutableStateFlow(StaffRuntimeState())
    val state: StateFlow<StaffRuntimeState> = _state.asStateFlow()

    var onSystemAnswer: ((String) -> Unit)? = null
    var onSystemReject: ((String) -> Unit)? = null
    var onSystemEnd: ((String) -> Unit)? = null

    fun update(transform: (StaffRuntimeState) -> StaffRuntimeState) {
        _state.value = transform(_state.value)
    }

    fun requestAnswerFromSystemUi(callId: String) {
        onSystemAnswer?.invoke(callId)
    }

    fun requestRejectFromSystemUi(callId: String) {
        onSystemReject?.invoke(callId)
    }

    fun requestEndFromSystemUi(callId: String) {
        onSystemEnd?.invoke(callId)
    }
}

/**
 * Persistent foreground service keeping staff presence heartbeats (20s) and incoming
 * handoff call detection alive even when the screen is locked or FCM is unavailable.
 */
class StaffPresenceService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var store: SecureAuthStore
    private val authClient = FirebaseAuthRestClient()
    private val firestore = FirestoreStaffClient()

    private var loopJob: Job? = null
    private val seenRingingCallIds = HashSet<String>()
    private val availableWhenRingSeen = HashMap<String, Boolean>()

    override fun onCreate() {
        super.onCreate()
        store = SecureAuthStore(applicationContext)
        createChannels()
        val telecomOk = XonaConnectionService.ensurePhoneAccountRegistered(applicationContext)
        StaffRuntimeBus.update {
            it.copy(
                session = store.loadSession(),
                missedRingAlert = store.getLastMissedRingAlert(),
                telecomRegistered = telecomOk
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val session = store.loadSession()
        if (session == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        val notif = buildForegroundNotification(session)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIF_ID_PRESENCE,
                notif,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIF_ID_PRESENCE, notif)
        }

        // Handle high-priority FCM wake-up payload immediately
        if (intent?.action == ACTION_INCOMING_PUSH) {
            val callId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
            if (callId.isNotBlank()) {
                val preview = IncomingHandoffCall(
                    callId = callId,
                    tenantId = session.tenantId,
                    status = "ringing",
                    source = intent.getStringExtra(EXTRA_SOURCE) ?: "widget",
                    customerName = intent.getStringExtra(EXTRA_CUSTOMER_NAME) ?: "কাস্টমার",
                    customerPhone = intent.getStringExtra(EXTRA_CUSTOMER_PHONE),
                    summary = intent.getStringExtra(EXTRA_SUMMARY) ?: "কাস্টমার স্টাফের সাথে কথা বলতে চান",
                    reason = intent.getStringExtra(EXTRA_REASON),
                    orderId = intent.getStringExtra(EXTRA_ORDER_ID),
                    createdAtMs = System.currentTimeMillis(),
                    answeredBy = null,
                    answeredByName = null,
                    answeredAtMs = null,
                    declinedBy = emptyList(),
                    isTest = false,
                    customerOffer = null,
                    customerIce = emptyList(),
                    staffAnswer = null,
                    staffIce = emptyList()
                )
                triggerIncomingRingUi(preview)
            }
        }

        if (loopJob == null || loopJob?.isActive != true) {
            startPollingLoops()
        }

        return START_STICKY
    }

    private fun startPollingLoops() {
        loopJob = scope.launch {
            var lastHeartbeatMs = 0L
            var lastSecondaryRefreshMs = 0L

            while (isActive) {
                val session = firestore.ensureFreshToken(store, authClient)
                if (session == null) {
                    stopSelf()
                    break
                }

                val now = System.currentTimeMillis()
                val schedule = store.loadSchedule()
                val withinSchedule = StaffDomainLogic.isWithinAvailabilitySchedule(schedule, now)

                // 1) Presence heartbeat every 20 seconds
                if (now - lastHeartbeatMs >= StaffDomainLogic.PRESENCE_HEARTBEAT_INTERVAL_MS) {
                    lastHeartbeatMs = now
                    val sync = firestore.registerOrHeartbeatDevice(session, isInitialRegister = false)
                    if (sync.revokedByOwner || sync.deactivated) {
                        val reason = if (sync.deactivated) {
                            "আপনার স্টাফ অ্যাকাউন্টটি প্যানেল থেকে নিষ্ক্রিয় করা হয়েছে"
                        } else {
                            "মালিক প্যানেল থেকে এই ডিভাইসটি সরিয়ে দিয়েছেন — আবার লগইন করুন"
                        }
                        store.clearSession()
                        StaffRuntimeBus.update {
                            StaffRuntimeState(revokedMessage = reason)
                        }
                        cancelIncomingNotification()
                        stopSelf()
                        break
                    }
                    if (sync.ok) {
                        val updated = session.copy(ringGroup = sync.ringGroup)
                        store.saveSession(updated)
                        StaffRuntimeBus.update { it.copy(session = updated, lastSyncMs = now) }
                        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                        nm.notify(NOTIF_ID_PRESENCE, buildForegroundNotification(updated))
                    }
                }

                // 2) Incoming handoff call watch every 2.5 seconds (reliable fallback if FCM unavailable)
                val incomingCalls = firestore.fetchIncomingCalls(session)
                handleIncomingSnapshot(session, incomingCalls, withinSchedule, now)

                // 3) Secondary operational data refresh every 12 seconds
                if (now - lastSecondaryRefreshMs >= 12_000L) {
                    lastSecondaryRefreshMs = now
                    val peers = firestore.fetchRingGroupPeers(session)
                    val liveAi = firestore.fetchLiveAiCalls(session)
                    val callbacks = firestore.fetchPendingCallbacks(session)
                    val history = firestore.fetchTodayMyHistory(session)
                    StaffRuntimeBus.update {
                        it.copy(
                            ringGroupPeers = peers,
                            liveAiCalls = liveAi,
                            callbacks = callbacks,
                            todayHistory = history
                        )
                    }
                }

                delay(2_500L)
            }
        }
    }

    private fun handleIncomingSnapshot(
        session: StaffSession,
        calls: List<IncomingHandoffCall>,
        withinSchedule: Boolean,
        nowMs: Long
    ) {
        val currentState = StaffRuntimeBus.state.value

        // Check if currently ringing call was won by someone else or missed
        val currentRinging = currentState.ringingCall
        if (currentRinging != null) {
            val latest = calls.firstOrNull { it.callId == currentRinging.callId }
            if (latest == null || latest.status != "ringing") {
                cancelIncomingNotification()
                val lostMsg = if (latest?.status == "answered" && latest.answeredBy != session.uid) {
                    "কলটি ${latest.answeredByName ?: "অন্য স্টাফ"} ধরেছেন"
                } else null

                if (latest != null && StaffDomainLogic.isMissedRingWhileAvailable(
                        call = latest,
                        myUid = session.uid,
                        wasAvailableDuringRing = availableWhenRingSeen[latest.callId] == true
                    )
                ) {
                    val label = "${latest.customerName} (${latest.customerPhone ?: "ওয়েব কল"})"
                    store.recordMissedRingAlert(latest.callId, label)
                }

                StaffRuntimeBus.update {
                    it.copy(
                        ringingCall = null,
                        lostToBanner = lostMsg ?: it.lostToBanner,
                        missedRingAlert = store.getLastMissedRingAlert()
                    )
                }
            }
        }

        // Update active call with fresh customerOffer / customerIce or detect remote end
        val active = currentState.activeCall
        if (active != null) {
            val latestActive = calls.firstOrNull { it.callId == active.callId }
            if (latestActive != null) {
                if (latestActive.status == "ended" || latestActive.status == "missed") {
                    StaffRuntimeBus.update { it.copy(activeCall = null) }
                } else {
                    StaffRuntimeBus.update { it.copy(activeCall = latestActive) }
                }
            }
            return
        }

        // Find any new eligible ringing call
        val candidate = calls.firstOrNull { call ->
            StaffDomainLogic.shouldRingForStaff(
                call = call,
                myUid = session.uid,
                myAvailability = session.availability,
                inRingGroup = session.ringGroup,
                withinSchedule = withinSchedule,
                nowMs = nowMs
            )
        }

        if (candidate != null && currentState.ringingCall?.callId != candidate.callId) {
            availableWhenRingSeen[candidate.callId] = session.availability == StaffAvailability.AVAILABLE
            if (seenRingingCallIds.add(candidate.callId)) {
                triggerIncomingRingUi(candidate)
            } else {
                StaffRuntimeBus.update { it.copy(ringingCall = candidate) }
            }
        }
    }

    private fun triggerIncomingRingUi(call: IncomingHandoffCall) {
        StaffRuntimeBus.update { it.copy(ringingCall = call, lostToBanner = null) }

        // Try native Telecom ConnectionService first; always post FullScreenIntent notification as reliable backup
        XonaConnectionService.reportIncomingCall(applicationContext, call.callId, call.customerName)
        postIncomingFullScreenNotification(call)

        val intent = Intent(applicationContext, IncomingCallActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra(EXTRA_CALL_ID, call.callId)
        }
        runCatching { startActivity(intent) }
    }

    private fun postIncomingFullScreenNotification(call: IncomingHandoffCall) {
        val fullScreenIntent = Intent(applicationContext, IncomingCallActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra(EXTRA_CALL_ID, call.callId)
        }
        val fullScreenPi = PendingIntent.getActivity(
            applicationContext,
            call.callId.hashCode(),
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val subtitle = buildString {
            append(call.customerName)
            if (!call.customerPhone.isNullOrBlank()) append(" · ${call.customerPhone}")
        }

        val notif = NotificationCompat.Builder(this, CHANNEL_INCOMING_CALL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("ইনকামিং হ্যান্ডঅফ কল")
            .setContentText(subtitle)
            .setStyle(NotificationCompat.BigTextStyle().bigText("$subtitle\nAI সারাংশ: ${call.summary}"))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setAutoCancel(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setFullScreenIntent(fullScreenPi, true)
            .setContentIntent(fullScreenPi)
            .build()

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID_INCOMING, notif)
    }

    private fun cancelIncomingNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.cancel(NOTIF_ID_INCOMING)
    }

    private fun buildForegroundNotification(session: StaffSession): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_PRESENCE)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle("${session.businessName} · Ext ${session.extension}")
            .setContentText("অবস্থা: ${session.availability.labelBn} · হ্যান্ডঅফ কলের জন্য প্রস্তুত")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openIntent)
            .build()
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val presenceChannel = NotificationChannel(
            CHANNEL_PRESENCE,
            "Xona Staff অনলাইন স্ট্যাটাস",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "স্টাফ উপস্থিতি এবং ব্যাকগ্রাউন্ড কল রিং সংযোগ সক্রিয় রাখে"
        }

        val incomingChannel = NotificationChannel(
            CHANNEL_INCOMING_CALL,
            "ইনকামিং হ্যান্ডঅফ কল",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "লক স্ক্রিনে ফুল-স্ক্রিন ইনকামিং কল রিং দেখায়"
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            enableVibration(true)
        }

        nm.createNotificationChannel(presenceChannel)
        nm.createNotificationChannel(incomingChannel)
    }

    override fun onDestroy() {
        loopJob?.cancel()
        scope.cancel()
        cancelIncomingNotification()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_PRESENCE = "xona_staff_presence"
        const val CHANNEL_INCOMING_CALL = "xona_staff_incoming_call"
        const val NOTIF_ID_PRESENCE = 4101
        const val NOTIF_ID_INCOMING = 4102

        const val ACTION_START = "com.xona.staffapp.ACTION_START"
        const val ACTION_INCOMING_PUSH = "com.xona.staffapp.ACTION_INCOMING_PUSH"
        const val EXTRA_CALL_ID = "extra_call_id"
        const val EXTRA_CUSTOMER_NAME = "extra_customer_name"
        const val EXTRA_CUSTOMER_PHONE = "extra_customer_phone"
        const val EXTRA_SUMMARY = "extra_summary"
        const val EXTRA_REASON = "extra_reason"
        const val EXTRA_ORDER_ID = "extra_order_id"
        const val EXTRA_SOURCE = "extra_source"

        fun start(context: Context) {
            val intent = Intent(context.applicationContext, StaffPresenceService::class.java).apply {
                action = ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.applicationContext.startForegroundService(intent)
            } else {
                context.applicationContext.startService(intent)
            }
        }

        fun startWithIncomingPush(context: Context, call: IncomingHandoffCall) {
            val intent = Intent(context.applicationContext, StaffPresenceService::class.java).apply {
                action = ACTION_INCOMING_PUSH
                putExtra(EXTRA_CALL_ID, call.callId)
                putExtra(EXTRA_CUSTOMER_NAME, call.customerName)
                putExtra(EXTRA_CUSTOMER_PHONE, call.customerPhone)
                putExtra(EXTRA_SUMMARY, call.summary)
                putExtra(EXTRA_REASON, call.reason)
                putExtra(EXTRA_ORDER_ID, call.orderId)
                putExtra(EXTRA_SOURCE, call.source)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.applicationContext.startForegroundService(intent)
            } else {
                context.applicationContext.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.applicationContext.stopService(
                Intent(context.applicationContext, StaffPresenceService::class.java)
            )
        }
    }
}
