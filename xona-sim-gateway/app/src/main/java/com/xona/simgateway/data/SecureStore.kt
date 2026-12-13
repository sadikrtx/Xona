package com.xona.simgateway.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject

/**
 * Encrypted local credential and configuration store backed by Android Keystore (AES256-GCM).
 * Stores the 256-bit gatewayKey, tenant link metadata, SIM selection, daily limit, and today's counters.
 */
class SecureStore(context: Context) {

    private val prefs: SharedPreferences = try {
        val masterKey = MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            context,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    } catch (_: Throwable) {
        // Fallback only if Keystore hardware is unavailable on an unusual ROM
        context.getSharedPreferences(PREFS_FALLBACK_NAME, Context.MODE_PRIVATE)
    }

    fun isPaired(): Boolean {
        return !getGatewayKey().isNullOrBlank() && !getTenantId().isNullOrBlank()
    }

    fun getGatewayKey(): String? = prefs.getString(KEY_GATEWAY_KEY, null)
    fun getTenantId(): String? = prefs.getString(KEY_TENANT_ID, null)
    fun getBusinessName(): String = prefs.getString(KEY_BUSINESS_NAME, "") ?: ""

    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString(KEY_DEVICE_ID, null)
        if (!existing.isNullOrBlank()) return existing
        val created = BdPhoneValidator.generateDeviceId()
        prefs.edit().putString(KEY_DEVICE_ID, created).apply()
        return created
    }

    fun savePairing(gatewayKey: String, tenantId: String, businessName: String, deviceId: String) {
        val today = BdPhoneValidator.todayDateKeyDhaka()
        prefs.edit()
            .putString(KEY_GATEWAY_KEY, gatewayKey)
            .putString(KEY_TENANT_ID, tenantId)
            .putString(KEY_BUSINESS_NAME, businessName)
            .putString(KEY_DEVICE_ID, deviceId)
            .putBoolean(KEY_PAUSED, false)
            .putString(KEY_DAILY_DATE, today)
            .putInt(KEY_DAILY_DIAL_COUNT, 0)
            .putInt(KEY_TODAY_OUTGOING, 0)
            .putInt(KEY_TODAY_INCOMING, 0)
            .putInt(KEY_TODAY_MISSED, 0)
            .apply()
    }

    fun clearPairing() {
        prefs.edit()
            .remove(KEY_GATEWAY_KEY)
            .remove(KEY_TENANT_ID)
            .remove(KEY_BUSINESS_NAME)
            .putBoolean(KEY_PAUSED, false)
            .apply()
    }

    fun isPaused(): Boolean = prefs.getBoolean(KEY_PAUSED, false)

    fun setPaused(paused: Boolean) {
        prefs.edit().putBoolean(KEY_PAUSED, paused).apply()
    }

    fun getSelectedSimSubscriptionId(): Int = prefs.getInt(KEY_SIM_SUB_ID, -1)

    fun getSelectedSimSlot(): Int = prefs.getInt(KEY_SIM_SLOT, 1)

    fun setSelectedSim(subscriptionId: Int, slotIndex: Int) {
        prefs.edit()
            .putInt(KEY_SIM_SUB_ID, subscriptionId)
            .putInt(KEY_SIM_SLOT, slotIndex.coerceIn(1, 2))
            .apply()
    }

    fun getDailyDialLimit(): Int = prefs.getInt(KEY_DAILY_LIMIT, DEFAULT_DAILY_LIMIT).coerceIn(1, 10000)

    fun setDailyDialLimit(limit: Int) {
        prefs.edit().putInt(KEY_DAILY_LIMIT, limit.coerceIn(1, 10000)).apply()
    }

    private fun ensureDateFresh(): String {
        val today = BdPhoneValidator.todayDateKeyDhaka()
        val storedDate = prefs.getString(KEY_DAILY_DATE, null)
        if (storedDate != today) {
            prefs.edit()
                .putString(KEY_DAILY_DATE, today)
                .putInt(KEY_DAILY_DIAL_COUNT, 0)
                .putInt(KEY_TODAY_OUTGOING, 0)
                .putInt(KEY_TODAY_INCOMING, 0)
                .putInt(KEY_TODAY_MISSED, 0)
                .apply()
        }
        return today
    }

    fun getDailyDateKey(): String = ensureDateFresh()

    fun getDailyDialCount(): Int {
        ensureDateFresh()
        return prefs.getInt(KEY_DAILY_DIAL_COUNT, 0)
    }

    fun getTodayOutgoing(): Int {
        ensureDateFresh()
        return prefs.getInt(KEY_TODAY_OUTGOING, 0)
    }

    fun getTodayIncoming(): Int {
        ensureDateFresh()
        return prefs.getInt(KEY_TODAY_INCOMING, 0)
    }

    fun getTodayMissed(): Int {
        ensureDateFresh()
        return prefs.getInt(KEY_TODAY_MISSED, 0)
    }

    fun incrementOutgoingDial(): Int {
        ensureDateFresh()
        val nextDial = prefs.getInt(KEY_DAILY_DIAL_COUNT, 0) + 1
        val nextOut = prefs.getInt(KEY_TODAY_OUTGOING, 0) + 1
        prefs.edit()
            .putInt(KEY_DAILY_DIAL_COUNT, nextDial)
            .putInt(KEY_TODAY_OUTGOING, nextOut)
            .apply()
        return nextDial
    }

    fun incrementIncoming(): Int {
        ensureDateFresh()
        val next = prefs.getInt(KEY_TODAY_INCOMING, 0) + 1
        prefs.edit().putInt(KEY_TODAY_INCOMING, next).apply()
        return next
    }

    fun incrementMissed(): Int {
        ensureDateFresh()
        val next = prefs.getInt(KEY_TODAY_MISSED, 0) + 1
        prefs.edit().putInt(KEY_TODAY_MISSED, next).apply()
        return next
    }

    fun addRecentCall(call: RecentGatewayCall) {
        val list = getRecentCalls().toMutableList()
        list.add(0, call)
        val trimmed = list.take(20)
        val arr = JSONArray()
        for (item in trimmed) {
            arr.put(
                JSONObject().apply {
                    put("id", item.id)
                    put("phone", item.phone)
                    put("customerName", item.customerName ?: JSONObject.NULL)
                    put("direction", item.direction)
                    put("status", item.status)
                    put("durationSeconds", item.durationSeconds)
                    put("timestampMs", item.timestampMs)
                }
            )
        }
        prefs.edit().putString(KEY_RECENT_CALLS, arr.toString()).apply()
    }

    fun getRecentCalls(): List<RecentGatewayCall> {
        val raw = prefs.getString(KEY_RECENT_CALLS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val result = mutableListOf<RecentGatewayCall>()
            for (i in 0 until arr.length()) {
                val obj = arr.getJSONObject(i)
                result.add(
                    RecentGatewayCall(
                        id = obj.optString("id"),
                        phone = obj.optString("phone"),
                        customerName = obj.optString("customerName").takeIf { it.isNotBlank() && it != "null" },
                        direction = obj.optString("direction", "outbound"),
                        status = obj.optString("status", "completed"),
                        durationSeconds = obj.optInt("durationSeconds", 0),
                        timestampMs = obj.optLong("timestampMs", 0L)
                    )
                )
            }
            result
        } catch (_: Throwable) {
            emptyList()
        }
    }

    companion object {
        private const val PREFS_NAME = "xona_sim_gateway_secure_v1"
        private const val PREFS_FALLBACK_NAME = "xona_sim_gateway_prefs_v1"
        private const val KEY_GATEWAY_KEY = "gateway_key"
        private const val KEY_TENANT_ID = "tenant_id"
        private const val KEY_BUSINESS_NAME = "business_name"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_PAUSED = "paused"
        private const val KEY_SIM_SUB_ID = "sim_sub_id"
        private const val KEY_SIM_SLOT = "sim_slot"
        private const val KEY_DAILY_LIMIT = "daily_dial_limit"
        private const val KEY_DAILY_DATE = "daily_date_key"
        private const val KEY_DAILY_DIAL_COUNT = "daily_dial_count"
        private const val KEY_TODAY_OUTGOING = "today_outgoing"
        private const val KEY_TODAY_INCOMING = "today_incoming"
        private const val KEY_TODAY_MISSED = "today_missed"
        private const val KEY_RECENT_CALLS = "recent_calls_json"
        const val DEFAULT_DAILY_LIMIT = 150
    }
}
