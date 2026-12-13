package com.xona.simgateway

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.Settings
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.xona.simgateway.data.BdPhoneValidator
import com.xona.simgateway.data.FirestoreRestClient
import com.xona.simgateway.data.PairingLookupResult
import com.xona.simgateway.data.SecureStore
import com.xona.simgateway.service.GatewayForegroundService
import com.xona.simgateway.service.GatewayRuntimeBus
import com.xona.simgateway.service.SimInfoProvider
import com.xona.simgateway.ui.HomeScreen
import com.xona.simgateway.ui.PairingScreen
import com.xona.simgateway.ui.PermissionChecklistItem
import com.xona.simgateway.ui.PermissionsScreen
import com.xona.simgateway.ui.QrScannerDialog
import com.xona.simgateway.ui.SettingsScreen
import com.xona.simgateway.ui.theme.XonaColors
import com.xona.simgateway.ui.theme.XonaTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            XonaTheme {
                XonaSimGatewayApp()
            }
        }
    }
}

@Composable
private fun XonaSimGatewayApp() {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()

    val store = remember { SecureStore(context.applicationContext) }
    val simProvider = remember { SimInfoProvider(context.applicationContext) }
    val firestore = remember { FirestoreRestClient() }

    val liveState by GatewayRuntimeBus.uiState.collectAsState()
    var isPaired by remember { mutableStateOf(store.isPaired()) }
    var selectedTab by remember { mutableIntStateOf(0) } // 0=হোম, 1=অনুমতি, 2=সেটিংস
    var permRefreshTick by remember { mutableIntStateOf(0) }

    // Pairing flow state
    var codeInput by remember { mutableStateOf("") }
    var pendingLookup by remember { mutableStateOf<PairingLookupResult?>(null) }
    var pairingLoading by remember { mutableStateOf(false) }
    var pairingError by remember { mutableStateOf<String?>(null) }
    var showQrScanner by remember { mutableStateOf(false) }
    var unpairing by remember { mutableStateOf(false) }

    // Refresh permissions & SIM list whenever Activity resumes
    LaunchedEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                permRefreshTick++
                isPaired = store.isPaired()
                if (isPaired) {
                    GatewayForegroundService.start(context, GatewayForegroundService.ACTION_SYNC_NOW)
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
    }

    // Keep pairing state in sync if remotely unpaired by service
    LaunchedEffect(liveState.isPaired) {
        if (!store.isPaired() && isPaired) {
            isPaired = false
        }
    }

    // Start foreground service automatically when paired
    LaunchedEffect(isPaired) {
        if (isPaired) {
            GatewayForegroundService.start(context)
        }
    }

    val runtimePermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        permRefreshTick++
        if (store.isPaired()) {
            GatewayForegroundService.start(context, GatewayForegroundService.ACTION_SYNC_NOW)
        }
    }

    val cameraForQrLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        permRefreshTick++
        if (granted) {
            showQrScanner = true
        } else {
            pairingError = "ক্যামেরা অনুমতি না দিলে QR স্ক্যান করা যাবে না — নিচে ৮ অক্ষরের কোডটি হাতে লিখে যুক্ত করুন।"
        }
    }

    val activeSims = remember(permRefreshTick) { simProvider.getActiveSims() }
    val hasCallPhone = remember(permRefreshTick) { simProvider.hasPermission(Manifest.permission.CALL_PHONE) }
    val hasPhoneState = remember(permRefreshTick) { simProvider.hasPermission(Manifest.permission.READ_PHONE_STATE) }
    val hasPhoneNumbers = remember(permRefreshTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            simProvider.hasPermission(Manifest.permission.READ_PHONE_NUMBERS)
        } else true
    }
    val hasNotifications = remember(permRefreshTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            simProvider.hasPermission(Manifest.permission.POST_NOTIFICATIONS)
        } else true
    }
    val hasOverlay = remember(permRefreshTick) { simProvider.canDrawOverlays() }
    val isIgnoringBatteryOpt = remember(permRefreshTick) { simProvider.isIgnoringBatteryOptimizations() }

    val missingCoreCount = listOf(hasCallPhone, hasPhoneState, hasNotifications).count { !it }

    @SuppressLint("BatteryLife")
    fun requestBatteryExemption() {
        try {
            val intent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:${context.packageName}")
            ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            context.startActivity(intent)
        } catch (_: Throwable) {
            val fallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(fallback)
        }
    }

    fun openAppDetailsSettings() {
        val intent = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:${context.packageName}")
        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        context.startActivity(intent)
    }

    fun openOverlaySettings() {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:${context.packageName}")
        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        context.startActivity(intent)
    }

    fun performCodeLookup(rawInput: String) {
        val code = BdPhoneValidator.extractPairingCode(rawInput)
        if (code == null) {
            pairingError = "সঠিক ৮ অক্ষরের পেয়ারিং কোড দিন (যেমন: ABCD-1234)"
            return
        }
        pairingError = null
        pairingLoading = true
        scope.launch {
            val res = firestore.lookupPairingCode(code)
            pairingLoading = false
            res.onSuccess { lookup ->
                pendingLookup = lookup
                codeInput = BdPhoneValidator.formatPairingCodeDisplay(code)
            }.onFailure { err ->
                pairingError = err.message ?: "কোড যাচাই করা যায়নি"
            }
        }
    }

    if (!isPaired) {
        PairingScreen(
            codeInput = codeInput,
            onCodeInputChange = {
                codeInput = it
                pairingError = null
            },
            pendingLookup = pendingLookup,
            loading = pairingLoading,
            errorMessage = pairingError,
            onScanQrClick = {
                if (simProvider.hasPermission(Manifest.permission.CAMERA)) {
                    showQrScanner = true
                } else {
                    cameraForQrLauncher.launch(Manifest.permission.CAMERA)
                }
            },
            onLookupCodeClick = { performCodeLookup(codeInput) },
            onConfirmPairClick = {
                val lookup = pendingLookup ?: return@PairingScreen
                pairingLoading = true
                pairingError = null
                scope.launch {
                    val gatewayKey = BdPhoneValidator.generateGatewayKey(48)
                    val deviceId = store.getOrCreateDeviceId()
                    val sim = simProvider.resolveSelectedSim(
                        store.getSelectedSimSubscriptionId(),
                        store.getSelectedSimSlot()
                    )
                    val res = firestore.claimPairingAtomic(
                        lookup = lookup,
                        gatewayKey = gatewayKey,
                        deviceId = deviceId,
                        deviceModel = simProvider.getDeviceModelLabel(),
                        simNumber = sim?.phoneNumber,
                        operatorName = sim?.carrierName,
                        activeSimSlot = sim?.slotIndex ?: store.getSelectedSimSlot(),
                        batteryLevel = simProvider.getBatteryLevel().takeIf { it >= 0 },
                        signalLevel = simProvider.getSignalLevel().takeIf { it >= 0 },
                        dailyDialLimit = store.getDailyDialLimit()
                    )
                    pairingLoading = false
                    res.onSuccess {
                        store.savePairing(
                            gatewayKey = gatewayKey,
                            tenantId = lookup.tenantId,
                            businessName = lookup.businessName,
                            deviceId = deviceId
                        )
                        pendingLookup = null
                        codeInput = ""
                        isPaired = true
                        selectedTab = if (missingCoreCount > 0) 1 else 0
                        GatewayForegroundService.start(context)
                    }.onFailure { err ->
                        pairingError = err.message ?: "পেয়ারিং সম্পন্ন করা যায়নি"
                    }
                }
            },
            onCancelLookupClick = {
                pendingLookup = null
                pairingError = null
            }
        )

        if (showQrScanner) {
            QrScannerDialog(
                onCodeScanned = { code ->
                    showQrScanner = false
                    codeInput = BdPhoneValidator.formatPairingCodeDisplay(code)
                    performCodeLookup(code)
                },
                onDismiss = { showQrScanner = false }
            )
        }
        return
    }

    // PAIRED MAIN SHELL
    val permissionItems = listOf(
        PermissionChecklistItem(
            id = "call_phone",
            titleBn = "সরাসরি কল ডায়াল (CALL_PHONE)",
            whyNeededBn = "প্যানেল থেকে কমান্ড এলে আপনার বাছাই করা SIM দিয়ে অটো-ডায়াল শুরু করতে।",
            degradedIfDeniedBn = "অটো-ডায়াল কাজ করবে না; শুধু ডায়ালপ্যাড খুলবে ও হাতে কল বাটন চাপতে হবে।",
            granted = hasCallPhone,
            onRequest = { runtimePermLauncher.launch(arrayOf(Manifest.permission.CALL_PHONE)) }
        ),
        PermissionChecklistItem(
            id = "phone_state",
            titleBn = "কল অবস্থা ও SIM তথ্য (READ_PHONE_STATE)",
            whyNeededBn = "কল রিং, রিসিভ, শেষ এবং মিসড কল শনাক্ত করে প্যানেলে রিপোর্ট পাঠাতে ও Dual-SIM তালিকা দেখতে।",
            degradedIfDeniedBn = "মিসড কল টিকেট, কল আউটকাম এবং Dual-SIM বাছাই কাজ করবে না।",
            granted = hasPhoneState && hasPhoneNumbers,
            onRequest = {
                val perms = mutableListOf(Manifest.permission.READ_PHONE_STATE)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    perms.add(Manifest.permission.READ_PHONE_NUMBERS)
                }
                runtimePermLauncher.launch(perms.toTypedArray())
            }
        ),
        PermissionChecklistItem(
            id = "notifications",
            titleBn = "সক্রিয় সার্ভিস নোটিফিকেশন",
            whyNeededBn = "অ্যাপ ব্যাকগ্রাউন্ডে অনলাইন আছে তা দেখাতে এবং দ্রুত বিরতি/চালু বাটন রাখতে।",
            degradedIfDeniedBn = "স্ট্যাটাস নোটিফিকেশন ও ইন-কল তথ্য ব্যানার দেখা যাবে না।",
            granted = hasNotifications,
            onRequest = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    runtimePermLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                }
            }
        ),
        PermissionChecklistItem(
            id = "overlay",
            titleBn = "ইন-কল কাস্টমার কার্ড (Display Over Apps)",
            whyNeededBn = "কল চলাকালীন স্ক্রিনের উপরে কাস্টমারের নাম, অর্ডার আইডি ও প্যানেল নোট দেখাতে।",
            degradedIfDeniedBn = "ফ্লোটিং কার্ডের বদলে সাধারণ নোটিফিকেশনে কাস্টমারের তথ্য দেখানো হবে।",
            granted = hasOverlay,
            onRequest = { openOverlaySettings() }
        ),
        PermissionChecklistItem(
            id = "battery",
            titleBn = "ব্যাটারি অপটিমাইজেশন ছাড়",
            whyNeededBn = "ফোনের স্ক্রিন বন্ধ থাকলেও ৩০ সেকেন্ড পরপর হার্টবিট ও প্যানেল কমান্ড সচল রাখতে।",
            degradedIfDeniedBn = "কয়েক মিনিট পর Android ব্যাকগ্রাউন্ড সার্ভিস ঘুম পাড়িয়ে দিলে প্যানেল অফলাইন দেখাবে।",
            granted = isIgnoringBatteryOpt,
            onRequest = { requestBatteryExemption() }
        )
    )

    Scaffold(
        containerColor = XonaColors.DarkBg,
        bottomBar = {
            NavigationBar(
                containerColor = XonaColors.Surface,
                contentColor = XonaColors.Ivory
            ) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.Home, contentDescription = null) },
                    label = { Text("হোম", fontSize = 12.sp, fontWeight = FontWeight.Bold) },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = XonaColors.DarkBg,
                        selectedTextColor = XonaColors.Marigold,
                        indicatorColor = XonaColors.Marigold,
                        unselectedIconColor = XonaColors.MutedTeal,
                        unselectedTextColor = XonaColors.MutedTeal
                    )
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Default.Security, contentDescription = null) },
                    label = {
                        Text(
                            text = if (missingCoreCount > 0) "অনুমতি ($missingCoreCount)" else "অনুমতি",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                    },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = XonaColors.DarkBg,
                        selectedTextColor = XonaColors.Marigold,
                        indicatorColor = XonaColors.Marigold,
                        unselectedIconColor = XonaColors.MutedTeal,
                        unselectedTextColor = XonaColors.MutedTeal
                    )
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("সেটিংস", fontSize = 12.sp, fontWeight = FontWeight.Bold) },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = XonaColors.DarkBg,
                        selectedTextColor = XonaColors.Marigold,
                        indicatorColor = XonaColors.Marigold,
                        unselectedIconColor = XonaColors.MutedTeal,
                        unselectedTextColor = XonaColors.MutedTeal
                    )
                )
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.padding(innerPadding)) {
            when (selectedTab) {
                0 -> HomeScreen(
                    state = liveState.copy(
                        isPaired = true,
                        businessName = store.getBusinessName(),
                        deviceModel = simProvider.getDeviceModelLabel(),
                        paused = store.isPaused(),
                        dailyDialLimit = store.getDailyDialLimit(),
                        dailyDialCount = store.getDailyDialCount(),
                        todayOutgoing = store.getTodayOutgoing(),
                        todayIncoming = store.getTodayIncoming(),
                        todayMissed = store.getTodayMissed(),
                        recentCalls = store.getRecentCalls()
                    ),
                    missingCorePermissionsCount = missingCoreCount,
                    batteryOptimized = !isIgnoringBatteryOpt,
                    onTogglePause = {
                        GatewayForegroundService.start(context, GatewayForegroundService.ACTION_TOGGLE_PAUSE)
                    },
                    onSyncNow = {
                        GatewayForegroundService.start(context, GatewayForegroundService.ACTION_SYNC_NOW)
                    },
                    onOneTapCallback = { phone ->
                        GatewayForegroundService.dialLocalCallback(context, phone)
                    },
                    onOpenPermissions = { selectedTab = 1 },
                    onOpenSettings = { selectedTab = 2 }
                )

                1 -> PermissionsScreen(items = permissionItems)

                else -> SettingsScreen(
                    sims = activeSims,
                    selectedSubId = store.getSelectedSimSubscriptionId(),
                    selectedSlot = store.getSelectedSimSlot(),
                    dailyDialLimit = store.getDailyDialLimit(),
                    isIgnoringBatteryOpt = isIgnoringBatteryOpt,
                    unpairing = unpairing,
                    onSelectSim = { sim ->
                        store.setSelectedSim(sim.subscriptionId, sim.slotIndex)
                        permRefreshTick++
                        GatewayForegroundService.start(context, GatewayForegroundService.ACTION_SYNC_NOW)
                    },
                    onChangeDailyLimit = { newLimit ->
                        store.setDailyDialLimit(newLimit)
                        permRefreshTick++
                        GatewayForegroundService.start(context, GatewayForegroundService.ACTION_SYNC_NOW)
                    },
                    onRequestBatteryExemption = { requestBatteryExemption() },
                    onOpenAppSettings = { openAppDetailsSettings() },
                    onConfirmUnpair = {
                        if (unpairing) return@SettingsScreen
                        val tId = store.getTenantId()
                        val gKey = store.getGatewayKey()
                        unpairing = true
                        scope.launch {
                            if (!tId.isNullOrBlank() && !gKey.isNullOrBlank()) {
                                firestore.unpairGateway(tId, gKey)
                            }
                            store.clearPairing()
                            GatewayForegroundService.start(
                                context,
                                GatewayForegroundService.ACTION_STOP_UNPAIRED
                            )
                            unpairing = false
                            isPaired = false
                            selectedTab = 0
                        }
                    }
                )
            }
        }
    }
}
