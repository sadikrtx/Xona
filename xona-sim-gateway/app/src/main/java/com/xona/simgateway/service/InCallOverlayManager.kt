package com.xona.simgateway.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.xona.simgateway.R

/**
 * Displays a compact, thumb-dismissible Bangla context card over the call screen when
 * SYSTEM_ALERT_WINDOW is granted (showing customer name, phone, order ID, and panel note).
 * If overlay permission is not granted, degrades cleanly to a high-priority notification.
 */
class InCallOverlayManager(private val context: Context) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val windowManager = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var currentView: View? = null

    fun showCallerCard(
        phone: String,
        customerName: String?,
        orderId: String?,
        note: String?,
        directionLabel: String
    ) {
        if (!Settings.canDrawOverlays(context)) {
            showFallbackNotification(phone, customerName, orderId, note, directionLabel)
            return
        }

        mainHandler.post {
            dismissInternal()
            try {
                val card = buildCardView(phone, customerName, orderId, note, directionLabel)
                val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                } else {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_PHONE
                }
                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    type,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED,
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                    y = dp(48)
                }
                windowManager.addView(card, params)
                currentView = card
            } catch (_: Throwable) {
                showFallbackNotification(phone, customerName, orderId, note, directionLabel)
            }
        }
    }

    fun dismiss() {
        mainHandler.post {
            dismissInternal()
        }
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(CALL_CONTEXT_NOTIFICATION_ID)
    }

    private fun dismissInternal() {
        val view = currentView ?: return
        currentView = null
        try {
            windowManager.removeView(view)
        } catch (_: Throwable) {
            // already removed
        }
    }

    private fun buildCardView(
        phone: String,
        customerName: String?,
        orderId: String?,
        note: String?,
        directionLabel: String
    ): View {
        val outer = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }

        val cardBg = GradientDrawable().apply {
            setColor(Color.parseColor("#06231E"))
            cornerRadius = dp(18).toFloat()
            setStroke(dp(2), Color.parseColor("#E9A426"))
        }

        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            setPadding(dp(16), dp(14), dp(16), dp(14))
            elevation = dp(10).toFloat()
        }

        val headerRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val badge = TextView(context).apply {
            text = "XONA SIM · $directionLabel"
            setTextColor(Color.parseColor("#E9A426"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val closeBtn = TextView(context).apply {
            text = "বন্ধ ✕"
            setTextColor(Color.parseColor("#B9CFC9"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), dp(4), dp(4), dp(4))
            setOnClickListener { dismiss() }
        }

        headerRow.addView(badge)
        headerRow.addView(closeBtn)
        card.addView(headerRow)

        val titleText = TextView(context).apply {
            text = customerName?.takeIf { it.isNotBlank() } ?: phone
            setTextColor(Color.parseColor("#FAF6F0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(0, dp(6), 0, 0)
        }
        card.addView(titleText)

        if (!customerName.isNullOrBlank()) {
            val phoneSub = TextView(context).apply {
                text = phone
                setTextColor(Color.parseColor("#7CEAD0"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Typeface.MONOSPACE
            }
            card.addView(phoneSub)
        }

        if (!orderId.isNullOrBlank()) {
            val orderText = TextView(context).apply {
                text = "অর্ডার: #$orderId"
                setTextColor(Color.parseColor("#E9A426"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Typeface.DEFAULT_BOLD
                setPadding(0, dp(4), 0, 0)
            }
            card.addView(orderText)
        }

        if (!note.isNullOrBlank()) {
            val noteText = TextView(context).apply {
                text = note
                setTextColor(Color.parseColor("#D8EBE5"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setPadding(0, dp(4), 0, 0)
            }
            card.addView(noteText)
        }

        outer.addView(card)
        return outer
    }

    private fun showFallbackNotification(
        phone: String,
        customerName: String?,
        orderId: String?,
        note: String?,
        directionLabel: String
    ) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CALL_CONTEXT_CHANNEL_ID,
                "কল তথ্য কার্ড",
                NotificationManager.IMPORTANCE_HIGH
            )
            nm.createNotificationChannel(ch)
        }
        val title = listOfNotNull(
            customerName?.takeIf { it.isNotBlank() },
            phone
        ).joinToString(" · ")
        val body = buildString {
            append(directionLabel)
            if (!orderId.isNullOrBlank()) append(" · অর্ডার #$orderId")
            if (!note.isNullOrBlank()) append("\n$note")
        }
        val notification = NotificationCompat.Builder(context, CALL_CONTEXT_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .build()
        nm.notify(CALL_CONTEXT_NOTIFICATION_ID, notification)
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            context.resources.displayMetrics
        ).toInt()
    }

    companion object {
        private const val CALL_CONTEXT_CHANNEL_ID = "xona_sim_call_context"
        private const val CALL_CONTEXT_NOTIFICATION_ID = 4202
    }
}
