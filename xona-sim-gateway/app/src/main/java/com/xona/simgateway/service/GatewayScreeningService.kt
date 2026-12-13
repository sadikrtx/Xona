package com.xona.simgateway.service

import android.os.Build
import android.telecom.Call
import android.telecom.CallScreeningService
import androidx.annotation.RequiresApi

/**
 * Optional CallScreeningService (Android 10+) that reads the incoming caller handle
 * when granted Caller ID role, without ever blocking, rejecting, silencing, or auto-answering.
 */
@RequiresApi(Build.VERSION_CODES.Q)
class GatewayScreeningService : CallScreeningService() {
    override fun onScreenCall(callDetails: Call.Details) {
        if (callDetails.callDirection == Call.Details.DIRECTION_INCOMING) {
            val number = callDetails.handle?.schemeSpecificPart
            GatewayRuntimeBus.recordScreenedIncoming(number)
        }
        val allowResponse = CallResponse.Builder()
            .setDisallowCall(false)
            .setRejectCall(false)
            .setSilenceCall(false)
            .setSkipCallLog(false)
            .setSkipNotification(false)
            .build()
        respondToCall(callDetails, allowResponse)
    }
}
