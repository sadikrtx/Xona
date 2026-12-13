package com.xona.staffapp

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.PhoneCallback
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.xona.staffapp.data.CallbackChannel
import com.xona.staffapp.data.DeepLinkPayload
import com.xona.staffapp.data.FirebaseAuthRestClient
import com.xona.staffapp.data.FirestoreStaffClient
import com.xona.staffapp.data.FirstAnswerResult
import com.xona.staffapp.data.SecureAuthStore
import com.xona.staffapp.data.StaffAvailability
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.data.StaffSession
import com.xona.staffapp.service.StaffPresenceService
import com.xona.staffapp.service.StaffRuntimeBus
import com.xona.staffapp.service.StaffRuntimeState
import com.xona.staffapp.ui.CallbacksScreen
import com.xona.staffapp.ui.HistoryScreen
import com.xona.staffapp.ui.HomePresenceScreen
import com.xona.staffapp.ui.IncomingCallActivity
import com.xona.staffapp.ui.LoginScreen
import com.xona.staffapp.ui.SettingsScreen
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaStaffTheme
import com.xona.staffapp.ui.theme.XonaSurface
import com.xona.staffapp.ui.theme.XonaTeal
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private lateinit var store: SecureAuthStore
    private val authClient = FirebaseAuthRestClient()
    private val firestore = FirestoreStaffClient()
    private var incomingDeepLink by mutableStateOf<DeepLinkPayload?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = SecureAuthStore(applicationContext)
        parseIntentDeepLink(intent)

        val saved = store.loadSession()
        if (saved != null) {
            StaffRuntimeBus.update { it.copy(session = saved, missedRingAlert = store.getLastMissedRingAlert()) }
            StaffPresenceService.start(applicationContext)
        }

        setContent {
            XonaStaffTheme {
                XonaStaffRoot()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        parseIntentDeepLink(intent)
    }

    private fun parseIntentDeepLink(intent: Intent?) {
        val raw = intent?.dataString ?: return
        incomingDeepLink = StaffDomainLogic.parseDeepLinkOrQr(raw)
    }

    @Composable
    private fun XonaStaffRoot() {
        val runtime by StaffRuntimeBus.state.collectAsState()
        val scope = rememberCoroutineScope()

        var selectedTab by remember { mutableIntStateOf(0) }
        var statusToast by remember { mutableStateOf<String?>(null) }
        var callbackFeedback by remember { mutableStateOf<String?>(null) }
        var takingOverCallId by remember { mutableStateOf<String?>(null) }

        val session = runtime.session

        // Route automatically to full-screen IncomingCallActivity if a call is ringing or active
        LaunchedEffect(runtime.ringingCall?.callId, runtime.activeCall?.callId) {
            if (runtime.ringingCall != null || runtime.activeCall != null) {
                val i = Intent(this@MainActivity, IncomingCallActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                }
                startActivity(i)
            }
        }

        if (session == null) {
            LoginScreen(
                initialDeepLink = incomingDeepLink,
                revokedBanner = runtime.revokedMessage,
                onSignedIn = { signedInSession: StaffSession ->
                    incomingDeepLink = null
                    StaffRuntimeBus.update {
                        StaffRuntimeState(
                            session = signedInSession,
                            missedRingAlert = store.getLastMissedRingAlert()
                        )
                    }
                    StaffPresenceService.start(applicationContext)
                }
            )
            return
        }

        val activeChannel = StaffDomainLogic.resolveCallbackChannel(
            sipConfigured = session.sipConfigured,
            simGatewayOnline = session.simGatewayOnline
        )

        Scaffold(
            containerColor = XonaDarkBg,
            bottomBar = {
                NavigationBar(containerColor = XonaSurface) {
                    val items = listOf(
                        Triple(0, "হোম", Icons.Rounded.Home),
                        Triple(1, "কলব্যাক", Icons.Rounded.PhoneCallback),
                        Triple(2, "ইতিহাস", Icons.Rounded.History),
                        Triple(3, "সেটিংস", Icons.Rounded.Settings)
                    )
                    items.forEach { (idx, label, icon) ->
                        NavigationBarItem(
                            selected = selectedTab == idx,
                            onClick = { selectedTab = idx },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label, fontSize = 11.sp, fontWeight = FontWeight.SemiBold) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = XonaMarigold,
                                selectedTextColor = XonaMarigold,
                                unselectedIconColor = XonaMuted,
                                unselectedTextColor = XonaMuted,
                                indicatorColor = XonaTeal.copy(alpha = 0.45f)
                            )
                        )
                    }
                }
            }
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                when (selectedTab) {
                    0 -> HomePresenceScreen(
                        session = session,
                        peers = runtime.ringGroupPeers,
                        liveAiCalls = runtime.liveAiCalls,
                        missedRingAlert = runtime.missedRingAlert,
                        lostToBanner = runtime.lostToBanner,
                        statusToast = statusToast,
                        takingOverCallId = takingOverCallId,
                        onSelectAvailability = { nextAvail: StaffAvailability ->
                            store.updateAvailability(nextAvail)
                            val updated = session.copy(availability = nextAvail)
                            StaffRuntimeBus.update { it.copy(session = updated) }
                            scope.launch {
                                val fresh = firestore.ensureFreshToken(store, authClient) ?: updated
                                firestore.registerOrHeartbeatDevice(fresh.copy(availability = nextAvail))
                                statusToast = "আপনার অবস্থা “${nextAvail.labelBn}” হিসেবে আপডেট হয়েছে"
                            }
                        },
                        onTakeoverAiCall = { aiCall ->
                            takingOverCallId = aiCall.callId
                            scope.launch {
                                val fresh = firestore.ensureFreshToken(store, authClient)
                                if (fresh == null) {
                                    takingOverCallId = null
                                    return@launch
                                }
                                when (val res = firestore.takeoverLiveAiCall(fresh, aiCall)) {
                                    is FirstAnswerResult.Won -> {
                                        store.updateAvailability(StaffAvailability.BUSY)
                                        StaffRuntimeBus.update {
                                            it.copy(
                                                session = fresh.copy(availability = StaffAvailability.BUSY),
                                                activeCall = res.call
                                            )
                                        }
                                    }
                                    is FirstAnswerResult.LostToOther -> {
                                        StaffRuntimeBus.update {
                                            it.copy(lostToBanner = "কলটি ${res.winnerName} ধরেছেন")
                                        }
                                    }
                                    else -> {
                                        statusToast = "লাইভ কলটি টেকওভার করা যায়নি"
                                    }
                                }
                                takingOverCallId = null
                            }
                        },
                        onDismissMissedAlert = {
                            store.dismissMissedRingAlert()
                            StaffRuntimeBus.update { it.copy(missedRingAlert = null) }
                        },
                        onDismissLostBanner = {
                            StaffRuntimeBus.update { it.copy(lostToBanner = null) }
                        }
                    )

                    1 -> CallbacksScreen(
                        callbacks = runtime.callbacks,
                        activeChannel = activeChannel,
                        actionFeedback = callbackFeedback,
                        onOneTapCallback = { ticket ->
                            scope.launch {
                                val cleanPhone = StaffDomainLogic.normalizeBdPhone(ticket.customerPhone)
                                when (activeChannel) {
                                    CallbackChannel.SIM_GATEWAY -> {
                                        val fresh = firestore.ensureFreshToken(store, authClient) ?: session
                                        val sent = firestore.triggerSimGatewayCallback(fresh, cleanPhone, ticket.customerName)
                                        callbackFeedback = if (sent) {
                                            "নিজের SIM গেটওয়েতে $cleanPhone নাম্বারে কল কমান্ড পাঠানো হয়েছে"
                                        } else {
                                            openPhoneDialer(cleanPhone)
                                            "SIM গেটওয়ে ব্যস্ত — ফোনের ডায়ালার খোলা হয়েছে"
                                        }
                                    }
                                    CallbackChannel.SIP_096, CallbackChannel.DEVICE_TEL -> {
                                        openPhoneDialer(cleanPhone)
                                        callbackFeedback = if (activeChannel == CallbackChannel.SIP_096) {
                                            "$cleanPhone ডায়ালার খোলা হয়েছে (096 প্যানেল ডায়ালারও ব্যবহার করতে পারবেন)"
                                        } else {
                                            "$cleanPhone নাম্বারে কল করার জন্য ফোনের ডায়ালার খোলা হয়েছে"
                                        }
                                    }
                                }
                            }
                        },
                        onMarkDone = { ticket, note ->
                            scope.launch {
                                val fresh = firestore.ensureFreshToken(store, authClient) ?: session
                                val ok = firestore.markCallbackDone(fresh, ticket, note)
                                if (ok) {
                                    val refreshed = firestore.fetchPendingCallbacks(fresh)
                                    StaffRuntimeBus.update { it.copy(callbacks = refreshed) }
                                    callbackFeedback = "${ticket.customerPhone} কলব্যাক সম্পন্ন হিসেবে সংরক্ষিত হয়েছে"
                                } else {
                                    callbackFeedback = "কলব্যাক আপডেট করা যায়নি — আবার চেষ্টা করুন"
                                }
                            }
                        }
                    )

                    2 -> HistoryScreen(entries = runtime.todayHistory)

                    3 -> SettingsScreen(
                        session = session,
                        telecomRegistered = runtime.telecomRegistered,
                        onLogout = {
                            scope.launch {
                                val fresh = firestore.ensureFreshToken(store, authClient) ?: session
                                firestore.clearDeviceOnLogout(fresh)
                                StaffPresenceService.stop(applicationContext)
                                store.clearSession()
                                StaffRuntimeBus.update { StaffRuntimeState() }
                            }
                        }
                    )
                }
            }
        }
    }

    private fun openPhoneDialer(phone: String) {
        val dialIntent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone"))
        runCatching { startActivity(dialIntent) }
    }
}
