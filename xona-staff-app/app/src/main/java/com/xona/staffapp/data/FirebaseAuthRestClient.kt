package com.xona.staffapp.data

import com.xona.staffapp.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class AuthTokensResult(
    val uid: String,
    val email: String,
    val idToken: String,
    val refreshToken: String,
    val expiresAtMs: Long
)

class FirebaseAuthRestClient(
    private val apiKey: String = BuildConfig.FIREBASE_API_KEY
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun signInWithPassword(email: String, password: String): Result<AuthTokensResult> =
        withContext(Dispatchers.IO) {
            try {
                val payload = JSONObject()
                    .put("email", email.trim().lowercase())
                    .put("password", password)
                    .put("returnSecureToken", true)

                val req = Request.Builder()
                    .url("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$apiKey")
                    .post(payload.toString().toRequestBody(jsonMediaType))
                    .build()

                http.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    if (!res.isSuccessful || json == null) {
                        val errCode = json?.optJSONObject("error")?.optString("message").orEmpty()
                        return@withContext Result.failure(IllegalStateException(mapAuthErrorBn(errCode)))
                    }
                    val expiresInSec = json.optString("expiresIn", "3600").toLongOrNull() ?: 3600L
                    Result.success(
                        AuthTokensResult(
                            uid = json.getString("localId"),
                            email = json.optString("email", email.trim().lowercase()),
                            idToken = json.getString("idToken"),
                            refreshToken = json.getString("refreshToken"),
                            expiresAtMs = System.currentTimeMillis() + (expiresInSec - 90L).coerceAtLeast(60L) * 1000L
                        )
                    )
                }
            } catch (_: Exception) {
                Result.failure(IllegalStateException("ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন"))
            }
        }

    suspend fun signUpWithPassword(email: String, password: String): Result<AuthTokensResult> =
        withContext(Dispatchers.IO) {
            try {
                val payload = JSONObject()
                    .put("email", email.trim().lowercase())
                    .put("password", password)
                    .put("returnSecureToken", true)

                val req = Request.Builder()
                    .url("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=$apiKey")
                    .post(payload.toString().toRequestBody(jsonMediaType))
                    .build()

                http.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    if (!res.isSuccessful || json == null) {
                        val errCode = json?.optJSONObject("error")?.optString("message").orEmpty()
                        return@withContext Result.failure(IllegalStateException(mapAuthErrorBn(errCode)))
                    }
                    val expiresInSec = json.optString("expiresIn", "3600").toLongOrNull() ?: 3600L
                    Result.success(
                        AuthTokensResult(
                            uid = json.getString("localId"),
                            email = json.optString("email", email.trim().lowercase()),
                            idToken = json.getString("idToken"),
                            refreshToken = json.getString("refreshToken"),
                            expiresAtMs = System.currentTimeMillis() + (expiresInSec - 90L).coerceAtLeast(60L) * 1000L
                        )
                    )
                }
            } catch (_: Exception) {
                Result.failure(IllegalStateException("অ্যাকাউন্ট তৈরি করা যায়নি। ইন্টারনেট সংযোগ দেখুন।"))
            }
        }

    suspend fun refreshIdToken(refreshToken: String): Result<Triple<String, String, Long>> =
        withContext(Dispatchers.IO) {
            try {
                val form = FormBody.Builder()
                    .add("grant_type", "refresh_token")
                    .add("refresh_token", refreshToken)
                    .build()

                val req = Request.Builder()
                    .url("https://securetoken.googleapis.com/v1/token?key=$apiKey")
                    .post(form)
                    .build()

                http.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    if (!res.isSuccessful || json == null) {
                        return@withContext Result.failure(IllegalStateException("সেশন মেয়াদ শেষ — আবার লগইন করুন"))
                    }
                    val newIdToken = json.getString("id_token")
                    val newRefresh = json.optString("refresh_token", refreshToken)
                    val expiresInSec = json.optString("expires_in", "3600").toLongOrNull() ?: 3600L
                    val expiresAtMs = System.currentTimeMillis() + (expiresInSec - 90L).coerceAtLeast(60L) * 1000L
                    Result.success(Triple(newIdToken, newRefresh, expiresAtMs))
                }
            } catch (_: Exception) {
                Result.failure(IllegalStateException("টোকেন রিফ্রেশ করা যায়নি"))
            }
        }

    private fun mapAuthErrorBn(code: String): String = when {
        code.contains("INVALID_LOGIN_CREDENTIALS") || code.contains("INVALID_PASSWORD") || code.contains("EMAIL_NOT_FOUND") ->
            "ইমেইল অথবা পাসওয়ার্ড সঠিক নয়"
        code.contains("EMAIL_EXISTS") ->
            "এই ইমেইলে ইতিমধ্যেই অ্যাকাউন্ট আছে — পাসওয়ার্ড দিয়ে লগইন করুন"
        code.contains("WEAK_PASSWORD") ->
            "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে"
        code.contains("TOO_MANY_ATTEMPTS") ->
            "অনেকবার ভুল চেষ্টা হয়েছে — কিছুক্ষণ পর আবার চেষ্টা করুন"
        code.contains("USER_DISABLED") ->
            "এই অ্যাকাউন্টটি নিষ্ক্রিয় করা আছে"
        else -> "লগইন সম্পন্ন হয়নি। আবার চেষ্টা করুন।"
    }
}
