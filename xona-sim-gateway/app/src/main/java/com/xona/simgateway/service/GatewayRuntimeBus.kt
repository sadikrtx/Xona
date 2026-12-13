package com.xona.simgateway.service

import com.xona.simgateway.data.GatewayLiveUiState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Process-local reactive bus shared between GatewayForegroundService, CallStateReceiver,
 * GatewayScreeningService, and the Jetpack Compose UI.
 */
object GatewayRuntimeBus {
    private val _uiState = MutableStateFlow(GatewayLiveUiState())
    val uiState: StateFlow<GatewayLiveUiState> = _uiState.asStateFlow()

    @Volatile
    var lastScreenedIncomingNumber: String? = null

    @Volatile
    var lastScreenedIncomingAtMs: Long = 0L

    fun updateState(block: (GatewayLiveUiState) -> GatewayLiveUiState) {
        _uiState.update(block)
    }

    fun recordScreenedIncoming(phone: String?) {
        if (!phone.isNullOrBlank()) {
            lastScreenedIncomingNumber = phone
            lastScreenedIncomingAtMs = System.currentTimeMillis()
        }
    }

    fun consumeRecentScreenedIncoming(): String? {
        val num = lastScreenedIncomingNumber
        val age = System.currentTimeMillis() - lastScreenedIncomingAtMs
        return if (!num.isNullOrBlank() && age in 0..15_000L) num else null
    }
}
