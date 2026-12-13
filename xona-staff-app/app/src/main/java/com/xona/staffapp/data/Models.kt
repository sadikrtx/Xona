package com.xona.staffapp.data

enum class StaffAvailability(val wireValue: String, val labelBn: String) {
    AVAILABLE("available", "উপলব্ধ"),
    BUSY("busy", "ব্যস্ত"),
    AWAY("away", "অফ-ডিউটি");

    companion object {
        fun fromWire(raw: String?): StaffAvailability = when (raw?.trim()?.lowercase()) {
            "available" -> AVAILABLE
            "busy" -> BUSY
            else -> AWAY
        }
    }
}

enum class CallbackChannel(val labelBn: String) {
    SIP_096("096 নাম্বার"),
    SIM_GATEWAY("নিজের SIM গেটওয়ে"),
    DEVICE_TEL("ফোন ডায়ালার")
}

data class StaffSession(
    val uid: String,
    val email: String,
    val name: String,
    val tenantId: String,
    val businessName: String,
    val extension: Int,
    val role: String,
    val ringGroup: Boolean,
    val availability: StaffAvailability,
    val idToken: String,
    val refreshToken: String,
    val tokenExpiresAtMs: Long,
    val deviceId: String,
    val fcmToken: String? = null,
    val sipConfigured: Boolean = false,
    val simGatewayKey: String? = null,
    val simGatewayOnline: Boolean = false,
    val recordingEnabled: Boolean = false
)

data class OfficeSchedulePrefs(
    val enabled: Boolean = false,
    val startTime: String = "09:00",
    val endTime: String = "21:00",
    val offDays: Set<String> = setOf("fri")
)

data class IncomingHandoffCall(
    val callId: String,
    val tenantId: String,
    val status: String, // ringing | answered | missed | ended
    val source: String,
    val customerName: String,
    val customerPhone: String?,
    val summary: String,
    val reason: String?,
    val orderId: String?,
    val createdAtMs: Long,
    val answeredBy: String?,
    val answeredByName: String?,
    val answeredAtMs: Long?,
    val declinedBy: List<String>,
    val isTest: Boolean,
    val customerOffer: String?,
    val customerIce: List<String>,
    val staffAnswer: String?,
    val staffIce: List<String>,
    val updateTime: String? = null
)

sealed class FirstAnswerResult {
    data class Won(val call: IncomingHandoffCall) : FirstAnswerResult()
    data class LostToOther(val winnerName: String) : FirstAnswerResult()
    data object AlreadyEndedOrMissed : FirstAnswerResult()
    data class Error(val messageBn: String) : FirstAnswerResult()
}

data class RingGroupPeer(
    val uid: String,
    val name: String,
    val extension: Int,
    val availability: StaffAvailability,
    val online: Boolean,
    val mobileAppOnline: Boolean
)

data class LiveAiCall(
    val callId: String,
    val customerName: String,
    val customerPhone: String?,
    val summary: String,
    val source: String,
    val startedAtMs: Long
)

data class CallbackTicket(
    val id: String,
    val sourceCollection: String, // "callbackTickets" or "callbacks"
    val customerName: String?,
    val customerPhone: String,
    val reason: String?,
    val summary: String?,
    val orderId: String?,
    val status: String,
    val createdAtMs: Long
)

data class MyCallHistoryEntry(
    val id: String,
    val customerName: String,
    val customerPhone: String?,
    val status: String, // answered | ended | missed
    val durationSeconds: Int,
    val summary: String?,
    val createdAtMs: Long,
    val missedWhileAvailable: Boolean = false,
    val answeredByOtherName: String? = null
)

data class DeepLinkPayload(
    val mode: String, // "invite" | "login"
    val inviteToken: String? = null,
    val tenantId: String? = null,
    val businessName: String? = null,
    val email: String? = null,
    val extension: Int? = null
)

data class PublicInvitePreview(
    val token: String,
    val tenantId: String,
    val inviteId: String,
    val businessName: String,
    val inviteeName: String,
    val inviteeEmail: String,
    val extension: Int,
    val status: String,
    val expiresAtMs: Long
)

enum class VoiceConnectionState(val labelBn: String) {
    IDLE("প্রস্তুত"),
    REQUESTING_MIC("মাইক্রোফোন যাচাই হচ্ছে…"),
    WAITING_OFFER("কাস্টমারের অডিওর অপেক্ষায়…"),
    CONNECTING("ভয়েস সংযোগ হচ্ছে…"),
    CONNECTED("সরাসরি কথা বলছেন"),
    RECONNECTING("নেটওয়ার্ক দুর্বল — পুনঃসংযোগ হচ্ছে…"),
    FAILED("ভয়েস সংযোগ বিচ্ছিন্ন"),
    TEST_MODE("টেস্ট রিং সংযুক্ত")
}
