package com.xona.simgateway.service

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import com.xona.simgateway.data.SimSlotInfo

data class DialAttemptResult(
    val launchedDirectCall: Boolean,
    val openedDialerFallback: Boolean,
    val errorBangla: String? = null
)

class SimInfoProvider(private val context: Context) {

    fun getDeviceModelLabel(): String {
        val brand = Build.MANUFACTURER.orEmpty().trim()
        val model = Build.MODEL.orEmpty().trim()
        return if (model.startsWith(brand, ignoreCase = true)) {
            model.ifBlank { "Android Device" }
        } else {
            "$brand $model".trim().ifBlank { "Android Device" }
        }
    }

    fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }

    fun canDrawOverlays(): Boolean = Settings.canDrawOverlays(context)

    fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    fun getBatteryLevel(): Int {
        val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager ?: return -1
        val pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        return if (pct in 0..100) pct else -1
    }

    fun getSignalLevel(): Int {
        if (!hasPermission(Manifest.permission.READ_PHONE_STATE)) return -1
        return try {
            val tm = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
                ?: return -1
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val lvl = tm.signalStrength?.level ?: -1
                if (lvl in 0..4) lvl else -1
            } else {
                -1
            }
        } catch (_: Throwable) {
            -1
        }
    }

    @SuppressLint("MissingPermission")
    fun getActiveSims(): List<SimSlotInfo> {
        if (!hasPermission(Manifest.permission.READ_PHONE_STATE)) {
            return emptyList()
        }
        return try {
            val subMgr = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
                ?: return emptyList()
            val list = subMgr.activeSubscriptionInfoList.orEmpty()
            val canReadNumbers = hasPermission(Manifest.permission.READ_PHONE_NUMBERS)
            list.sortedBy { it.simSlotIndex }.map { info ->
                val rawNum = try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && canReadNumbers) {
                        subMgr.getPhoneNumber(info.subscriptionId)
                    } else {
                        @Suppress("DEPRECATION")
                        info.number
                    }
                } catch (_: Throwable) {
                    null
                }
                SimSlotInfo(
                    subscriptionId = info.subscriptionId,
                    slotIndex = (info.simSlotIndex + 1).coerceIn(1, 2),
                    carrierName = info.carrierName?.toString()?.takeIf { it.isNotBlank() }
                        ?: info.displayName?.toString()?.takeIf { it.isNotBlank() }
                        ?: "SIM ${info.simSlotIndex + 1}",
                    phoneNumber = rawNum?.trim()?.takeIf { it.isNotBlank() }
                )
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    fun resolveSelectedSim(preferredSubId: Int, preferredSlot: Int): SimSlotInfo? {
        val sims = getActiveSims()
        if (sims.isEmpty()) return null
        if (preferredSubId >= 0) {
            sims.firstOrNull { it.subscriptionId == preferredSubId }?.let { return it }
        }
        sims.firstOrNull { it.slotIndex == preferredSlot }?.let { return it }
        return sims.first()
    }

    /**
     * Auto-dials via the selected SIM slot using TelecomManager.placeCall when CALL_PHONE
     * is granted. If CALL_PHONE is denied, degrades honestly by opening ACTION_DIAL and
     * reporting that direct auto-dial permission is missing.
     */
    @SuppressLint("MissingPermission")
    fun dialNumber(phone: String, preferredSubId: Int, preferredSlot: Int): DialAttemptResult {
        val uri = Uri.fromParts("tel", phone, null)

        if (!hasPermission(Manifest.permission.CALL_PHONE)) {
            return try {
                val dialIntent = Intent(Intent.ACTION_DIAL, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(dialIntent)
                DialAttemptResult(
                    launchedDirectCall = false,
                    openedDialerFallback = true,
                    errorBangla = "CALL_PHONE অনুমতি না থাকায় শুধু ডায়ালপ্যাড খোলা হয়েছে (অটো-ডায়াল হয়নি)"
                )
            } catch (e: Throwable) {
                DialAttemptResult(
                    launchedDirectCall = false,
                    openedDialerFallback = false,
                    errorBangla = e.message ?: "ডায়ালার খোলা যায়নি"
                )
            }
        }

        return try {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            val handle = findPhoneAccountHandle(telecom, preferredSubId, preferredSlot)

            if (telecom != null && handle != null) {
                val extras = Bundle().apply {
                    putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle)
                }
                telecom.placeCall(uri, extras)
                DialAttemptResult(launchedDirectCall = true, openedDialerFallback = false)
            } else {
                val callIntent = Intent(Intent.ACTION_CALL, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (preferredSlot in 1..2) {
                        val zeroBased = preferredSlot - 1
                        putExtra("com.android.phone.extra.slot", zeroBased)
                        putExtra("simSlot", zeroBased)
                    }
                    if (preferredSubId >= 0) {
                        putExtra("android.telecom.extra.PHONE_ACCOUNT_HANDLE", handle)
                    }
                }
                context.startActivity(callIntent)
                DialAttemptResult(launchedDirectCall = true, openedDialerFallback = false)
            }
        } catch (e: Throwable) {
            DialAttemptResult(
                launchedDirectCall = false,
                openedDialerFallback = false,
                errorBangla = e.message ?: "SIM কল শুরু করা যায়নি"
            )
        }
    }

    @SuppressLint("MissingPermission")
    private fun findPhoneAccountHandle(
        telecom: TelecomManager?,
        preferredSubId: Int,
        preferredSlot: Int
    ): PhoneAccountHandle? {
        if (telecom == null || !hasPermission(Manifest.permission.READ_PHONE_STATE)) return null
        return try {
            val accounts = telecom.callCapablePhoneAccounts.orEmpty()
            if (accounts.isEmpty()) return null
            if (preferredSubId >= 0) {
                accounts.firstOrNull { handle ->
                    handle.id.contains(preferredSubId.toString())
                }?.let { return it }
            }
            val zeroBased = (preferredSlot - 1).coerceIn(0, accounts.lastIndex)
            accounts[zeroBased]
        } catch (_: Throwable) {
            null
        }
    }
}
