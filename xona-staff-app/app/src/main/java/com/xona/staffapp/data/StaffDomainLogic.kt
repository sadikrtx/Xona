package com.xona.staffapp.data

import java.net.URLDecoder
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

object StaffDomainLogic {
    const val PRESENCE_HEARTBEAT_INTERVAL_MS = 20_000L
    const val PRESENCE_ONLINE_WINDOW_MS = 60_000L
    const val INCOMING_RING_TIMEOUT_MS = 45_000L

    private val BANGLA_DIGITS = charArrayOf('০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯')
    private val DHAKA_ZONE: ZoneId = ZoneId.of("Asia/Dhaka")

    fun toBanglaDigits(input: String): String {
        val sb = StringBuilder(input.length)
        for (ch in input) {
            if (ch in '0'..'9') {
                sb.append(BANGLA_DIGITS[ch - '0'])
            } else {
                sb.append(ch)
            }
        }
        return sb.toString()
    }

    fun formatDurationDigits(seconds: Int): String {
        val safe = seconds.coerceAtLeast(0)
        val mins = safe / 60
        val secs = safe % 60
        return String.format(Locale.US, "%02d:%02d", mins, secs)
    }

    fun formatAgeingBangla(createdAtMs: Long, nowMs: Long = System.currentTimeMillis()): String {
        if (createdAtMs <= 0L) return "অজানা"
        val diffSec = ((nowMs - createdAtMs) / 1000L).coerceAtLeast(0L)
        if (diffSec < 45L) return "এইমাত্র"
        val diffMin = diffSec / 60L
        if (diffMin < 60L) return "${toBanglaDigits(diffMin.toString())} মিনিট আগে"
        val diffHour = diffMin / 60L
        if (diffHour < 24L) return "${toBanglaDigits(diffHour.toString())} ঘণ্টা আগে"
        val diffDay = diffHour / 24L
        return "${toBanglaDigits(diffDay.toString())} দিন আগে"
    }

    fun normalizeBdPhone(raw: String): String {
        val ascii = buildString {
            for (ch in raw) {
                val bnIdx = BANGLA_DIGITS.indexOf(ch)
                if (bnIdx >= 0) append(bnIdx) else append(ch)
            }
        }
        val cleaned = ascii.replace(Regex("[^0-9+]"), "")
        return when {
            cleaned.startsWith("+880") -> "0" + cleaned.removePrefix("+880")
            cleaned.startsWith("880") && cleaned.length >= 13 -> "0" + cleaned.removePrefix("880")
            else -> cleaned
        }
    }

    fun parseDeepLinkOrQr(raw: String): DeepLinkPayload? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null

        // Format 1: xona-staff://invite?token=...&business=...
        if (trimmed.startsWith("xona-staff://", ignoreCase = true)) {
            val withoutScheme = trimmed.substringAfter("://")
            val host = withoutScheme.substringBefore("?").lowercase(Locale.US)
            val query = withoutScheme.substringAfter("?", "")
            val params = parseQueryParams(query)

            return when (host) {
                "invite" -> {
                    val token = params["token"]?.trim().orEmpty()
                    if (token.length < 16) null
                    else DeepLinkPayload(
                        mode = "invite",
                        inviteToken = token,
                        businessName = params["business"]?.takeIf { it.isNotBlank() }
                    )
                }
                "login" -> {
                    DeepLinkPayload(
                        mode = "login",
                        tenantId = params["tenant"]?.takeIf { it.isNotBlank() },
                        businessName = params["business"]?.takeIf { it.isNotBlank() },
                        email = params["email"]?.trim()?.lowercase(Locale.US)?.takeIf { it.isNotBlank() },
                        extension = params["ext"]?.toIntOrNull()
                    )
                }
                else -> null
            }
        }

        // Format 2: https://.../invite/<token>
        val inviteRegex = Regex("/invite/([A-Za-z0-9_\\-]{16,128})")
        val match = inviteRegex.find(trimmed)
        if (match != null) {
            return DeepLinkPayload(
                mode = "invite",
                inviteToken = match.groupValues[1]
            )
        }

        // Format 3: bare invite token pasted directly
        if (trimmed.matches(Regex("^[A-Za-z0-9_\\-]{16,128}$"))) {
            return DeepLinkPayload(
                mode = "invite",
                inviteToken = trimmed
            )
        }

        return null
    }

    private fun parseQueryParams(query: String): Map<String, String> {
        if (query.isBlank()) return emptyMap()
        val result = mutableMapOf<String, String>()
        for (pair in query.split("&")) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                result[k] = v
            }
        }
        return result
    }

    fun isWithinAvailabilitySchedule(
        schedule: OfficeSchedulePrefs,
        nowEpochMs: Long = System.currentTimeMillis()
    ): Boolean {
        if (!schedule.enabled) return true
        val zdt: ZonedDateTime = Instant.ofEpochMilli(nowEpochMs).atZone(DHAKA_ZONE)
        val dayKey = when (zdt.dayOfWeek.value) {
            1 -> "mon"
            2 -> "tue"
            3 -> "wed"
            4 -> "thu"
            5 -> "fri"
            6 -> "sat"
            else -> "sun"
        }
        if (schedule.offDays.contains(dayKey)) return false

        val nowMin = zdt.hour * 60 + zdt.minute
        val startMin = parseHmToMinutes(schedule.startTime, 9 * 60)
        val endMin = parseHmToMinutes(schedule.endTime, 21 * 60)

        return when {
            startMin < endMin -> nowMin in startMin until endMin
            startMin > endMin -> nowMin >= startMin || nowMin < endMin
            else -> true
        }
    }

    private fun parseHmToMinutes(hm: String, fallback: Int): Int {
        val parts = hm.trim().split(":")
        if (parts.size != 2) return fallback
        val h = parts[0].toIntOrNull() ?: return fallback
        val m = parts[1].toIntOrNull() ?: return fallback
        if (h !in 0..23 || m !in 0..59) return fallback
        return h * 60 + m
    }

    fun shouldRingForStaff(
        call: IncomingHandoffCall,
        myUid: String,
        myAvailability: StaffAvailability,
        inRingGroup: Boolean,
        withinSchedule: Boolean,
        nowMs: Long = System.currentTimeMillis()
    ): Boolean {
        if (call.status != "ringing") return false
        if (!inRingGroup) return false
        if (myAvailability != StaffAvailability.AVAILABLE) return false
        if (!withinSchedule) return false
        if (call.declinedBy.contains(myUid)) return false
        if (call.createdAtMs > 0L && nowMs - call.createdAtMs > INCOMING_RING_TIMEOUT_MS + 15_000L) {
            return false
        }
        return true
    }

    fun isMissedRingWhileAvailable(
        call: IncomingHandoffCall,
        myUid: String,
        wasAvailableDuringRing: Boolean
    ): Boolean {
        if (call.status != "missed") return false
        if (call.answeredBy == myUid) return false
        if (call.declinedBy.contains(myUid)) return false
        return wasAvailableDuringRing
    }

    fun resolveCallbackChannel(
        sipConfigured: Boolean,
        simGatewayOnline: Boolean
    ): CallbackChannel = when {
        simGatewayOnline -> CallbackChannel.SIM_GATEWAY
        sipConfigured -> CallbackChannel.SIP_096
        else -> CallbackChannel.DEVICE_TEL
    }
}
