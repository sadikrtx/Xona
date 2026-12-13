package com.xona.simgateway.service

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
import android.telephony.TelephonyManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.xona.simgateway.MainActivity
import com.xona.simgateway.R
import com.xona.simgateway.data.BdPhoneValidator
import com.xona.simgateway.data.DialCommandPayload
import com.xona.simgateway.data.FirestoreRestClient
import com.xona.simgateway.data.RecentGatewayCall
import com.xona.simgateway.data.SecureStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Persistent foreground service keeping the SIM Gateway online:
 * - Sends 30-second heartbeats (model, SIM, operator, battery, signal, counters) to xonacall Firestore.
 * - Polls for panel dial commands every 2.5 seconds; dials ONLY panel-issued BD numbers,
 *   enforcing pause switch, daily dial limit, and one-call-at-a-time busy lock.
 * - Observes Telephony call state transitions to report outbound outcomes and incoming/missed calls.
 * - NEVER auto-answers incoming calls and NEVER records audio.
 */
class GatewayForegroundService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var store: SecureStore
    private lateinit var simProvider: SimInfoProvider
    private lateinit var overlayManager: InCallOverlayManager
    private val firestore = FirestoreRestClient()

    private var heartbeatJob: Job? = null
    private var pollJob: Job? = null

    // Active outbound panel command state
    @Volatile
    private var currentOutboundCmd: DialCommandPayload? = null
    @Volatile
    private var outboundStartedMs: Long = 0L
    @Volatile
    private var outboundAnsweredMs: Long = 0L
    @Volatile
    private var lastProcessedCommandId: String? = null

    // Active incoming call state
    @Volatile
    private var currentIncomingEventId: String? = null
    @Volatile
    private var currentIncomingPhone: String? = null
    @Volatile
    private var incomingRingingStartedMs: Long = 0L
    @Volatile
    private var incomingAnsweredMs: Long = 0L
    @Volatile
    private var lastTelephonyState: String = TelephonyManager.EXTRA_STATE_IDLE

    override fun onCreate() {
        super.onCreate()
        store = SecureStore(applicationContext)
        simProvider = SimInfoProvider(applicationContext)
        overlayManager = InCallOverlayManager(applicationContext)
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!store.isPaired()) {
            publishLocalUiState(isOnline = false, callState = "idle")
            stopSelf()
            return START_NOT_STICKY
        }

        promoteToForeground()

        when (intent?.action) {
            ACTION_TOGGLE_PAUSE -> {
                val nextPaused = !store.isPaused()
                store.setPaused(nextPaused)
                updateNotification()
                scope.launch { performHeartbeat() }
            }
            ACTION_SYNC_NOW -> {
                updateNotification()
                scope.launch { performHeartbeat() }
            }
            ACTION_PHONE_STATE_CHANGED -> {
                val state = intent.getStringExtra(EXTRA_PHONE_STATE).orEmpty()
                val rawPhone = intent.getStringExtra(EXTRA_INCOMING_NUMBER)
                scope.launch { handlePhoneStateTransition(state, rawPhone) }
            }
            ACTION_CALLBACK_LOCAL -> {
                val phone = intent.getStringExtra(EXTRA_CALLBACK_PHONE)
                if (!phone.isNullOrBlank()) {
                    scope.launch { handleLocalOneTapCallback(phone) }
                }
            }
            ACTION_STOP_UNPAIRED -> {
                overlayManager.dismiss()
                stopSelf()
                return START_NOT_STICKY
            }
        }

        startLoopsIfNeeded()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        overlayManager.dismiss()
        heartbeatJob?.cancel()
        pollJob?.cancel()
        scope.cancel()
        super.onDestroy()
    }

    private fun startLoopsIfNeeded() {
        if (heartbeatJob?.isActive != true) {
            heartbeatJob = scope.launch {
                while (isActive) {
                    if (!store.isPaired()) {
                        stopSelf()
                        break
                    }
                    performHeartbeat()
                    delay(HEARTBEAT_INTERVAL_MS)
                }
            }
        }

        if (pollJob?.isActive != true) {
            pollJob = scope.launch {
                while (isActive) {
                    if (!store.isPaired()) {
                        stopSelf()
                        break
                    }
                    pollPanelCommands()
                    delay(POLL_INTERVAL_MS)
                }
            }
        }
    }

    private suspend fun performHeartbeat() {
        val gatewayKey = store.getGatewayKey() ?: return
        val sim = simProvider.resolveSelectedSim(store.getSelectedSimSubscriptionId(), store.getSelectedSimSlot())
        val battery = simProvider.getBatteryLevel()
        val signal = simProvider.getSignalLevel()
        val deviceModel = simProvider.getDeviceModelLabel()
        val callState = computeCallState()

        val result = firestore.sendHeartbeat(
            gatewayKey = gatewayKey,
            deviceModel = deviceModel,
            simNumber = sim?.phoneNumber,
            operatorName = sim?.carrierName,
            activeSimSlot = sim?.slotIndex ?: store.getSelectedSimSlot(),
            batteryLevel = battery.takeIf { it >= 0 },
            signalLevel = signal.takeIf { it >= 0 },
            paused = store.isPaused(),
            callState = callState,
            todayOutgoing = store.getTodayOutgoing(),
            todayIncoming = store.getTodayIncoming(),
            todayMissed = store.getTodayMissed(),
            dailyDialCount = store.getDailyDialCount(),
            dailyDialLimit = store.getDailyDialLimit(),
            dailyDialDateKey = store.getDailyDateKey()
        )

        val ok = result.isSuccess
        publishLocalUiState(
            isOnline = ok,
            callState = callState,
            lastHeartbeatAtMs = if (ok) System.currentTimeMillis() else GatewayRuntimeBus.uiState.value.lastHeartbeatAtMs,
            lastSyncError = result.exceptionOrNull()?.message
        )
        updateNotification()
    }

    private suspend fun pollPanelCommands() {
        val gatewayKey = store.getGatewayKey() ?: return
        val remoteRes = firestore.fetchGatewayState(gatewayKey)
        val remote = remoteRes.getOrNull() ?: return

        if (remote.status != "active") {
            // Unpaired remotely from web panel
            store.clearPairing()
            overlayManager.dismiss()
            publishLocalUiState(isOnline = false, callState = "idle")
            stopSelf()
            return
        }

        val cmd = remote.activeCommand ?: return
        if (cmd.status != "pending") return
        if (cmd.commandId == lastProcessedCommandId) return
        lastProcessedCommandId = cmd.commandId

        executePanelDialCommand(gatewayKey, cmd)
    }

    private suspend fun executePanelDialCommand(gatewayKey: String, cmd: DialCommandPayload) {
        // 1. Strict BD phone validation — never dial non-BD or malformed strings
        val phoneCheck = BdPhoneValidator.normalizeBdPhone(cmd.phone)
        if (!phoneCheck.valid) {
            firestore.updateCommandStatus(
                gatewayKey = gatewayKey,
                command = cmd,
                newStatus = "rejected",
                callState = computeCallState(),
                reason = phoneCheck.errorBangla ?: "অবৈধ মোবাইল নাম্বার"
            )
            return
        }

        // 2. Safety gates: Pause switch, one-SIM-one-call busy state, daily dial limit
        val isBusy = currentOutboundCmd != null ||
            currentIncomingEventId != null ||
            lastTelephonyState != TelephonyManager.EXTRA_STATE_IDLE

        val rejectReason = BdPhoneValidator.canAcceptDialCommand(
            paused = store.isPaused(),
            isBusy = isBusy,
            dailyDialCount = store.getDailyDialCount(),
            dailyDialLimit = store.getDailyDialLimit()
        )
        if (rejectReason != null) {
            firestore.updateCommandStatus(
                gatewayKey = gatewayKey,
                command = cmd,
                newStatus = if (isBusy) "busy" else "rejected",
                callState = computeCallState(),
                reason = rejectReason
            )
            return
        }

        val normalizedPhone = phoneCheck.normalized
        val dialResult = simProvider.dialNumber(
            phone = normalizedPhone,
            preferredSubId = store.getSelectedSimSubscriptionId(),
            preferredSlot = store.getSelectedSimSlot()
        )

        if (!dialResult.launchedDirectCall) {
            firestore.updateCommandStatus(
                gatewayKey = gatewayKey,
                command = cmd,
                newStatus = "failed",
                callState = "idle",
                reason = dialResult.errorBangla ?: "অটো-ডায়াল শুরু করা যায়নি"
            )
            return
        }

        currentOutboundCmd = cmd.copy(phone = normalizedPhone)
        outboundStartedMs = System.currentTimeMillis()
        outboundAnsweredMs = 0L
        val nextDailyCount = store.incrementOutgoingDial()

        overlayManager.showCallerCard(
            phone = normalizedPhone,
            customerName = cmd.customerName,
            orderId = cmd.orderId,
            note = cmd.note,
            directionLabel = "প্যানেল কল"
        )

        firestore.updateCommandStatus(
            gatewayKey = gatewayKey,
            command = cmd,
            newStatus = "dialing",
            callState = "dialing",
            todayOutgoing = store.getTodayOutgoing(),
            dailyDialCount = nextDailyCount
        )

        publishLocalUiState(isOnline = true, callState = "dialing")
        updateNotification()
    }

    private suspend fun handleLocalOneTapCallback(rawPhone: String) {
        val phoneCheck = BdPhoneValidator.normalizeBdPhone(rawPhone)
        if (!phoneCheck.valid) return
        val dialRes = simProvider.dialNumber(
            phone = phoneCheck.normalized,
            preferredSubId = store.getSelectedSimSubscriptionId(),
            preferredSlot = store.getSelectedSimSlot()
        )
        if (dialRes.launchedDirectCall) {
            store.incrementOutgoingDial()
            overlayManager.showCallerCard(
                phone = phoneCheck.normalized,
                customerName = null,
                orderId = null,
                note = "মিসড কল থেকে এক-ট্যাপ কলব্যাক",
                directionLabel = "কলব্যাক"
            )
            performHeartbeat()
        }
    }

    private suspend fun handlePhoneStateTransition(state: String, rawIncomingNumber: String?) {
        val gatewayKey = store.getGatewayKey() ?: return
        val tenantId = store.getTenantId() ?: return
        val prevState = lastTelephonyState
        lastTelephonyState = state

        when (state) {
            TelephonyManager.EXTRA_STATE_RINGING -> {
                val bestPhone = rawIncomingNumber?.takeIf { it.isNotBlank() }
                    ?: GatewayRuntimeBus.consumeRecentScreenedIncoming()
                    ?: "অজানা নাম্বার"
                val norm = BdPhoneValidator.normalizeBdPhone(bestPhone)
                val displayPhone = if (norm.valid) norm.normalized else bestPhone

                val eventId = "sim_in_${System.currentTimeMillis()}_${BdPhoneValidator.generateGatewayKey(5)}"
                currentIncomingEventId = eventId
                currentIncomingPhone = displayPhone
                incomingRingingStartedMs = System.currentTimeMillis()
                incomingAnsweredMs = 0L
                val nextIncoming = store.incrementIncoming()

                overlayManager.showCallerCard(
                    phone = displayPhone,
                    customerName = null,
                    orderId = null,
                    note = "ইনকামিং কল — হ্যান্ডসেট থেকে রিসিভ করুন (অ্যাপ অটো-রিসিভ করে না)",
                    directionLabel = "ইনকামিং"
                )

                firestore.reportIncomingCall(
                    gatewayKey = gatewayKey,
                    eventId = eventId,
                    phone = displayPhone,
                    status = "ringing",
                    callState = "incoming_ringing",
                    todayIncoming = nextIncoming
                )
                publishLocalUiState(isOnline = true, callState = "incoming_ringing")
                updateNotification()
            }

            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                val now = System.currentTimeMillis()
                val outCmd = currentOutboundCmd
                if (outCmd != null) {
                    if (outboundAnsweredMs == 0L) outboundAnsweredMs = now
                    firestore.updateCommandStatus(
                        gatewayKey = gatewayKey,
                        command = outCmd,
                        newStatus = "answered",
                        callState = "in_call"
                    )
                    publishLocalUiState(isOnline = true, callState = "in_call")
                    updateNotification()
                } else if (currentIncomingEventId != null) {
                    incomingAnsweredMs = now
                    firestore.reportIncomingCall(
                        gatewayKey = gatewayKey,
                        eventId = currentIncomingEventId!!,
                        phone = currentIncomingPhone ?: "অজানা নাম্বার",
                        status = "answered",
                        callState = "in_call"
                    )
                    publishLocalUiState(isOnline = true, callState = "in_call")
                    updateNotification()
                }
            }

            TelephonyManager.EXTRA_STATE_IDLE -> {
                val now = System.currentTimeMillis()
                overlayManager.dismiss()

                val outCmd = currentOutboundCmd
                if (outCmd != null) {
                    currentOutboundCmd = null
                    val talkSeconds = if (outboundAnsweredMs > 0L) {
                        ((now - outboundAnsweredMs) / 1000L).toInt().coerceAtLeast(0)
                    } else 0
                    val totalSeconds = ((now - outboundStartedMs) / 1000L).toInt().coerceAtLeast(0)
                    val outcome = when {
                        outboundAnsweredMs > 0L && talkSeconds >= 2 -> "completed"
                        totalSeconds <= 6 -> "busy"
                        else -> "no-answer"
                    }

                    firestore.updateCommandStatus(
                        gatewayKey = gatewayKey,
                        command = outCmd,
                        newStatus = outcome,
                        callState = "idle",
                        durationSeconds = talkSeconds
                    )

                    firestore.logSimCallHistory(
                        tenantId = tenantId,
                        gatewayKey = gatewayKey,
                        direction = "outbound",
                        status = outcome,
                        phone = outCmd.phone,
                        durationSeconds = talkSeconds,
                        startedAtMs = outboundStartedMs.takeIf { it > 0L } ?: now,
                        customerName = outCmd.customerName,
                        orderId = outCmd.orderId,
                        staffName = outCmd.requestedByName,
                        staffExtension = outCmd.requestedByExtension,
                        staffUid = outCmd.requestedByUid,
                        summary = outCmd.note ?: "প্যানেল থেকে SIM আউটগোয়িং কল"
                    )

                    store.addRecentCall(
                        RecentGatewayCall(
                            id = outCmd.commandId,
                            phone = outCmd.phone,
                            customerName = outCmd.customerName,
                            direction = "outbound",
                            status = outcome,
                            durationSeconds = talkSeconds,
                            timestampMs = now
                        )
                    )
                } else if (currentIncomingEventId != null) {
                    val eventId = currentIncomingEventId!!
                    val phone = currentIncomingPhone ?: "অজানা নাম্বার"
                    val startedMs = incomingRingingStartedMs.takeIf { it > 0L } ?: now
                    val answeredMs = incomingAnsweredMs
                    currentIncomingEventId = null
                    currentIncomingPhone = null
                    incomingRingingStartedMs = 0L
                    incomingAnsweredMs = 0L

                    if (prevState == TelephonyManager.EXTRA_STATE_RINGING && answeredMs == 0L) {
                        // Missed incoming call! Report to panel + create callback ticket
                        val nextMissed = store.incrementMissed()
                        firestore.reportMissedCallAndTicket(
                            tenantId = tenantId,
                            gatewayKey = gatewayKey,
                            eventId = eventId,
                            phone = phone,
                            startedAtMs = startedMs,
                            todayMissed = nextMissed
                        )
                        store.addRecentCall(
                            RecentGatewayCall(
                                id = eventId,
                                phone = phone,
                                customerName = null,
                                direction = "inbound",
                                status = "missed",
                                durationSeconds = 0,
                                timestampMs = now
                            )
                        )
                    } else {
                        val talkSeconds = if (answeredMs > 0L) {
                            ((now - answeredMs) / 1000L).toInt().coerceAtLeast(0)
                        } else 0
                        firestore.reportIncomingCall(
                            gatewayKey = gatewayKey,
                            eventId = eventId,
                            phone = phone,
                            status = "ended",
                            callState = "idle",
                            durationSeconds = talkSeconds
                        )
                        firestore.logSimCallHistory(
                            tenantId = tenantId,
                            gatewayKey = gatewayKey,
                            direction = "inbound",
                            status = "completed",
                            phone = phone,
                            durationSeconds = talkSeconds,
                            startedAtMs = startedMs,
                            summary = "SIM নাম্বারে ইনকামিং কল (হ্যান্ডসেটে কথা হয়েছে)"
                        )
                        store.addRecentCall(
                            RecentGatewayCall(
                                id = eventId,
                                phone = phone,
                                customerName = null,
                                direction = "inbound",
                                status = "completed",
                                durationSeconds = talkSeconds,
                                timestampMs = now
                            )
                        )
                    }
                }

                publishLocalUiState(isOnline = true, callState = "idle")
                updateNotification()
            }
        }
    }

    private fun computeCallState(): String {
        return when {
            currentOutboundCmd != null && outboundAnsweredMs > 0L -> "in_call"
            currentOutboundCmd != null -> "dialing"
            currentIncomingEventId != null && incomingAnsweredMs > 0L -> "in_call"
            currentIncomingEventId != null -> "incoming_ringing"
            else -> "idle"
        }
    }

    private fun publishLocalUiState(
        isOnline: Boolean,
        callState: String,
        lastHeartbeatAtMs: Long = GatewayRuntimeBus.uiState.value.lastHeartbeatAtMs,
        lastSyncError: String? = null
    ) {
        val sim = simProvider.resolveSelectedSim(store.getSelectedSimSubscriptionId(), store.getSelectedSimSlot())
        GatewayRuntimeBus.updateState {
            it.copy(
                isPaired = store.isPaired(),
                tenantId = store.getTenantId().orEmpty(),
                businessName = store.getBusinessName(),
                deviceModel = simProvider.getDeviceModelLabel(),
                simNumber = sim?.phoneNumber.orEmpty(),
                operatorName = sim?.carrierName.orEmpty(),
                activeSimSlot = sim?.slotIndex ?: store.getSelectedSimSlot(),
                batteryLevel = simProvider.getBatteryLevel(),
                signalLevel = simProvider.getSignalLevel(),
                isOnline = isOnline,
                paused = store.isPaused(),
                callState = callState,
                activeCallPhone = currentOutboundCmd?.phone ?: currentIncomingPhone,
                activeCallName = currentOutboundCmd?.customerName,
                lastHeartbeatAtMs = lastHeartbeatAtMs,
                lastSyncError = lastSyncError,
                todayOutgoing = store.getTodayOutgoing(),
                todayIncoming = store.getTodayIncoming(),
                todayMissed = store.getTodayMissed(),
                dailyDialCount = store.getDailyDialCount(),
                dailyDialLimit = store.getDailyDialLimit(),
                recentCalls = store.getRecentCalls()
            )
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Xona SIM গেটওয়ে সক্রিয় সেবা",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "প্যানেল থেকে SIM কল এবং মিসড কল সিঙ্ক চালু রাখে"
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val toggleIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, GatewayForegroundService::class.java).apply { action = ACTION_TOGGLE_PAUSE },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val paused = store.isPaused()
        val statusText = when {
            paused -> "বিরতিতে আছে · নতুন কল যাবে না"
            currentOutboundCmd != null -> "কল চলছে: ${currentOutboundCmd?.phone}"
            currentIncomingPhone != null -> "ইনকামিং কল: $currentIncomingPhone"
            else -> "অনলাইন · প্যানেল কমান্ডের জন্য প্রস্তুত"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("Xona SIM Gateway · ${store.getBusinessName().ifBlank { "সক্রিয়" }}")
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(
                0,
                if (paused) "পুনরায় চালু করুন" else "বিরতি দিন",
                toggleIntent
            )
            .build()
    }

    private fun promoteToForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        nm.notify(NOTIFICATION_ID, buildNotification())
    }

    companion object {
        private const val CHANNEL_ID = "xona_sim_gateway_service"
        private const val NOTIFICATION_ID = 4201
        private const val HEARTBEAT_INTERVAL_MS = 30_000L
        private const val POLL_INTERVAL_MS = 2_500L

        const val ACTION_START = "com.xona.simgateway.START"
        const val ACTION_SYNC_NOW = "com.xona.simgateway.SYNC_NOW"
        const val ACTION_TOGGLE_PAUSE = "com.xona.simgateway.TOGGLE_PAUSE"
        const val ACTION_STOP_UNPAIRED = "com.xona.simgateway.STOP_UNPAIRED"
        const val ACTION_PHONE_STATE_CHANGED = "com.xona.simgateway.PHONE_STATE_CHANGED"
        const val ACTION_CALLBACK_LOCAL = "com.xona.simgateway.CALLBACK_LOCAL"

        const val EXTRA_PHONE_STATE = "extra_phone_state"
        const val EXTRA_INCOMING_NUMBER = "extra_incoming_number"
        const val EXTRA_CALLBACK_PHONE = "extra_callback_phone"

        fun start(context: Context, action: String = ACTION_START) {
            val intent = Intent(context, GatewayForegroundService::class.java).apply {
                this.action = action
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun dialLocalCallback(context: Context, phone: String) {
            val intent = Intent(context, GatewayForegroundService::class.java).apply {
                action = ACTION_CALLBACK_LOCAL
                putExtra(EXTRA_CALLBACK_PHONE, phone)
            }
            ContextCompat.startForegroundService(context, intent)
        }
    }
}
