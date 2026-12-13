package com.xona.staffapp.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.xona.staffapp.data.SecureAuthStore

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val store = SecureAuthStore(context.applicationContext)
            if (store.loadSession() != null) {
                StaffPresenceService.start(context.applicationContext)
            }
        }
    }
}
