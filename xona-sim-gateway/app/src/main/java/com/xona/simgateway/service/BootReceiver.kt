package com.xona.simgateway.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.xona.simgateway.data.SecureStore

/**
 * Automatically resumes the SIM Gateway foreground service after device reboot or app update
 * if the phone is currently paired.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val store = SecureStore(context.applicationContext)
            if (store.isPaired()) {
                try {
                    GatewayForegroundService.start(context.applicationContext)
                } catch (_: Throwable) {
                    // Android 14+ OEM restriction may require opening app once if battery-restricted
                }
            }
        }
    }
}
