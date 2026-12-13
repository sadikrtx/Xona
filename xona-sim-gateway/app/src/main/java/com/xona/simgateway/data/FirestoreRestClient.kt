package com.xona.simgateway.data

import com.xona.simgateway.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Lightweight Firestore REST v1 client targeting the owner's `xonacall` `(default)` database.
 * Enforces the exact same `firestore.rules` as the Web SDK and works on all Android devices
 * (including phones without Google Play Services).
 */
class FirestoreRestClient(
    private val projectId: String = BuildConfig.FIREBASE_PROJECT_ID,
    private val apiKey: String = BuildConfig.FIREBASE_API_KEY
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val docRootPath: String
        get() = "projects/$projectId/databases/(default)/documents"

    private val restBaseUrl: String
        get() = "https://firestore.googleapis.com/v1/$docRootPath"

    private fun withKey(url: String): String {
        if (apiKey.isBlank()) return url
        val sep = if (url.contains('?')) '&' else '?'
        return "$url${sep}key=$apiKey"
    }

    suspend fun lookupPairingCode(code: String): Result<PairingLookupResult> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url(withKey("$restBaseUrl/simPairingCodes/$code"))
                .get()
                .build()

            http.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (resp.code == 404) {
                    return@withContext Result.failure(IOException("কোডটি সঠিক নয় বা খুঁজে পাওয়া যায়নি"))
                }
                if (!resp.isSuccessful) {
                    return@withContext Result.failure(IOException("সার্ভারের সাথে সংযোগ ব্যর্থ (${resp.code})"))
                }
                val fields = JSONObject(body).optJSONObject("fields")
                    ?: return@withContext Result.failure(IOException("পেয়ারিং ডেটা অসম্পূর্ণ"))

                val status = readString(fields, "status") ?: "unknown"
                val tenantId = readString(fields, "tenantId").orEmpty()
                val businessName = readString(fields, "businessName") ?: "Xona Business"
                val expiresAtMs = readTimestampMs(fields, "expiresAt")

                if (status != "pending") {
                    return@withContext Result.failure(
                        IOException(
                            if (status == "claimed") "এই কোডটি আগেই ব্যবহার করা হয়েছে"
                            else "এই কোডটি বাতিল করা হয়েছে"
                        )
                    )
                }
                if (expiresAtMs in 1..System.currentTimeMillis()) {
                    return@withContext Result.failure(IOException("কোডটির ১০ মিনিট মেয়াদ শেষ হয়ে গেছে — প্যানেল থেকে নতুন কোড নিন"))
                }
                if (tenantId.isBlank()) {
                    return@withContext Result.failure(IOException("টেন্যান্ট তথ্য পাওয়া যায়নি"))
                }

                Result.success(
                    PairingLookupResult(
                        code = code,
                        tenantId = tenantId,
                        businessName = businessName,
                        status = status,
                        expiresAtMs = expiresAtMs
                    )
                )
            }
        } catch (e: Throwable) {
            Result.failure(IOException(e.message ?: "নেটওয়ার্ক সমস্যা — ইন্টারনেট চালু আছে কিনা দেখুন"))
        }
    }

    /**
     * Atomically claims the pairing code, creates `simGatewayLinks/{gatewayKey}`, and links
     * `tenants/{tenantId}/simGateway/current` in a single Firestore `:commit` batch.
     */
    suspend fun claimPairingAtomic(
        lookup: PairingLookupResult,
        gatewayKey: String,
        deviceId: String,
        deviceModel: String,
        simNumber: String?,
        operatorName: String?,
        activeSimSlot: Int,
        batteryLevel: Int?,
        signalLevel: Int?,
        dailyDialLimit: Int
    ): Result<Unit> = withContext(Dispatchers.IO) {
        try {
            val dateKey = BdPhoneValidator.todayDateKeyDhaka()
            val writes = JSONArray()

            // 1. Update simPairingCodes/{code} -> claimed
            writes.put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simPairingCodes/${lookup.code}")
                        put("fields", JSONObject().apply {
                            put("status", fsString("claimed"))
                            put("claimedDeviceId", fsString(deviceId))
                            put("claimedDeviceModel", fsString(deviceModel.take(120)))
                        })
                    })
                    put("updateMask", JSONObject().apply {
                        put("fieldPaths", JSONArray(listOf("status", "claimedDeviceId", "claimedDeviceModel")))
                    })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("claimedAt"))
                    })
                }
            )

            // 2. Create simGatewayLinks/{gatewayKey}
            writes.put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                        put("fields", JSONObject().apply {
                            put("gatewayKey", fsString(gatewayKey))
                            put("tenantId", fsString(lookup.tenantId))
                            put("businessName", fsString(lookup.businessName.take(120)))
                            put("deviceId", fsString(deviceId))
                            put("deviceModel", fsString(deviceModel.take(120)))
                            put("simNumber", fsNullableString(simNumber?.take(30)))
                            put("operatorName", fsNullableString(operatorName?.take(80)))
                            put("batteryLevel", fsNullableInt(batteryLevel))
                            put("signalLevel", fsNullableInt(signalLevel))
                            put("activeSimSlot", fsInt(activeSimSlot.coerceIn(1, 2)))
                            put("status", fsString("active"))
                            put("paused", fsBool(false))
                            put("callState", fsString("idle"))
                            put("todayOutgoing", fsInt(0))
                            put("todayIncoming", fsInt(0))
                            put("todayMissed", fsInt(0))
                            put("dailyDialCount", fsInt(0))
                            put("dailyDialLimit", fsInt(dailyDialLimit))
                            put("dailyDialDateKey", fsString(dateKey))
                            put("pairingCode", fsString(lookup.code))
                        })
                    })
                    put("currentDocument", JSONObject().apply { put("exists", false) })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("pairedAt"))
                        put(fsServerTimeTransform("lastSeenAt"))
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )

            // 3. Set tenants/{tenantId}/simGateway/current pointer
            writes.put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/tenants/${lookup.tenantId}/simGateway/current")
                        put("fields", JSONObject().apply {
                            put("tenantId", fsString(lookup.tenantId))
                            put("gatewayKey", fsString(gatewayKey))
                            put("deviceId", fsString(deviceId))
                            put("deviceModel", fsString(deviceModel.take(120)))
                            put("simNumber", fsNullableString(simNumber?.take(30)))
                            put("operatorName", fsNullableString(operatorName?.take(80)))
                            put("status", fsString("active"))
                            put("pairingCode", fsString(lookup.code))
                        })
                    })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("pairedAt"))
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )

            commitWrites(writes)
        } catch (e: Throwable) {
            Result.failure(IOException(e.message ?: "পেয়ারিং সম্পন্ন করা যায়নি"))
        }
    }

    suspend fun fetchGatewayState(gatewayKey: String): Result<GatewayRemoteState> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url(withKey("$restBaseUrl/simGatewayLinks/$gatewayKey"))
                .get()
                .build()

            http.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (resp.code == 404) {
                    return@withContext Result.success(GatewayRemoteState(status = "unpaired", activeCommand = null))
                }
                if (!resp.isSuccessful) {
                    return@withContext Result.failure(IOException("গেটওয়ে সিঙ্ক ব্যর্থ (${resp.code})"))
                }
                val fields = JSONObject(body).optJSONObject("fields") ?: JSONObject()
                val status = readString(fields, "status") ?: "active"
                val cmdObj = fields.optJSONObject("activeCommand")
                    ?.optJSONObject("mapValue")
                    ?.optJSONObject("fields")

                val command = if (cmdObj != null) {
                    val cmdId = readString(cmdObj, "commandId").orEmpty()
                    val phone = readString(cmdObj, "phone").orEmpty()
                    if (cmdId.isNotBlank() && phone.isNotBlank()) {
                        DialCommandPayload(
                            commandId = cmdId,
                            phone = phone,
                            customerName = readString(cmdObj, "customerName"),
                            orderId = readString(cmdObj, "orderId"),
                            note = readString(cmdObj, "note"),
                            requestedByUid = readString(cmdObj, "requestedByUid").orEmpty(),
                            requestedByName = readString(cmdObj, "requestedByName") ?: "স্টাফ",
                            requestedByExtension = readInt(cmdObj, "requestedByExtension", 100),
                            status = readString(cmdObj, "status") ?: "pending",
                            reason = readString(cmdObj, "reason"),
                            durationSeconds = readInt(cmdObj, "durationSeconds", 0),
                            createdAt = readString(cmdObj, "createdAt"),
                            updatedAt = readString(cmdObj, "updatedAt")
                        )
                    } else null
                } else null

                Result.success(GatewayRemoteState(status = status, activeCommand = command))
            }
        } catch (e: Throwable) {
            Result.failure(IOException(e.message ?: "নেটওয়ার্ক ত্রুটি"))
        }
    }

    suspend fun sendHeartbeat(
        gatewayKey: String,
        deviceModel: String,
        simNumber: String?,
        operatorName: String?,
        activeSimSlot: Int,
        batteryLevel: Int?,
        signalLevel: Int?,
        paused: Boolean,
        callState: String,
        todayOutgoing: Int,
        todayIncoming: Int,
        todayMissed: Int,
        dailyDialCount: Int,
        dailyDialLimit: Int,
        dailyDialDateKey: String
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val fields = JSONObject().apply {
            put("deviceModel", fsString(deviceModel.take(120)))
            put("simNumber", fsNullableString(simNumber?.take(30)))
            put("operatorName", fsNullableString(operatorName?.take(80)))
            put("activeSimSlot", fsInt(activeSimSlot.coerceIn(1, 2)))
            put("batteryLevel", fsNullableInt(batteryLevel))
            put("signalLevel", fsNullableInt(signalLevel))
            put("paused", fsBool(paused))
            put("callState", fsString(callState))
            put("todayOutgoing", fsInt(todayOutgoing))
            put("todayIncoming", fsInt(todayIncoming))
            put("todayMissed", fsInt(todayMissed))
            put("dailyDialCount", fsInt(dailyDialCount))
            put("dailyDialLimit", fsInt(dailyDialLimit))
            put("dailyDialDateKey", fsString(dailyDialDateKey))
        }
        val mask = listOf(
            "deviceModel", "simNumber", "operatorName", "activeSimSlot",
            "batteryLevel", "signalLevel", "paused", "callState",
            "todayOutgoing", "todayIncoming", "todayMissed",
            "dailyDialCount", "dailyDialLimit", "dailyDialDateKey"
        )
        val writes = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                        put("fields", fields)
                    })
                    put("updateMask", JSONObject().apply { put("fieldPaths", JSONArray(mask)) })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("lastSeenAt"))
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )
        }
        commitWrites(writes)
    }

    suspend fun updateCommandStatus(
        gatewayKey: String,
        command: DialCommandPayload,
        newStatus: String,
        callState: String,
        reason: String? = null,
        durationSeconds: Int = 0,
        todayOutgoing: Int? = null,
        dailyDialCount: Int? = null
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val nowIso = formatIsoUtc(System.currentTimeMillis())
        val cmdMap = JSONObject().apply {
            put("commandId", fsString(command.commandId))
            put("phone", fsString(command.phone))
            put("customerName", fsNullableString(command.customerName))
            put("orderId", fsNullableString(command.orderId))
            put("note", fsNullableString(command.note))
            put("requestedByUid", fsString(command.requestedByUid))
            put("requestedByName", fsString(command.requestedByName))
            put("requestedByExtension", fsInt(command.requestedByExtension))
            put("status", fsString(newStatus))
            put("reason", fsNullableString(reason))
            put("durationSeconds", fsInt(durationSeconds.coerceAtLeast(0)))
            put("createdAt", fsNullableString(command.createdAt ?: nowIso))
            put("updatedAt", fsString(nowIso))
        }

        val fields = JSONObject().apply {
            put("activeCommand", JSONObject().apply {
                put("mapValue", JSONObject().apply { put("fields", cmdMap) })
            })
            put("callState", fsString(callState))
            if (todayOutgoing != null) put("todayOutgoing", fsInt(todayOutgoing))
            if (dailyDialCount != null) put("dailyDialCount", fsInt(dailyDialCount))
        }
        val mask = mutableListOf("activeCommand", "callState")
        if (todayOutgoing != null) mask.add("todayOutgoing")
        if (dailyDialCount != null) mask.add("dailyDialCount")

        val writes = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                        put("fields", fields)
                    })
                    put("updateMask", JSONObject().apply { put("fieldPaths", JSONArray(mask)) })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("lastSeenAt"))
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )
        }
        commitWrites(writes)
    }

    suspend fun reportIncomingCall(
        gatewayKey: String,
        eventId: String,
        phone: String,
        status: String,
        callState: String,
        durationSeconds: Int = 0,
        todayIncoming: Int? = null
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val nowIso = formatIsoUtc(System.currentTimeMillis())
        val eventFields = JSONObject().apply {
            put("eventId", fsString(eventId))
            put("phone", fsString(phone.take(30)))
            put("status", fsString(status))
            put("startedAt", fsString(nowIso))
            put("durationSeconds", fsInt(durationSeconds.coerceAtLeast(0)))
        }
        val fields = JSONObject().apply {
            put("liveIncomingCall", JSONObject().apply {
                put("mapValue", JSONObject().apply { put("fields", eventFields) })
            })
            put("callState", fsString(callState))
            if (todayIncoming != null) put("todayIncoming", fsInt(todayIncoming))
        }
        val mask = mutableListOf("liveIncomingCall", "callState")
        if (todayIncoming != null) mask.add("todayIncoming")

        val writes = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                        put("fields", fields)
                    })
                    put("updateMask", JSONObject().apply { put("fieldPaths", JSONArray(mask)) })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("lastSeenAt"))
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )
        }
        commitWrites(writes)
    }

    suspend fun reportMissedCallAndTicket(
        tenantId: String,
        gatewayKey: String,
        eventId: String,
        phone: String,
        startedAtMs: Long,
        todayMissed: Int
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val nowIso = formatIsoUtc(System.currentTimeMillis())
        val ticketId = "sim_missed_${System.currentTimeMillis()}_${BdPhoneValidator.generateGatewayKey(6)}"
        val callId = "sim_in_${System.currentTimeMillis()}_${BdPhoneValidator.generateGatewayKey(6)}"
        val writes = JSONArray()

        // 1. Create pending callbackTickets doc (source = 'sim-missed')
        writes.put(
            JSONObject().apply {
                put("update", JSONObject().apply {
                    put("name", "$docRootPath/tenants/$tenantId/callbackTickets/$ticketId")
                    put("fields", JSONObject().apply {
                        put("customerPhone", fsString(phone.take(30)))
                        put("reason", fsString("SIM নাম্বারে মিসড কল"))
                        put("summary", fsString("ব্যবসায়িক SIM গেটওয়েতে মিসড কল এসেছে — দ্রুত কলব্যাক করুন।"))
                        put("status", fsString("pending"))
                        put("source", fsString("sim-missed"))
                        put("gatewayKey", fsString(gatewayKey))
                    })
                })
                put("currentDocument", JSONObject().apply { put("exists", false) })
                put("updateTransforms", JSONArray().apply {
                    put(fsServerTimeTransform("createdAt"))
                })
            }
        )

        // 2. Log missed inbound SIM call in tenants/{tenantId}/calls
        writes.put(
            JSONObject().apply {
                put("update", JSONObject().apply {
                    put("name", "$docRootPath/tenants/$tenantId/calls/$callId")
                    put("fields", JSONObject().apply {
                        put("tenantId", fsString(tenantId))
                        put("source", fsString("sim"))
                        put("channel", fsString("SIM"))
                        put("direction", fsString("inbound"))
                        put("status", fsString("missed"))
                        put("durationSeconds", fsInt(0))
                        put("minutesUsed", fsInt(0))
                        put("customerPhone", fsString(phone.take(40)))
                        put("summary", fsString("SIM-এ মিসড কল (কলব্যাক টিকেট তৈরি হয়েছে)"))
                        put("startedAt", fsTimestamp(startedAtMs))
                        put("gatewayKey", fsString(gatewayKey))
                    })
                })
                put("currentDocument", JSONObject().apply { put("exists", false) })
                put("updateTransforms", JSONArray().apply {
                    put(fsServerTimeTransform("endedAt"))
                })
            }
        )

        // 3. Update simGatewayLinks/{gatewayKey}.lastMissedCall + liveIncomingCall + todayMissed
        val missedMap = JSONObject().apply {
            put("eventId", fsString(eventId))
            put("phone", fsString(phone.take(30)))
            put("occurredAt", fsString(nowIso))
            put("ticketId", fsString(ticketId))
        }
        val liveIncomingEnded = JSONObject().apply {
            put("eventId", fsString(eventId))
            put("phone", fsString(phone.take(30)))
            put("status", fsString("missed"))
            put("startedAt", fsString(formatIsoUtc(startedAtMs)))
            put("endedAt", fsString(nowIso))
            put("durationSeconds", fsInt(0))
        }
        writes.put(
            JSONObject().apply {
                put("update", JSONObject().apply {
                    put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                    put("fields", JSONObject().apply {
                        put("lastMissedCall", JSONObject().apply {
                            put("mapValue", JSONObject().apply { put("fields", missedMap) })
                        })
                        put("liveIncomingCall", JSONObject().apply {
                            put("mapValue", JSONObject().apply { put("fields", liveIncomingEnded) })
                        })
                        put("callState", fsString("idle"))
                        put("todayMissed", fsInt(todayMissed))
                    })
                })
                put("updateMask", JSONObject().apply {
                    put("fieldPaths", JSONArray(listOf("lastMissedCall", "liveIncomingCall", "callState", "todayMissed")))
                })
                put("updateTransforms", JSONArray().apply {
                    put(fsServerTimeTransform("lastSeenAt"))
                    put(fsServerTimeTransform("updatedAt"))
                })
            }
        )

        commitWrites(writes)
    }

    suspend fun logSimCallHistory(
        tenantId: String,
        gatewayKey: String,
        direction: String, // "outbound" | "inbound"
        status: String,    // "completed" | "no-answer" | "busy" | "failed"
        phone: String,
        durationSeconds: Int,
        startedAtMs: Long,
        customerName: String? = null,
        orderId: String? = null,
        staffName: String? = null,
        staffExtension: Int? = null,
        staffUid: String? = null,
        summary: String? = null
    ): Result<Unit> = withContext(Dispatchers.IO) {
        val callId = "sim_${direction.take(3)}_${System.currentTimeMillis()}_${BdPhoneValidator.generateGatewayKey(6)}"
        val fields = JSONObject().apply {
            put("tenantId", fsString(tenantId))
            put("source", fsString("sim"))
            put("channel", fsString("SIM"))
            put("direction", fsString(direction))
            put("status", fsString(status))
            put("durationSeconds", fsInt(durationSeconds.coerceAtLeast(0)))
            put("minutesUsed", fsInt(0))
            put("customerPhone", fsString(phone.take(40)))
            if (!customerName.isNullOrBlank()) put("customerName", fsString(customerName.take(120)))
            if (!orderId.isNullOrBlank()) put("orderId", fsString(orderId.take(100)))
            if (!staffName.isNullOrBlank()) put("staffName", fsString(staffName.take(100)))
            if (staffExtension != null && staffExtension in 100..9999) {
                put("staffExtension", fsInt(staffExtension))
            }
            if (!staffUid.isNullOrBlank()) put("staffUid", fsString(staffUid))
            if (!summary.isNullOrBlank()) put("summary", fsString(summary.take(1000)))
            put("startedAt", fsTimestamp(startedAtMs))
            put("gatewayKey", fsString(gatewayKey))
        }

        val writes = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/tenants/$tenantId/calls/$callId")
                        put("fields", fields)
                    })
                    put("currentDocument", JSONObject().apply { put("exists", false) })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("endedAt"))
                    })
                }
            )
        }
        commitWrites(writes)
    }

    suspend fun unpairGateway(tenantId: String, gatewayKey: String): Result<Unit> = withContext(Dispatchers.IO) {
        val writes = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/simGatewayLinks/$gatewayKey")
                        put("fields", JSONObject().apply {
                            put("status", fsString("unpaired"))
                            put("activeCommand", JSONObject().apply { put("nullValue", JSONObject.NULL) })
                        })
                    })
                    put("updateMask", JSONObject().apply {
                        put("fieldPaths", JSONArray(listOf("status", "activeCommand")))
                    })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )
            put(
                JSONObject().apply {
                    put("update", JSONObject().apply {
                        put("name", "$docRootPath/tenants/$tenantId/simGateway/current")
                        put("fields", JSONObject().apply {
                            put("status", fsString("unpaired"))
                        })
                    })
                    put("updateMask", JSONObject().apply {
                        put("fieldPaths", JSONArray(listOf("status")))
                    })
                    put("updateTransforms", JSONArray().apply {
                        put(fsServerTimeTransform("updatedAt"))
                    })
                }
            )
        }
        commitWrites(writes)
    }

    private fun commitWrites(writes: JSONArray): Result<Unit> {
        return try {
            val payload = JSONObject().apply { put("writes", writes) }
            val req = Request.Builder()
                .url(withKey("$restBaseUrl:commit"))
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()

            http.newCall(req).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val msg = try {
                        JSONObject(body).optJSONObject("error")?.optString("message")
                            ?: "Firestore ত্রুটি (${resp.code})"
                    } catch (_: Throwable) {
                        "Firestore ত্রুটি (${resp.code})"
                    }
                    return Result.failure(IOException(msg))
                }
                Result.success(Unit)
            }
        } catch (e: Throwable) {
            Result.failure(IOException(e.message ?: "নেটওয়ার্ক সংযোগ ব্যর্থ"))
        }
    }

    companion object {
        internal fun fsString(v: String) = JSONObject().apply { put("stringValue", v) }
        internal fun fsNullableString(v: String?): JSONObject =
            if (v.isNullOrBlank()) JSONObject().apply { put("nullValue", JSONObject.NULL) }
            else fsString(v)
        internal fun fsInt(v: Int) = JSONObject().apply { put("integerValue", v.toString()) }
        internal fun fsNullableInt(v: Int?): JSONObject =
            if (v == null || v < 0) JSONObject().apply { put("nullValue", JSONObject.NULL) }
            else fsInt(v)
        internal fun fsBool(v: Boolean) = JSONObject().apply { put("booleanValue", v) }
        internal fun fsTimestamp(epochMs: Long) =
            JSONObject().apply { put("timestampValue", formatIsoUtc(epochMs)) }
        internal fun fsServerTimeTransform(fieldPath: String) = JSONObject().apply {
            put("fieldPath", fieldPath)
            put("setToServerValue", "REQUEST_TIME")
        }

        internal fun formatIsoUtc(epochMs: Long): String {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            fmt.timeZone = TimeZone.getTimeZone("UTC")
            return fmt.format(Date(epochMs))
        }

        internal fun readString(fields: JSONObject, key: String): String? {
            val obj = fields.optJSONObject(key) ?: return null
            if (obj.has("nullValue")) return null
            return obj.optString("stringValue").takeIf { it.isNotEmpty() }
        }

        internal fun readInt(fields: JSONObject, key: String, fallback: Int): Int {
            val obj = fields.optJSONObject(key) ?: return fallback
            return obj.optString("integerValue").toIntOrNull()
                ?: obj.optDouble("doubleValue", fallback.toDouble()).toInt()
        }

        internal fun readTimestampMs(fields: JSONObject, key: String): Long {
            val raw = fields.optJSONObject(key)?.optString("timestampValue") ?: return 0L
            if (raw.isBlank()) return 0L
            val patterns = listOf(
                "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
                "yyyy-MM-dd'T'HH:mm:ss'Z'"
            )
            val normalized = raw.replace(Regex("\\.(\\d{3})\\d+Z$"), ".$1Z")
            for (p in patterns) {
                try {
                    val fmt = SimpleDateFormat(p, Locale.US)
                    fmt.timeZone = TimeZone.getTimeZone("UTC")
                    val d = fmt.parse(normalized)
                    if (d != null) return d.time
                } catch (_: Throwable) {
                    // try next pattern
                }
            }
            return 0L
        }
    }
}
