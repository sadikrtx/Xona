package com.xona.staffapp.data

import android.os.Build
import com.xona.staffapp.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.UUID
import java.util.concurrent.TimeUnit

data class HeartbeatSyncResult(
    val ok: Boolean,
    val revokedByOwner: Boolean = false,
    val deactivated: Boolean = false,
    val ringGroup: Boolean = true,
    val serverAvailability: StaffAvailability = StaffAvailability.AVAILABLE
)

class FirestoreStaffClient(
    private val projectId: String = BuildConfig.FIREBASE_PROJECT_ID,
    private val apiKey: String = BuildConfig.FIREBASE_API_KEY
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val dbPath = "projects/$projectId/databases/(default)"
    private val baseUrl = "https://firestore.googleapis.com/v1/$dbPath/documents"

    private fun docName(relativePath: String): String = "$dbPath/documents/$relativePath"

    suspend fun ensureFreshToken(
        store: SecureAuthStore,
        authClient: FirebaseAuthRestClient
    ): StaffSession? {
        val current = store.loadSession() ?: return null
        if (System.currentTimeMillis() < current.tokenExpiresAtMs) return current
        val refreshed = authClient.refreshIdToken(current.refreshToken).getOrNull() ?: return current
        store.updateTokens(refreshed.first, refreshed.second, refreshed.third)
        return current.copy(
            idToken = refreshed.first,
            refreshToken = refreshed.second,
            tokenExpiresAtMs = refreshed.third
        )
    }

    suspend fun fetchPublicInvite(token: String): Result<PublicInvitePreview> =
        withContext(Dispatchers.IO) {
            try {
                val doc = getDocument("publicInvites/$token", idToken = null)
                    ?: return@withContext Result.failure(IllegalStateException("আমন্ত্রণ লিংকটি পাওয়া যায়নি বা মেয়াদ শেষ"))
                val fields = doc.optJSONObject("fields")
                    ?: return@withContext Result.failure(IllegalStateException("আমন্ত্রণ তথ্য অসম্পূর্ণ"))
                Result.success(
                    PublicInvitePreview(
                        token = strField(fields, "token") ?: token,
                        tenantId = strField(fields, "tenantId").orEmpty(),
                        inviteId = strField(fields, "inviteId").orEmpty(),
                        businessName = strField(fields, "businessName") ?: "Xona",
                        inviteeName = strField(fields, "inviteeName") ?: "স্টাফ",
                        inviteeEmail = strField(fields, "inviteeEmail").orEmpty(),
                        extension = intField(fields, "extension") ?: 101,
                        status = strField(fields, "status") ?: "pending",
                        expiresAtMs = tsFieldMs(fields, "expiresAt")
                    )
                )
            } catch (_: Exception) {
                Result.failure(IllegalStateException("আমন্ত্রণ যাচাই করা যায়নি"))
            }
        }

    suspend fun acceptStaffInviteAtomic(
        invite: PublicInvitePreview,
        auth: AuthTokensResult,
        deviceId: String,
        fcmToken: String?
    ): Result<Unit> = withContext(Dispatchers.IO) {
        try {
            val staffPath = "tenants/${invite.tenantId}/staff/${auth.uid}"
            val userPath = "users/${auth.uid}"
            val tenantInvitePath = "tenants/${invite.tenantId}/staffInvites/${invite.inviteId}"
            val publicInvitePath = "publicInvites/${invite.token}"

            val writes = JSONArray()

            // 1) Create tenants/{tenantId}/staff/{uid}
            val staffFields = JSONObject()
                .put("uid", strVal(auth.uid))
                .put("email", strVal(invite.inviteeEmail.lowercase()))
                .put("name", strVal(invite.inviteeName))
                .put("extension", intVal(invite.extension))
                .put("role", strVal("staff"))
                .put("active", boolVal(true))
                .put("ringGroup", boolVal(true))
                .put("availability", strVal("available"))
                .put("inviteToken", strVal(invite.token))
                .put("mobileApp", buildMobileAppMapValue(deviceId, fcmToken, active = true))

            writes.put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(staffPath))
                            .put("fields", staffFields)
                    )
                    .put("currentDocument", JSONObject().put("exists", false))
                    .put(
                        "updateTransforms",
                        JSONArray()
                            .put(serverTimeTransform("createdAt"))
                            .put(serverTimeTransform("lastSeenAt"))
                            .put(serverTimeTransform("mobileApp.pairedAt"))
                            .put(serverTimeTransform("mobileApp.lastSeenAt"))
                    )
            )

            // 2) Create users/{uid}
            val userFields = JSONObject()
                .put("uid", strVal(auth.uid))
                .put("name", strVal(invite.inviteeName))
                .put("email", strVal(invite.inviteeEmail.lowercase()))
                .put("tenantId", strVal(invite.tenantId))
                .put("role", strVal("staff"))

            writes.put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(userPath))
                            .put("fields", userFields)
                    )
                    .put(
                        "updateTransforms",
                        JSONArray().put(serverTimeTransform("createdAt"))
                    )
            )

            // 3) Mark tenants/{tenantId}/staffInvites/{inviteId} accepted
            writes.put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(tenantInvitePath))
                            .put(
                                "fields",
                                JSONObject()
                                    .put("status", strVal("accepted"))
                                    .put("acceptedByUid", strVal(auth.uid))
                            )
                    )
                    .put(
                        "updateMask",
                        JSONObject().put(
                            "fieldPaths",
                            JSONArray().put("status").put("acceptedByUid")
                        )
                    )
                    .put(
                        "updateTransforms",
                        JSONArray().put(serverTimeTransform("acceptedAt"))
                    )
            )

            // 4) Mark publicInvites/{token} accepted
            writes.put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(publicInvitePath))
                            .put(
                                "fields",
                                JSONObject().put("status", strVal("accepted"))
                            )
                    )
                    .put(
                        "updateMask",
                        JSONObject().put("fieldPaths", JSONArray().put("status"))
                    )
            )

            val ok = commitWrites(writes, auth.idToken)
            if (ok) Result.success(Unit)
            else Result.failure(IllegalStateException("আমন্ত্রণ গ্রহণ করা যায়নি — ইমেইল ও মেয়াদ যাচাই করুন"))
        } catch (_: Exception) {
            Result.failure(IllegalStateException("আমন্ত্রণ সংযোগে সমস্যা হয়েছে"))
        }
    }

    suspend fun resolveSessionProfile(
        auth: AuthTokensResult,
        deviceId: String,
        fcmToken: String?
    ): Result<StaffSession> = withContext(Dispatchers.IO) {
        try {
            val userDoc = getDocument("users/${auth.uid}", auth.idToken)
                ?: return@withContext Result.failure(IllegalStateException("এই অ্যাকাউন্টে কোনো Xona ব্যবসা যুক্ত নেই"))
            val uFields = userDoc.optJSONObject("fields")
                ?: return@withContext Result.failure(IllegalStateException("ইউজার প্রোফাইল অসম্পূর্ণ"))

            val tenantId = strField(uFields, "tenantId").orEmpty()
            if (tenantId.isBlank()) {
                return@withContext Result.failure(IllegalStateException("ব্যবসার তথ্য পাওয়া যায়নি"))
            }

            val tenantDoc = getDocument("tenants/$tenantId", auth.idToken)
            val tFields = tenantDoc?.optJSONObject("fields")
            val businessName = strField(tFields, "businessName") ?: "Xona"

            val staffDoc = getDocument("tenants/$tenantId/staff/${auth.uid}", auth.idToken)
                ?: return@withContext Result.failure(IllegalStateException("এই টিমে আপনার স্টাফ প্রোফাইল পাওয়া যায়নি"))
            val sFields = staffDoc.optJSONObject("fields")
                ?: return@withContext Result.failure(IllegalStateException("স্টাফ তথ্য অসম্পূর্ণ"))

            val active = boolField(sFields, "active") ?: false
            if (!active) {
                return@withContext Result.failure(IllegalStateException("আপনার স্টাফ অ্যাকাউন্টটি নিষ্ক্রিয় করা আছে"))
            }

            val sipDoc = getDocument("tenants/$tenantId/private/sipSettings", auth.idToken)
            val sipConfigured = !strField(sipDoc?.optJSONObject("fields"), "sipNumber").isNullOrBlank()

            val simPtrDoc = getDocument("tenants/$tenantId/simGateway/current", auth.idToken)
            val simPtrFields = simPtrDoc?.optJSONObject("fields")
            val simKey = if (strField(simPtrFields, "status") == "active") {
                strField(simPtrFields, "gatewayKey")
            } else null

            var simOnline = false
            if (!simKey.isNullOrBlank()) {
                val linkDoc = getDocument("simGatewayLinks/$simKey", auth.idToken)
                val linkFields = linkDoc?.optJSONObject("fields")
                val lastSeen = tsFieldMs(linkFields, "lastSeenAt")
                simOnline = strField(linkFields, "status") == "active" &&
                    lastSeen > 0L && (System.currentTimeMillis() - lastSeen) <= 90_000L
            }

            val session = StaffSession(
                uid = auth.uid,
                email = auth.email,
                name = strField(sFields, "name") ?: strField(uFields, "name") ?: "স্টাফ",
                tenantId = tenantId,
                businessName = businessName,
                extension = intField(sFields, "extension") ?: 101,
                role = strField(sFields, "role") ?: "staff",
                ringGroup = boolField(sFields, "ringGroup") ?: true,
                availability = StaffAvailability.fromWire(strField(sFields, "availability")),
                idToken = auth.idToken,
                refreshToken = auth.refreshToken,
                tokenExpiresAtMs = auth.expiresAtMs,
                deviceId = deviceId,
                fcmToken = fcmToken,
                sipConfigured = sipConfigured,
                simGatewayKey = simKey,
                simGatewayOnline = simOnline,
                recordingEnabled = false
            )

            // Register this Android device cleanly on staff/{uid}.mobileApp
            registerOrHeartbeatDevice(session, isInitialRegister = true)
            Result.success(session)
        } catch (_: Exception) {
            Result.failure(IllegalStateException("প্রোফাইল লোড করা যায়নি। ইন্টারনেট সংযোগ দেখুন।"))
        }
    }

    suspend fun registerOrHeartbeatDevice(
        session: StaffSession,
        isInitialRegister: Boolean = false
    ): HeartbeatSyncResult = withContext(Dispatchers.IO) {
        try {
            val staffPath = "tenants/${session.tenantId}/staff/${session.uid}"

            // First check if owner revoked this device or deactivated staff
            if (!isInitialRegister) {
                val existingDoc = getDocument(staffPath, session.idToken)
                val existingFields = existingDoc?.optJSONObject("fields")
                if (existingFields != null) {
                    val active = boolField(existingFields, "active") ?: true
                    if (!active) {
                        return@withContext HeartbeatSyncResult(ok = false, deactivated = true)
                    }
                    val mobileAppMap = existingFields.optJSONObject("mobileApp")
                        ?.optJSONObject("mapValue")?.optJSONObject("fields")
                    if (mobileAppMap != null) {
                        val status = strField(mobileAppMap, "status")
                        val registeredDeviceId = strField(mobileAppMap, "deviceId")
                        if (status == "revoked" || (!registeredDeviceId.isNullOrBlank() && registeredDeviceId != session.deviceId)) {
                            return@withContext HeartbeatSyncResult(ok = false, revokedByOwner = true)
                        }
                    }
                }
            }

            val mobileAppVal = buildMobileAppMapValue(
                deviceId = session.deviceId,
                fcmToken = session.fcmToken,
                active = true
            )

            val writes = JSONArray().put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(staffPath))
                            .put(
                                "fields",
                                JSONObject()
                                    .put("availability", strVal(session.availability.wireValue))
                                    .put("mobileApp", mobileAppVal)
                            )
                    )
                    .put(
                        "updateMask",
                        JSONObject().put(
                            "fieldPaths",
                            JSONArray().put("availability").put("mobileApp")
                        )
                    )
                    .put(
                        "updateTransforms",
                        JSONArray()
                            .put(serverTimeTransform("lastSeenAt"))
                            .put(serverTimeTransform("mobileApp.lastSeenAt"))
                            .apply {
                                if (isInitialRegister) {
                                    put(serverTimeTransform("mobileApp.pairedAt"))
                                }
                            }
                    )
            )

            val committed = commitWrites(writes, session.idToken)
            val refreshed = getDocument(staffPath, session.idToken)?.optJSONObject("fields")
            HeartbeatSyncResult(
                ok = committed,
                ringGroup = boolField(refreshed, "ringGroup") ?: session.ringGroup,
                serverAvailability = StaffAvailability.fromWire(strField(refreshed, "availability"))
            )
        } catch (_: Exception) {
            HeartbeatSyncResult(ok = false)
        }
    }

    suspend fun clearDeviceOnLogout(session: StaffSession) = withContext(Dispatchers.IO) {
        runCatching {
            val staffPath = "tenants/${session.tenantId}/staff/${session.uid}"
            val writes = JSONArray().put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(staffPath))
                            .put(
                                "fields",
                                JSONObject()
                                    .put("availability", strVal("away"))
                                    .put(
                                        "mobileApp",
                                        buildMobileAppMapValue(
                                            deviceId = session.deviceId,
                                            fcmToken = null,
                                            active = false
                                        )
                                    )
                            )
                    )
                    .put(
                        "updateMask",
                        JSONObject().put(
                            "fieldPaths",
                            JSONArray().put("availability").put("mobileApp")
                        )
                    )
                    .put(
                        "updateTransforms",
                        JSONArray().put(serverTimeTransform("lastSeenAt"))
                    )
            )
            commitWrites(writes, session.idToken)
        }
    }

    suspend fun fetchRingGroupPeers(session: StaffSession): List<RingGroupPeer> =
        withContext(Dispatchers.IO) {
            val docs = listCollection("tenants/${session.tenantId}/staff", session.idToken)
            val nowMs = System.currentTimeMillis()
            docs.mapNotNull { doc ->
                val fields = doc.optJSONObject("fields") ?: return@mapNotNull null
                val active = boolField(fields, "active") ?: false
                val ringGroup = boolField(fields, "ringGroup") ?: false
                if (!active || !ringGroup) return@mapNotNull null

                val lastSeenMs = tsFieldMs(fields, "lastSeenAt")
                val online = lastSeenMs > 0L && (nowMs - lastSeenMs) <= StaffDomainLogic.PRESENCE_ONLINE_WINDOW_MS

                val mobileMap = fields.optJSONObject("mobileApp")
                    ?.optJSONObject("mapValue")?.optJSONObject("fields")
                val appLastSeen = tsFieldMs(mobileMap, "lastSeenAt")
                val appOnline = boolField(mobileMap, "installed") == true &&
                    strField(mobileMap, "status") == "active" &&
                    appLastSeen > 0L && (nowMs - appLastSeen) <= StaffDomainLogic.PRESENCE_ONLINE_WINDOW_MS

                RingGroupPeer(
                    uid = strField(fields, "uid") ?: doc.optString("name").substringAfterLast("/"),
                    name = strField(fields, "name") ?: "স্টাফ",
                    extension = intField(fields, "extension") ?: 101,
                    availability = StaffAvailability.fromWire(strField(fields, "availability")),
                    online = online,
                    mobileAppOnline = appOnline
                )
            }.sortedBy { it.extension }
        }

    suspend fun fetchIncomingCalls(session: StaffSession): List<IncomingHandoffCall> =
        withContext(Dispatchers.IO) {
            val docs = listCollection("tenants/${session.tenantId}/incomingCalls", session.idToken, pageSize = 30)
            docs.mapNotNull { parseIncomingCallDoc(it, session.tenantId) }
                .sortedByDescending { it.createdAtMs }
        }

    suspend fun fetchIncomingCallById(session: StaffSession, callId: String): IncomingHandoffCall? =
        withContext(Dispatchers.IO) {
            val doc = getDocument("tenants/${session.tenantId}/incomingCalls/$callId", session.idToken)
                ?: return@withContext null
            parseIncomingCallDoc(doc, session.tenantId)
        }

    /**
     * Exact parity with web staffUtils.ts `answerIncomingCallTx`:
     * Uses Firestore :beginTransaction + optimistic precondition on `incomingCalls/{callId}`
     * so across web + Android devices, ONLY ONE staff member wins the call lock.
     */
    suspend fun answerIncomingCallTx(
        session: StaffSession,
        callId: String
    ): FirstAnswerResult = withContext(Dispatchers.IO) {
        try {
            val callPath = "tenants/${session.tenantId}/incomingCalls/$callId"
            val staffPath = "tenants/${session.tenantId}/staff/${session.uid}"

            val txId = beginTransaction(session.idToken)
                ?: return@withContext FirstAnswerResult.Error("সার্ভার ট্রানজ্যাকশন শুরু করা যায়নি")

            val callDoc = getDocument(callPath, session.idToken, transactionId = txId)
                ?: return@withContext FirstAnswerResult.AlreadyEndedOrMissed
            val parsed = parseIncomingCallDoc(callDoc, session.tenantId)
                ?: return@withContext FirstAnswerResult.AlreadyEndedOrMissed

            if (parsed.status == "answered") {
                return@withContext if (parsed.answeredBy == session.uid) {
                    FirstAnswerResult.Won(parsed)
                } else {
                    FirstAnswerResult.LostToOther(parsed.answeredByName ?: "অন্য স্টাফ")
                }
            }
            if (parsed.status != "ringing") {
                return@withContext FirstAnswerResult.AlreadyEndedOrMissed
            }

            val writes = JSONArray()
            val callUpdate = JSONObject()
                .put(
                    "update",
                    JSONObject()
                        .put("name", docName(callPath))
                        .put(
                            "fields",
                            JSONObject()
                                .put("status", strVal("answered"))
                                .put("answeredBy", strVal(session.uid))
                                .put("answeredByName", strVal(session.name))
                        )
                )
                .put(
                    "updateMask",
                    JSONObject().put(
                        "fieldPaths",
                        JSONArray().put("status").put("answeredBy").put("answeredByName")
                    )
                )
                .put("updateTransforms", JSONArray().put(serverTimeTransform("answeredAt")))

            if (!parsed.updateTime.isNullOrBlank()) {
                callUpdate.put("currentDocument", JSONObject().put("updateTime", parsed.updateTime))
            }
            writes.put(callUpdate)

            // Mark winning staff as busy atomically in same transaction
            writes.put(
                JSONObject()
                    .put(
                        "update",
                        JSONObject()
                            .put("name", docName(staffPath))
                            .put(
                                "fields",
                                JSONObject().put("availability", strVal("busy"))
                            )
                    )
                    .put(
                        "updateMask",
                        JSONObject().put("fieldPaths", JSONArray().put("availability"))
                    )
                    .put("updateTransforms", JSONArray().put(serverTimeTransform("lastSeenAt")))
            )

            val committed = commitWrites(writes, session.idToken, transactionId = txId)
            if (committed) {
                val wonCall = parsed.copy(
                    status = "answered",
                    answeredBy = session.uid,
                    answeredByName = session.name,
                    answeredAtMs = System.currentTimeMillis()
                )
                FirstAnswerResult.Won(wonCall)
            } else {
                // Transaction conflict — another staff won first; fetch winner name immediately
                val latest = fetchIncomingCallById(session, callId)
                if (latest?.status == "answered" && latest.answeredBy != session.uid) {
                    FirstAnswerResult.LostToOther(latest.answeredByName ?: "অন্য স্টাফ")
                } else {
                    FirstAnswerResult.AlreadyEndedOrMissed
                }
            }
        } catch (_: Exception) {
            FirstAnswerResult.Error("কলটি রিসিভ করা যায়নি — নেটওয়ার্ক যাচাই করুন")
        }
    }

    suspend fun declineIncomingCall(session: StaffSession, callId: String) =
        withContext(Dispatchers.IO) {
            runCatching {
                val callPath = "tenants/${session.tenantId}/incomingCalls/$callId"
                val existing = fetchIncomingCallById(session, callId) ?: return@runCatching
                if (existing.status != "ringing") return@runCatching

                val nextDeclined = (existing.declinedBy + session.uid).distinct()
                val peers = fetchRingGroupPeers(session)
                val remaining = peers.count {
                    it.online && it.availability == StaffAvailability.AVAILABLE && !nextDeclined.contains(it.uid)
                }

                val fields = JSONObject().put("declinedBy", strArrayVal(nextDeclined))
                val mask = JSONArray().put("declinedBy")
                val transforms = JSONArray()

                if (remaining == 0) {
                    fields.put("status", strVal("missed"))
                    mask.put("status")
                    transforms.put(serverTimeTransform("endedAt"))
                }

                val writeObj = JSONObject()
                    .put("update", JSONObject().put("name", docName(callPath)).put("fields", fields))
                    .put("updateMask", JSONObject().put("fieldPaths", mask))
                if (transforms.length() > 0) {
                    writeObj.put("updateTransforms", transforms)
                }
                commitWrites(JSONArray().put(writeObj), session.idToken)
            }
        }

    suspend fun writeStaffWebRtcAnswer(session: StaffSession, callId: String, sdpJson: String): Boolean =
        withContext(Dispatchers.IO) {
            val callPath = "tenants/${session.tenantId}/incomingCalls/$callId"
            val writeObj = JSONObject()
                .put(
                    "update",
                    JSONObject()
                        .put("name", docName(callPath))
                        .put("fields", JSONObject().put("staffAnswer", strVal(sdpJson)))
                )
                .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("staffAnswer")))
            commitWrites(JSONArray().put(writeObj), session.idToken)
        }

    suspend fun appendStaffWebRtcIce(session: StaffSession, callId: String, candidateJson: String): Boolean =
        withContext(Dispatchers.IO) {
            val callPath = "tenants/${session.tenantId}/incomingCalls/$callId"
            val writeObj = JSONObject()
                .put(
                    "transform",
                    JSONObject()
                        .put("document", docName(callPath))
                        .put(
                            "fieldTransforms",
                            JSONArray().put(
                                JSONObject()
                                    .put("fieldPath", "staffIce")
                                    .put(
                                        "appendMissingElements",
                                        JSONObject().put("values", JSONArray().put(strVal(candidateJson)))
                                    )
                            )
                        )
                )
            commitWrites(JSONArray().put(writeObj), session.idToken)
        }

    suspend fun endAnsweredCall(session: StaffSession, callId: String, durationSeconds: Int) =
        withContext(Dispatchers.IO) {
            runCatching {
                val callPath = "tenants/${session.tenantId}/incomingCalls/$callId"
                val staffPath = "tenants/${session.tenantId}/staff/${session.uid}"

                val writes = JSONArray()
                    .put(
                        JSONObject()
                            .put(
                                "update",
                                JSONObject()
                                    .put("name", docName(callPath))
                                    .put(
                                        "fields",
                                        JSONObject()
                                            .put("status", strVal("ended"))
                                            .put("durationSeconds", intVal(durationSeconds.coerceAtLeast(0)))
                                    )
                            )
                            .put(
                                "updateMask",
                                JSONObject().put(
                                    "fieldPaths",
                                    JSONArray().put("status").put("durationSeconds")
                                )
                            )
                            .put("updateTransforms", JSONArray().put(serverTimeTransform("endedAt")))
                    )
                    .put(
                        JSONObject()
                            .put(
                                "update",
                                JSONObject()
                                    .put("name", docName(staffPath))
                                    .put("fields", JSONObject().put("availability", strVal("available")))
                            )
                            .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("availability")))
                            .put("updateTransforms", JSONArray().put(serverTimeTransform("lastSeenAt")))
                    )

                commitWrites(writes, session.idToken)
            }
        }

    suspend fun fetchLiveAiCalls(session: StaffSession): List<LiveAiCall> =
        withContext(Dispatchers.IO) {
            val docs = listCollection("tenants/${session.tenantId}/calls", session.idToken, pageSize = 25)
            docs.mapNotNull { doc ->
                val fields = doc.optJSONObject("fields") ?: return@mapNotNull null
                val status = strField(fields, "status")
                if (status != "in_progress") return@mapNotNull null
                val id = doc.optString("name").substringAfterLast("/")
                LiveAiCall(
                    callId = id,
                    customerName = strField(fields, "customerName") ?: "কাস্টমার",
                    customerPhone = strField(fields, "customerPhone"),
                    summary = strField(fields, "summary") ?: "AI বর্তমানে কাস্টমারের সাথে কথা বলছে",
                    source = strField(fields, "source") ?: "widget",
                    startedAtMs = tsFieldMs(fields, "startedAt")
                )
            }.sortedByDescending { it.startedAtMs }
        }

    /**
     * Atomic first-winner takeover of a live AI call:
     * Creates `tenants/{tenantId}/incomingCalls/takeover_{callId}` with `currentDocument.exists = false`.
     * First staff member wins; any concurrent staff member gets ALREADY_EXISTS and sees who took it.
     */
    suspend fun takeoverLiveAiCall(session: StaffSession, liveCall: LiveAiCall): FirstAnswerResult =
        withContext(Dispatchers.IO) {
            try {
                val safeId = "takeover_" + liveCall.callId.replace(Regex("[^A-Za-z0-9_\\-]"), "").take(80)
                val callPath = "tenants/${session.tenantId}/incomingCalls/$safeId"
                val staffPath = "tenants/${session.tenantId}/staff/${session.uid}"

                val fields = JSONObject()
                    .put("status", strVal("answered"))
                    .put("source", strVal("ai-takeover"))
                    .put("customerName", strVal(liveCall.customerName.take(120)))
                    .put("summary", strVal(liveCall.summary.take(2000)))
                    .put("reason", strVal("স্টাফ লাইভ AI কলটি টেকওভার করেছেন — AI ভদ্রভাবে বিদায় নিচ্ছে"))
                    .put("answeredBy", strVal(session.uid))
                    .put("answeredByName", strVal(session.name))
                    .put("declinedBy", strArrayVal(emptyList()))
                    .put("isTest", boolVal(false))

                if (!liveCall.customerPhone.isNullOrBlank()) {
                    fields.put("customerPhone", strVal(liveCall.customerPhone.take(40)))
                }

                val writes = JSONArray()
                    .put(
                        JSONObject()
                            .put("update", JSONObject().put("name", docName(callPath)).put("fields", fields))
                            .put("currentDocument", JSONObject().put("exists", false))
                            .put(
                                "updateTransforms",
                                JSONArray()
                                    .put(serverTimeTransform("createdAt"))
                                    .put(serverTimeTransform("answeredAt"))
                            )
                    )
                    .put(
                        JSONObject()
                            .put(
                                "update",
                                JSONObject()
                                    .put("name", docName(staffPath))
                                    .put("fields", JSONObject().put("availability", strVal("busy")))
                            )
                            .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("availability")))
                            .put("updateTransforms", JSONArray().put(serverTimeTransform("lastSeenAt")))
                    )

                if (commitWrites(writes, session.idToken)) {
                    FirstAnswerResult.Won(
                        IncomingHandoffCall(
                            callId = safeId,
                            tenantId = session.tenantId,
                            status = "answered",
                            source = "ai-takeover",
                            customerName = liveCall.customerName,
                            customerPhone = liveCall.customerPhone,
                            summary = liveCall.summary,
                            reason = "লাইভ AI টেকওভার",
                            orderId = null,
                            createdAtMs = System.currentTimeMillis(),
                            answeredBy = session.uid,
                            answeredByName = session.name,
                            answeredAtMs = System.currentTimeMillis(),
                            declinedBy = emptyList(),
                            isTest = false,
                            customerOffer = null,
                            customerIce = emptyList(),
                            staffAnswer = null,
                            staffIce = emptyList()
                        )
                    )
                } else {
                    val existing = fetchIncomingCallById(session, safeId)
                    if (existing?.answeredByName != null && existing.answeredBy != session.uid) {
                        FirstAnswerResult.LostToOther(existing.answeredByName)
                    } else {
                        FirstAnswerResult.Error("কলটি টেকওভার করা যায়নি")
                    }
                }
            } catch (_: Exception) {
                FirstAnswerResult.Error("টেকওভার সংযোগে সমস্যা হয়েছে")
            }
        }

    suspend fun fetchPendingCallbacks(session: StaffSession): List<CallbackTicket> =
        withContext(Dispatchers.IO) {
            val tickets = mutableListOf<CallbackTicket>()

            val handoffTickets = listCollection("tenants/${session.tenantId}/callbackTickets", session.idToken, 40)
            for (doc in handoffTickets) {
                val f = doc.optJSONObject("fields") ?: continue
                val status = strField(f, "status") ?: "pending"
                if (status != "pending") continue
                tickets.add(
                    CallbackTicket(
                        id = doc.optString("name").substringAfterLast("/"),
                        sourceCollection = "callbackTickets",
                        customerName = strField(f, "customerName"),
                        customerPhone = strField(f, "customerPhone") ?: continue,
                        reason = strField(f, "reason"),
                        summary = strField(f, "summary"),
                        orderId = strField(f, "orderId"),
                        status = status,
                        createdAtMs = tsFieldMs(f, "createdAt")
                    )
                )
            }

            val legacyCallbacks = listCollection("tenants/${session.tenantId}/callbacks", session.idToken, 40)
            for (doc in legacyCallbacks) {
                val f = doc.optJSONObject("fields") ?: continue
                val status = strField(f, "status") ?: "pending"
                if (status != "pending") continue
                tickets.add(
                    CallbackTicket(
                        id = doc.optString("name").substringAfterLast("/"),
                        sourceCollection = "callbacks",
                        customerName = strField(f, "customerName"),
                        customerPhone = strField(f, "customerPhone") ?: continue,
                        reason = strField(f, "reason"),
                        summary = null,
                        orderId = null,
                        status = status,
                        createdAtMs = tsFieldMs(f, "createdAt")
                    )
                )
            }

            tickets.sortedBy { it.createdAtMs }
        }

    suspend fun markCallbackDone(
        session: StaffSession,
        ticket: CallbackTicket,
        outcomeNote: String
    ): Boolean = withContext(Dispatchers.IO) {
        val path = "tenants/${session.tenantId}/${ticket.sourceCollection}/${ticket.id}"
        val cleanNote = outcomeNote.trim().take(380)
        val writeObj = if (ticket.sourceCollection == "callbackTickets") {
            val fields = JSONObject()
                .put("status", strVal("done"))
                .put("doneBy", strVal(session.name.take(100)))
            val mask = JSONArray().put("status").put("doneBy")
            if (cleanNote.isNotEmpty()) {
                fields.put("outcomeNote", strVal(cleanNote))
                mask.put("outcomeNote")
            }
            JSONObject()
                .put("update", JSONObject().put("name", docName(path)).put("fields", fields))
                .put("updateMask", JSONObject().put("fieldPaths", mask))
                .put("updateTransforms", JSONArray().put(serverTimeTransform("doneAt")))
        } else {
            JSONObject()
                .put(
                    "update",
                    JSONObject()
                        .put("name", docName(path))
                        .put(
                            "fields",
                            JSONObject()
                                .put("status", strVal("completed"))
                                .put("calledBy", strVal(session.uid))
                                .put("calledByName", strVal(session.name.take(100)))
                        )
                )
                .put(
                    "updateMask",
                    JSONObject().put("fieldPaths", JSONArray().put("status").put("calledBy").put("calledByName"))
                )
                .put("updateTransforms", JSONArray().put(serverTimeTransform("calledAt")))
        }
        commitWrites(JSONArray().put(writeObj), session.idToken)
    }

    suspend fun createFallbackCallbackTicket(
        session: StaffSession,
        customerName: String,
        customerPhone: String,
        reason: String,
        summary: String,
        callId: String?
    ): Boolean = withContext(Dispatchers.IO) {
        val cleanPhone = StaffDomainLogic.normalizeBdPhone(customerPhone)
        if (cleanPhone.length < 4) return@withContext false
        val ticketId = "cb_" + UUID.randomUUID().toString().replace("-", "").take(18)
        val path = "tenants/${session.tenantId}/callbackTickets/$ticketId"

        val fields = JSONObject()
            .put("customerName", strVal(customerName.take(120)))
            .put("customerPhone", strVal(cleanPhone.take(30)))
            .put("reason", strVal(reason.take(300)))
            .put("summary", strVal(summary.take(1000)))
            .put("status", strVal("pending"))

        if (!callId.isNullOrBlank()) {
            fields.put("callId", strVal(callId.take(128)))
        }

        val writeObj = JSONObject()
            .put("update", JSONObject().put("name", docName(path)).put("fields", fields))
            .put("currentDocument", JSONObject().put("exists", false))
            .put("updateTransforms", JSONArray().put(serverTimeTransform("createdAt")))

        commitWrites(JSONArray().put(writeObj), session.idToken)
    }

    suspend fun triggerSimGatewayCallback(
        session: StaffSession,
        phone: String,
        customerName: String?
    ): Boolean = withContext(Dispatchers.IO) {
        val gatewayKey = session.simGatewayKey ?: return@withContext false
        val cleanPhone = StaffDomainLogic.normalizeBdPhone(phone)
        if (cleanPhone.length < 6) return@withContext false

        val cmdId = "cmd_" + UUID.randomUUID().toString().replace("-", "").take(16)
        val cmdMap = JSONObject()
            .put("commandId", strVal(cmdId))
            .put("phone", strVal(cleanPhone))
            .put("requestedByUid", strVal(session.uid))
            .put("requestedByName", strVal(session.name))
            .put("requestedByExtension", intVal(session.extension))
            .put("status", strVal("pending"))
            .put("createdAt", strVal(Instant.now().toString()))
        if (!customerName.isNullOrBlank()) {
            cmdMap.put("customerName", strVal(customerName.take(120)))
        }

        val writeObj = JSONObject()
            .put(
                "update",
                JSONObject()
                    .put("name", docName("simGatewayLinks/$gatewayKey"))
                    .put(
                        "fields",
                        JSONObject().put("activeCommand", JSONObject().put("mapValue", JSONObject().put("fields", cmdMap)))
                    )
            )
            .put("updateMask", JSONObject().put("fieldPaths", JSONArray().put("activeCommand")))
            .put("updateTransforms", JSONArray().put(serverTimeTransform("updatedAt")))

        commitWrites(JSONArray().put(writeObj), session.idToken)
    }

    suspend fun fetchTodayMyHistory(session: StaffSession): List<MyCallHistoryEntry> =
        withContext(Dispatchers.IO) {
            val dhakaStartOfDayMs = ZonedDateTime.now(ZoneId.of("Asia/Dhaka"))
                .toLocalDate()
                .atStartOfDay(ZoneId.of("Asia/Dhaka"))
                .toInstant()
                .toEpochMilli()

            val incoming = fetchIncomingCalls(session)
            incoming.filter { it.createdAtMs >= dhakaStartOfDayMs && !it.isTest }
                .mapNotNull { c ->
                    when {
                        c.answeredBy == session.uid -> MyCallHistoryEntry(
                            id = c.callId,
                            customerName = c.customerName,
                            customerPhone = c.customerPhone,
                            status = if (c.status == "answered") "answered" else "ended",
                            durationSeconds = 0,
                            summary = c.summary,
                            createdAtMs = c.createdAtMs
                        )
                        c.status == "missed" -> MyCallHistoryEntry(
                            id = c.callId,
                            customerName = c.customerName,
                            customerPhone = c.customerPhone,
                            status = "missed",
                            durationSeconds = 0,
                            summary = c.summary,
                            createdAtMs = c.createdAtMs,
                            missedWhileAvailable = !c.declinedBy.contains(session.uid)
                        )
                        c.status == "answered" || c.status == "ended" -> MyCallHistoryEntry(
                            id = c.callId,
                            customerName = c.customerName,
                            customerPhone = c.customerPhone,
                            status = "ended",
                            durationSeconds = 0,
                            summary = c.summary,
                            createdAtMs = c.createdAtMs,
                            answeredByOtherName = c.answeredByName
                        )
                        else -> null
                    }
                }
        }

    // ---- Low-level Firestore REST helpers ----

    private fun buildMobileAppMapValue(deviceId: String, fcmToken: String?, active: Boolean): JSONObject {
        val model = "${Build.MANUFACTURER} ${Build.MODEL}".trim().take(120).ifBlank { "Android" }
        val fields = JSONObject()
            .put("installed", boolVal(active))
            .put("deviceId", strVal(deviceId))
            .put("deviceModel", strVal(model))
            .put("platform", strVal("android"))
            .put("appVersion", strVal(BuildConfig.VERSION_NAME))
            .put("status", strVal(if (active) "active" else "revoked"))
        if (active && !fcmToken.isNullOrBlank()) {
            fields.put("fcmToken", strVal(fcmToken.take(512)))
        } else {
            fields.put("fcmToken", JSONObject().put("nullValue", JSONObject.NULL))
        }
        return JSONObject().put("mapValue", JSONObject().put("fields", fields))
    }

    private fun parseIncomingCallDoc(doc: JSONObject, tenantId: String): IncomingHandoffCall? {
        val f = doc.optJSONObject("fields") ?: return null
        val callId = doc.optString("name").substringAfterLast("/")
        if (callId.isBlank()) return null
        return IncomingHandoffCall(
            callId = callId,
            tenantId = tenantId,
            status = strField(f, "status") ?: return null,
            source = strField(f, "source") ?: "widget",
            customerName = strField(f, "customerName") ?: "কাস্টমার",
            customerPhone = strField(f, "customerPhone"),
            summary = strField(f, "summary") ?: "কাস্টমার স্টাফের সাথে কথা বলতে চান",
            reason = strField(f, "reason"),
            orderId = strField(f, "orderId"),
            createdAtMs = tsFieldMs(f, "createdAt"),
            answeredBy = strField(f, "answeredBy"),
            answeredByName = strField(f, "answeredByName"),
            answeredAtMs = tsFieldMs(f, "answeredAt").takeIf { it > 0L },
            declinedBy = strArrayField(f, "declinedBy"),
            isTest = boolField(f, "isTest") ?: false,
            customerOffer = strField(f, "customerOffer"),
            customerIce = strArrayField(f, "customerIce"),
            staffAnswer = strField(f, "staffAnswer"),
            staffIce = strArrayField(f, "staffIce"),
            updateTime = doc.optString("updateTime").takeIf { it.isNotBlank() }
        )
    }

    private fun getDocument(
        relativePath: String,
        idToken: String?,
        transactionId: String? = null
    ): JSONObject? {
        val urlBuilder = StringBuilder("$baseUrl/$relativePath?key=$apiKey")
        if (!transactionId.isNullOrBlank()) {
            urlBuilder.append("&transaction=").append(java.net.URLEncoder.encode(transactionId, "UTF-8"))
        }
        val reqBuilder = Request.Builder().url(urlBuilder.toString()).get()
        if (!idToken.isNullOrBlank()) {
            reqBuilder.addHeader("Authorization", "Bearer $idToken")
        }
        http.newCall(reqBuilder.build()).execute().use { res ->
            if (!res.isSuccessful) return null
            val raw = res.body?.string().orEmpty()
            return runCatching { JSONObject(raw) }.getOrNull()
        }
    }

    private fun listCollection(
        relativeCollectionPath: String,
        idToken: String,
        pageSize: Int = 50
    ): List<JSONObject> {
        val url = "$baseUrl/$relativeCollectionPath?pageSize=$pageSize&key=$apiKey"
        val req = Request.Builder()
            .url(url)
            .addHeader("Authorization", "Bearer $idToken")
            .get()
            .build()
        return runCatching {
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return emptyList()
                val json = JSONObject(res.body?.string().orEmpty())
                val arr = json.optJSONArray("documents") ?: return emptyList()
                (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
            }
        }.getOrDefault(emptyList())
    }

    private fun beginTransaction(idToken: String): String? {
        val body = JSONObject()
            .put("options", JSONObject().put("readWrite", JSONObject()))
        val req = Request.Builder()
            .url("$baseUrl:beginTransaction?key=$apiKey")
            .addHeader("Authorization", "Bearer $idToken")
            .post(body.toString().toRequestBody(jsonMediaType))
            .build()
        return runCatching {
            http.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                JSONObject(res.body?.string().orEmpty()).optString("transaction").takeIf { it.isNotBlank() }
            }
        }.getOrNull()
    }

    private fun commitWrites(
        writes: JSONArray,
        idToken: String,
        transactionId: String? = null
    ): Boolean {
        val body = JSONObject().put("writes", writes)
        if (!transactionId.isNullOrBlank()) {
            body.put("transaction", transactionId)
        }
        val req = Request.Builder()
            .url("$baseUrl:commit?key=$apiKey")
            .addHeader("Authorization", "Bearer $idToken")
            .post(body.toString().toRequestBody(jsonMediaType))
            .build()
        return runCatching {
            http.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    private fun serverTimeTransform(fieldPath: String): JSONObject =
        JSONObject()
            .put("fieldPath", fieldPath)
            .put("setToServerValue", "REQUEST_TIME")

    private fun strVal(v: String): JSONObject = JSONObject().put("stringValue", v)
    private fun intVal(v: Int): JSONObject = JSONObject().put("integerValue", v.toString())
    private fun boolVal(v: Boolean): JSONObject = JSONObject().put("booleanValue", v)
    private fun strArrayVal(list: List<String>): JSONObject {
        val arr = JSONArray()
        list.forEach { arr.put(strVal(it)) }
        return JSONObject().put("arrayValue", JSONObject().put("values", arr))
    }

    private fun strField(fields: JSONObject?, key: String): String? {
        val obj = fields?.optJSONObject(key) ?: return null
        if (obj.has("nullValue")) return null
        return obj.optString("stringValue").takeIf { it.isNotEmpty() }
    }

    private fun intField(fields: JSONObject?, key: String): Int? {
        val obj = fields?.optJSONObject(key) ?: return null
        return obj.optString("integerValue").toIntOrNull()
            ?: obj.optDouble("doubleValue", Double.NaN).takeIf { !it.isNaN() }?.toInt()
    }

    private fun boolField(fields: JSONObject?, key: String): Boolean? {
        val obj = fields?.optJSONObject(key) ?: return null
        return if (obj.has("booleanValue")) obj.optBoolean("booleanValue") else null
    }

    private fun tsFieldMs(fields: JSONObject?, key: String): Long {
        val raw = fields?.optJSONObject(key)?.optString("timestampValue") ?: return 0L
        return runCatching { Instant.parse(raw).toEpochMilli() }.getOrDefault(0L)
    }

    private fun strArrayField(fields: JSONObject?, key: String): List<String> {
        val values = fields?.optJSONObject(key)
            ?.optJSONObject("arrayValue")
            ?.optJSONArray("values") ?: return emptyList()
        return (0 until values.length()).mapNotNull { idx ->
            values.optJSONObject(idx)?.optString("stringValue")?.takeIf { it.isNotBlank() }
        }
    }
}
