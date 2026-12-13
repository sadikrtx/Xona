package com.xona.simgateway.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import com.xona.simgateway.data.SecureStore

/**
 * Observes TelephonyManager.ACTION_PHONE_STATE_CHANGED broadcasts to report
 * RINGING / OFFHOOK / IDLE transitions into GatewayForegroundService.
 * Never auto-answers calls and never records call audio.
 */
class CallStateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val store = SecureStore(context.applicationContext)
        if (!store.isPaired()) return

        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        @Suppress("DEPRECATION")
        val incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)

        val svcIntent = Intent(context.applicationContext, GatewayForegroundService::class.java).apply {
            action = GatewayForegroundService.ACTION_PHONE_STATE_CHANGED
            putExtra(GatewayForegroundService.EXTRA_PHONE_STATE, state)
            if (!incomingNumber.isNullOrBlank()) {
                putExtra(GatewayForegroundService.EXTRA_INCOMING_NUMBER, incomingNumber)
            }
        }
        try {
            ContextCompat.startForegroundService(context.applicationContext, svcIntent)
        } catch (_: Throwable) {
            // Safe ignore if OS blocked background FGS start
        }
    }
}
