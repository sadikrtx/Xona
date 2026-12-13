package com.xona.staffapp.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.util.UUID

class SecureAuthStore(context: Context) {
    private val prefs: SharedPreferences

    init {
        val appContext = context.applicationContext
        prefs = try {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                "xona_staff_secure_prefs",
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            appContext.getSharedPreferences("xona_staff_fallback_prefs", Context.MODE_PRIVATE)
        }
    }

    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString(KEY_DEVICE_ID, null)
        if (!existing.isNullOrBlank()) return existing
        val created = "stf_" + UUID.randomUUID().toString().replace("-", "").take(20)
        prefs.edit().putString(KEY_DEVICE_ID, created).apply()
        return created
    }

    fun saveSession(session: StaffSession) {
        prefs.edit()
            .putString(KEY_UID, session.uid)
            .putString(KEY_EMAIL, session.email)
            .putString(KEY_NAME, session.name)
            .putString(KEY_TENANT_ID, session.tenantId)
            .putString(KEY_BUSINESS_NAME, session.businessName)
            .putInt(KEY_EXTENSION, session.extension)
            .putString(KEY_ROLE, session.role)
            .putBoolean(KEY_RING_GROUP, session.ringGroup)
            .putString(KEY_AVAILABILITY, session.availability.wireValue)
            .putString(KEY_ID_TOKEN, session.idToken)
            .putString(KEY_REFRESH_TOKEN, session.refreshToken)
            .putLong(KEY_TOKEN_EXPIRES_AT, session.tokenExpiresAtMs)
            .putString(KEY_DEVICE_ID, session.deviceId)
            .putString(KEY_FCM_TOKEN, session.fcmToken)
            .putBoolean(KEY_SIP_CONFIGURED, session.sipConfigured)
            .putString(KEY_SIM_GATEWAY_KEY, session.simGatewayKey)
            .putBoolean(KEY_SIM_GATEWAY_ONLINE, session.simGatewayOnline)
            .putBoolean(KEY_RECORDING_ENABLED, session.recordingEnabled)
            .apply()
    }

    fun loadSession(): StaffSession? {
        val uid = prefs.getString(KEY_UID, null) ?: return null
        val tenantId = prefs.getString(KEY_TENANT_ID, null) ?: return null
        val idToken = prefs.getString(KEY_ID_TOKEN, null) ?: return null
        val refreshToken = prefs.getString(KEY_REFRESH_TOKEN, null) ?: return null
        return StaffSession(
            uid = uid,
            email = prefs.getString(KEY_EMAIL, "") ?: "",
            name = prefs.getString(KEY_NAME, "স্টাফ") ?: "স্টাফ",
            tenantId = tenantId,
            businessName = prefs.getString(KEY_BUSINESS_NAME, "Xona") ?: "Xona",
            extension = prefs.getInt(KEY_EXTENSION, 101),
            role = prefs.getString(KEY_ROLE, "staff") ?: "staff",
            ringGroup = prefs.getBoolean(KEY_RING_GROUP, true),
            availability = StaffAvailability.fromWire(prefs.getString(KEY_AVAILABILITY, "available")),
            idToken = idToken,
            refreshToken = refreshToken,
            tokenExpiresAtMs = prefs.getLong(KEY_TOKEN_EXPIRES_AT, 0L),
            deviceId = getOrCreateDeviceId(),
            fcmToken = prefs.getString(KEY_FCM_TOKEN, null),
            sipConfigured = prefs.getBoolean(KEY_SIP_CONFIGURED, false),
            simGatewayKey = prefs.getString(KEY_SIM_GATEWAY_KEY, null),
            simGatewayOnline = prefs.getBoolean(KEY_SIM_GATEWAY_ONLINE, false),
            recordingEnabled = prefs.getBoolean(KEY_RECORDING_ENABLED, false)
        )
    }

    fun updateTokens(idToken: String, refreshToken: String, expiresAtMs: Long) {
        prefs.edit()
            .putString(KEY_ID_TOKEN, idToken)
            .putString(KEY_REFRESH_TOKEN, refreshToken)
            .putLong(KEY_TOKEN_EXPIRES_AT, expiresAtMs)
            .apply()
    }

    fun updateAvailability(availability: StaffAvailability) {
        prefs.edit().putString(KEY_AVAILABILITY, availability.wireValue).apply()
    }

    fun saveFcmToken(token: String) {
        prefs.edit().putString(KEY_FCM_TOKEN, token).apply()
    }

    fun getFcmToken(): String? = prefs.getString(KEY_FCM_TOKEN, null)

    fun clearSession() {
        val deviceId = getOrCreateDeviceId()
        val ringtone = getRingtoneUri()
        val vibrate = isVibrationEnabled()
        val schedule = loadSchedule()
        prefs.edit().clear().apply()
        prefs.edit().putString(KEY_DEVICE_ID, deviceId).apply()
        if (ringtone != null) saveRingtoneUri(ringtone)
        setVibrationEnabled(vibrate)
        saveSchedule(schedule)
    }

    fun saveRingtoneUri(uri: String?) {
        prefs.edit().putString(KEY_RINGTONE_URI, uri).apply()
    }

    fun getRingtoneUri(): String? = prefs.getString(KEY_RINGTONE_URI, null)

    fun setVibrationEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_VIBRATE, enabled).apply()
    }

    fun isVibrationEnabled(): Boolean = prefs.getBoolean(KEY_VIBRATE, true)

    fun saveSchedule(schedule: OfficeSchedulePrefs) {
        prefs.edit()
            .putBoolean(KEY_SCHED_ENABLED, schedule.enabled)
            .putString(KEY_SCHED_START, schedule.startTime)
            .putString(KEY_SCHED_END, schedule.endTime)
            .putStringSet(KEY_SCHED_OFF_DAYS, schedule.offDays)
            .apply()
    }

    fun loadSchedule(): OfficeSchedulePrefs = OfficeSchedulePrefs(
        enabled = prefs.getBoolean(KEY_SCHED_ENABLED, false),
        startTime = prefs.getString(KEY_SCHED_START, "09:00") ?: "09:00",
        endTime = prefs.getString(KEY_SCHED_END, "21:00") ?: "21:00",
        offDays = prefs.getStringSet(KEY_SCHED_OFF_DAYS, setOf("fri"))?.toSet() ?: setOf("fri")
    )

    fun recordMissedRingAlert(callId: String, callerLabel: String) {
        prefs.edit()
            .putString(KEY_LAST_MISSED_ALERT_ID, callId)
            .putString(KEY_LAST_MISSED_ALERT_LABEL, callerLabel)
            .putLong(KEY_LAST_MISSED_ALERT_AT, System.currentTimeMillis())
            .apply()
    }

    fun getLastMissedRingAlert(): Triple<String, String, Long>? {
        val id = prefs.getString(KEY_LAST_MISSED_ALERT_ID, null) ?: return null
        val label = prefs.getString(KEY_LAST_MISSED_ALERT_LABEL, "") ?: ""
        val at = prefs.getLong(KEY_LAST_MISSED_ALERT_AT, 0L)
        return Triple(id, label, at)
    }

    fun dismissMissedRingAlert() {
        prefs.edit()
            .remove(KEY_LAST_MISSED_ALERT_ID)
            .remove(KEY_LAST_MISSED_ALERT_LABEL)
            .remove(KEY_LAST_MISSED_ALERT_AT)
            .apply()
    }

    companion object {
        private const val KEY_UID = "uid"
        private const val KEY_EMAIL = "email"
        private const val KEY_NAME = "name"
        private const val KEY_TENANT_ID = "tenant_id"
        private const val KEY_BUSINESS_NAME = "business_name"
        private const val KEY_EXTENSION = "extension"
        private const val KEY_ROLE = "role"
        private const val KEY_RING_GROUP = "ring_group"
        private const val KEY_AVAILABILITY = "availability"
        private const val KEY_ID_TOKEN = "id_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_TOKEN_EXPIRES_AT = "token_expires_at"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_SIP_CONFIGURED = "sip_configured"
        private const val KEY_SIM_GATEWAY_KEY = "sim_gateway_key"
        private const val KEY_SIM_GATEWAY_ONLINE = "sim_gateway_online"
        private const val KEY_RECORDING_ENABLED = "recording_enabled"
        private const val KEY_RINGTONE_URI = "ringtone_uri"
        private const val KEY_VIBRATE = "vibrate_enabled"
        private const val KEY_SCHED_ENABLED = "sched_enabled"
        private const val KEY_SCHED_START = "sched_start"
        private const val KEY_SCHED_END = "sched_end"
        private const val KEY_SCHED_OFF_DAYS = "sched_off_days"
        private const val KEY_LAST_MISSED_ALERT_ID = "last_missed_alert_id"
        private const val KEY_LAST_MISSED_ALERT_LABEL = "last_missed_alert_label"
        private const val KEY_LAST_MISSED_ALERT_AT = "last_missed_alert_at"
    }
}
