package com.xona.staffapp.service

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/**
 * Self-managed Android Telecom ConnectionService for Xona Staff VoIP handoff calls.
 * Registers a self-managed PhoneAccount where the OEM/OS supports it; otherwise
 * StaffPresenceService falls back transparently to high-priority FullScreenIntent notifications.
 */
class XonaConnectionService : ConnectionService() {

    override fun onCreateIncomingConnection(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ): Connection {
        val extras = request?.extras ?: Bundle()
        val callerName = extras.getString(EXTRA_CALLER_NAME) ?: "Xona কাস্টমার"
        val callId = extras.getString(EXTRA_CALL_ID) ?: ""

        return XonaStaffConnection(callId).apply {
            setConnectionProperties(Connection.PROPERTY_SELF_MANAGED)
            setAudioModeIsVoip(true)
            setCallerDisplayName(callerName, TelecomManager.PRESENTATION_ALLOWED)
            setRinging()
        }
    }

    override fun onCreateIncomingConnectionFailed(
        connectionManagerPhoneAccount: PhoneAccountHandle?,
        request: ConnectionRequest?
    ) {
        // Fallback FullScreenIntent notification is always handled by StaffPresenceService
    }

    private class XonaStaffConnection(private val callId: String) : Connection() {
        override fun onAnswer() {
            setActive()
            StaffRuntimeBus.requestAnswerFromSystemUi(callId)
        }

        override fun onReject() {
            setDisconnected(DisconnectCause(DisconnectCause.REJECTED))
            destroy()
            StaffRuntimeBus.requestRejectFromSystemUi(callId)
        }

        override fun onDisconnect() {
            setDisconnected(DisconnectCause(DisconnectCause.LOCAL))
            destroy()
            StaffRuntimeBus.requestEndFromSystemUi(callId)
        }
    }

    companion object {
        const val EXTRA_CALL_ID = "extra_call_id"
        const val EXTRA_CALLER_NAME = "extra_caller_name"
        private const val ACCOUNT_ID = "xona_staff_voip_account"

        fun phoneAccountHandle(context: Context): PhoneAccountHandle =
            PhoneAccountHandle(
                ComponentName(context.applicationContext, XonaConnectionService::class.java),
                ACCOUNT_ID
            )

        fun ensurePhoneAccountRegistered(context: Context): Boolean {
            return runCatching {
                val tm = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
                    ?: return false
                val handle = phoneAccountHandle(context)
                val builder = PhoneAccount.builder(handle, "Xona Staff")
                    .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                    .setAddress(Uri.fromParts("sip", "staff@xona.bd", null))
                tm.registerPhoneAccount(builder.build())
                true
            }.getOrDefault(false)
        }

        fun reportIncomingCall(context: Context, callId: String, callerName: String): Boolean {
            return runCatching {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
                val tm = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
                    ?: return false
                val handle = phoneAccountHandle(context)
                val extras = Bundle().apply {
                    putString(EXTRA_CALL_ID, callId)
                    putString(EXTRA_CALLER_NAME, callerName)
                }
                tm.addNewIncomingCall(handle, extras)
                true
            }.getOrDefault(false)
        }
    }
}
