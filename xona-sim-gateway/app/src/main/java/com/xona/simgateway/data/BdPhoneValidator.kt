package com.xona.simgateway.data

import java.net.URLDecoder
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

data class PhoneValidationResult(
    val valid: Boolean,
    val normalized: String,
    val errorBangla: String? = null
)

object BdPhoneValidator {
    private val BD_MOBILE_REGEX = Regex("^01[3-9]\\d{8}$")
    private val PAIRING_CODE_REGEX = Regex("^[A-Z0-9]{8}$")
    private val KEY_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    private val secureRandom = SecureRandom()

    fun normalizeBdPhone(raw: String?): PhoneValidationResult {
        if (raw.isNullOrBlank()) {
            return PhoneValidationResult(false, "", "মোবাইল নাম্বার খালি আছে")
        }
        val cleaned = raw.trim().replace(Regex("[\\s\\-()]+"), "")
        val normalized = when {
            cleaned.startsWith("+880") && cleaned.length == 14 -> "0" + cleaned.substring(4)
            cleaned.startsWith("880") && cleaned.length == 13 -> "0" + cleaned.substring(3)
            cleaned.startsWith("01") && cleaned.length == 11 -> cleaned
            cleaned.startsWith("1") && cleaned.length == 10 -> "0$cleaned"
            else -> cleaned
        }

        if (!BD_MOBILE_REGEX.matches(normalized)) {
            return PhoneValidationResult(
                valid = false,
                normalized = normalized,
                errorBangla = "সঠিক বাংলাদেশি মোবাইল নাম্বার নয় (01XXXXXXXXX)"
            )
        }
        return PhoneValidationResult(valid = true, normalized = normalized)
    }

    /**
     * Parses either a full QR URI (`xona-sim://pair?code=ABCD1234&project=xonacall`)
     * or a manually typed pairing code (`ABCD-1234` or `ABCD1234`).
     */
    fun extractPairingCode(rawInput: String?): String? {
        if (rawInput.isNullOrBlank()) return null
        val trimmed = rawInput.trim()

        if (trimmed.startsWith("xona-sim://", ignoreCase = true) || trimmed.contains("code=")) {
            val queryPart = trimmed.substringAfter('?', "")
            if (queryPart.isNotBlank()) {
                for (pair in queryPart.split('&')) {
                    val idx = pair.indexOf('=')
                    if (idx > 0) {
                        val key = pair.substring(0, idx)
                        val value = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                        if (key.equals("code", ignoreCase = true)) {
                            val clean = value.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")
                            if (PAIRING_CODE_REGEX.matches(clean)) return clean
                        }
                    }
                }
            }
        }

        val cleanDirect = trimmed.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")
        return if (PAIRING_CODE_REGEX.matches(cleanDirect)) cleanDirect else null
    }

    fun formatPairingCodeDisplay(code: String): String {
        val clean = code.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")
        return if (clean.length == 8) "${clean.substring(0, 4)}-${clean.substring(4)}" else clean
    }

    fun generateGatewayKey(length: Int = 48): String {
        val safeLen = length.coerceIn(32, 96)
        val sb = StringBuilder(safeLen)
        repeat(safeLen) {
            sb.append(KEY_ALPHABET[secureRandom.nextInt(KEY_ALPHABET.length)])
        }
        return sb.toString()
    }

    fun generateDeviceId(): String {
        return "and_" + generateGatewayKey(20)
    }

    fun todayDateKeyDhaka(nowMs: Long = System.currentTimeMillis()): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("Asia/Dhaka")
        return fmt.format(Date(nowMs))
    }

    fun canAcceptDialCommand(
        paused: Boolean,
        isBusy: Boolean,
        dailyDialCount: Int,
        dailyDialLimit: Int
    ): String? {
        if (paused) return "গেটওয়ে বিরতিতে আছে (অ্যাপ থেকে চালু করুন)"
        if (isBusy) return "SIM-এ আরেকটি কল চলছে — একসাথে কেবল ১টি কল করা যায়"
        if (dailyDialCount >= dailyDialLimit) {
            return "আজকের দৈনিক কল সীমা ($dailyDialLimit) পূর্ণ হয়েছে"
        }
        return null
    }
}
