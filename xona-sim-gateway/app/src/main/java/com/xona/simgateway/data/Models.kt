package com.xona.simgateway.data

data class PairingLookupResult(
    val code: String,
    val tenantId: String,
    val businessName: String,
    val status: String,
    val expiresAtMs: Long
)

data class DialCommandPayload(
    val commandId: String,
    val phone: String,
    val customerName: String?,
    val orderId: String?,
    val note: String?,
    val requestedByUid: String,
    val requestedByName: String,
    val requestedByExtension: Int,
    val status: String,
    val reason: String? = null,
    val durationSeconds: Int = 0,
    val createdAt: String? = null,
    val updatedAt: String? = null
)

data class GatewayRemoteState(
    val status: String,
    val activeCommand: DialCommandPayload?
)

data class SimSlotInfo(
    val subscriptionId: Int,
    val slotIndex: Int, // 1-based for display
    val carrierName: String,
    val phoneNumber: String?
)

data class RecentGatewayCall(
    val id: String,
    val phone: String,
    val customerName: String?,
    val direction: String, // "outbound" | "inbound"
    val status: String, // "completed" | "no-answer" | "busy" | "missed" | "failed"
    val durationSeconds: Int,
    val timestampMs: Long
)

data class GatewayLiveUiState(
    val isPaired: Boolean = false,
    val tenantId: String = "",
    val businessName: String = "",
    val deviceModel: String = "",
    val simNumber: String = "",
    val operatorName: String = "",
    val activeSimSlot: Int = 1,
    val batteryLevel: Int = -1,
    val signalLevel: Int = -1,
    val isOnline: Boolean = false,
    val paused: Boolean = false,
    val callState: String = "idle", // idle | dialing | ringing | in_call | incoming_ringing
    val activeCallPhone: String? = null,
    val activeCallName: String? = null,
    val lastHeartbeatAtMs: Long = 0L,
    val lastSyncError: String? = null,
    val todayOutgoing: Int = 0,
    val todayIncoming: Int = 0,
    val todayMissed: Int = 0,
    val dailyDialCount: Int = 0,
    val dailyDialLimit: Int = 150,
    val recentCalls: List<RecentGatewayCall> = emptyList()
)
