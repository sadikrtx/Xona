package com.xona.staffapp.service

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.xona.staffapp.data.IncomingHandoffCall
import com.xona.staffapp.data.SecureAuthStore

/**
 * Receives high-priority FCM data messages so incoming handoff calls wake the phone
 * and launch the full-screen ringing UI even when the app was swiped away or killed.
 */
class XonaStaffMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val store = SecureAuthStore(applicationContext)
        store.saveFcmToken(token)
        // Trigger immediate heartbeat refresh if signed in
        if (store.loadSession() != null) {
            StaffPresenceService.start(applicationContext)
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val data = message.data
        if (data["type"] != "incoming_handoff") return

        val store = SecureAuthStore(applicationContext)
        val session = store.loadSession() ?: return

        val callId = data["callId"]?.trim().orEmpty()
        val tenantId = data["tenantId"]?.trim().orEmpty()
        if (callId.isBlank() || tenantId != session.tenantId) return

        val previewCall = IncomingHandoffCall(
            callId = callId,
            tenantId = tenantId,
            status = "ringing",
            source = data["source"] ?: "widget",
            customerName = data["customerName"] ?: "কাস্টমার",
            customerPhone = data["customerPhone"]?.takeIf { it.isNotBlank() },
            summary = data["summary"] ?: "কাস্টমার স্টাফের সাথে কথা বলতে চান",
            reason = data["reason"]?.takeIf { it.isNotBlank() },
            orderId = data["orderId"]?.takeIf { it.isNotBlank() },
            createdAtMs = data["createdAtMs"]?.toLongOrNull() ?: System.currentTimeMillis(),
            answeredBy = null,
            answeredByName = null,
            answeredAtMs = null,
            declinedBy = emptyList(),
            isTest = data["isTest"] == "true",
            customerOffer = null,
            customerIce = emptyList(),
            staffAnswer = null,
            staffIce = emptyList()
        )

        StaffPresenceService.startWithIncomingPush(applicationContext, previewCall)
    }
}
