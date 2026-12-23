package com.medipal.emergency

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.UUID

/**
 * MEDIPAL · Smart Emergency SOS · native client for the emergency endpoint.
 *
 * Mirrors `src/services/emergency/api.ts` and the server contract in
 * `server/emergency.mjs` (POST /api/emergency/incidents).
 *
 * Two honesty rules shape this client:
 *  1. It never fabricates a result. A call that cannot reach the server returns
 *     [IncidentOutcome.Failed]; it never reports a made-up incident.
 *  2. It never reports a queued alert as sent. Only an HTTP 2xx from the server
 *     is [IncidentOutcome.Sent].
 *
 * Uses only `HttpURLConnection` and the platform `org.json` — no extra deps.
 */

// Controlled vocabulary copied from server/emergency.mjs (EMERGENCY_TRIGGERS).
const val TRIGGER_MANUAL = "manual_button"
const val TRIGGER_SHAKE = "shake_suspected"
const val TRIGGER_ACCIDENT = "accident_suspected"
const val TRIGGER_DEMO = "demo"

// EMERGENCY_PLATFORMS.
const val PLATFORM_ANDROID = "android"

data class EmergencyLocation(
    val latitude: Double,
    val longitude: Double,
    val accuracyMeters: Int? = null,
    /** One of: browser_geolocation, device_gps, last_known, manual. */
    val source: String = "device_gps",
    val label: String? = null,
)

/** Body of POST /api/emergency/incidents, matching the server's validator. */
data class IncidentRequest(
    val ownerRef: String,
    val trigger: String,
    val platform: String = PLATFORM_ANDROID,
    val idempotencyKey: String? = null,
    /** 0..1 risk estimate; never an accuracy figure. */
    val riskScore: Double? = null,
    val notes: String? = null,
    val shareMedical: Boolean = true,
    val location: EmergencyLocation? = null,
)

sealed class IncidentOutcome {
    /** The server accepted and created (or de-duplicated) the incident. */
    data class Sent(
        val httpStatus: Int,
        val publicRef: String?,
        val duplicate: Boolean,
    ) : IncidentOutcome()

    /** The emergency was NOT recorded. Never render this as success. */
    data class Failed(val message: String, val httpStatus: Int = 0) : IncidentOutcome()
}

object EmergencyApi {
    private const val CONNECT_TIMEOUT_MS = 12_000
    private const val READ_TIMEOUT_MS = 12_000
    private const val INCIDENTS_PATH = "/api/emergency/incidents"

    /** Serialises a request to the exact JSON the server expects. */
    fun encode(request: IncidentRequest): String {
        val root = JSONObject()
        root.put("ownerRef", request.ownerRef)
        root.put("trigger", request.trigger)
        root.put("platform", request.platform)
        root.put("shareMedical", request.shareMedical)
        request.idempotencyKey?.let { root.put("idempotencyKey", it) }
        request.riskScore?.let { root.put("riskScore", it) }
        request.notes?.let { root.put("notes", it) }
        request.location?.let { loc ->
            val obj = JSONObject()
            obj.put("latitude", loc.latitude)
            obj.put("longitude", loc.longitude)
            loc.accuracyMeters?.let { obj.put("accuracyMeters", it) }
            obj.put("source", loc.source)
            loc.label?.let { obj.put("label", it) }
            root.put("location", obj)
        }
        return root.toString()
    }

    /** POSTs a pre-encoded payload. Blocking; call from a background thread. */
    fun post(baseUrl: String, payloadJson: String): IncidentOutcome {
        val url = URL(baseUrl.trimEnd('/') + INCIDENTS_PATH)
        var connection: HttpURLConnection? = null
        return try {
            connection = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = READ_TIMEOUT_MS
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
            }
            connection.outputStream.use { it.write(payloadJson.toByteArray(StandardCharsets.UTF_8)) }

            val status = connection.responseCode
            val body = (if (status in 200..299) connection.inputStream else connection.errorStream)
                ?.bufferedReader()
                ?.use(BufferedReader::readText)
                .orEmpty()

            if (status in 200..299) {
                val json = runCatching { JSONObject(body) }.getOrNull()
                val incident = json?.optJSONObject("incident")
                IncidentOutcome.Sent(
                    httpStatus = status,
                    publicRef = incident?.optString("publicRef")?.takeIf { it.isNotBlank() && it != "null" },
                    duplicate = json?.optBoolean("duplicate", false) ?: false,
                )
            } else {
                val message = runCatching { JSONObject(body).optString("error") }.getOrNull()
                    ?.takeIf { it.isNotBlank() }
                    ?: "The emergency service replied with status $status."
                IncidentOutcome.Failed(message, status)
            }
        } catch (error: Exception) {
            IncidentOutcome.Failed(
                "MEDIPAL could not reach the emergency service: " +
                    (error.message ?: error.javaClass.simpleName),
                0,
            )
        } finally {
            connection?.disconnect()
        }
    }

    fun createIncident(baseUrl: String, request: IncidentRequest): IncidentOutcome =
        post(baseUrl, encode(request))
}

/**
 * A stable, client-generated owner reference (spec §3A: works without a login).
 * Persisted so every SOS from this device is scoped to the same account.
 */
object OwnerIdentity {
    private const val PREFS = "medipal_emergency_identity"
    private const val KEY_OWNER = "owner_ref"

    fun get(context: Context): String {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        prefs.getString(KEY_OWNER, null)?.let { return it }
        // 8..80 chars; prefix keeps it recognisable as an Android client.
        val ref = "android-" + UUID.randomUUID().toString()
        prefs.edit().putString(KEY_OWNER, ref).apply()
        return ref
    }
}

/**
 * Durable queue for emergencies that could not be sent. The web client keeps a
 * similar pending queue; here we persist the encoded body so a later retry (or a
 * future build) can re-send it. A queued emergency is always reported as NOT
 * sent until the server actually accepts it.
 */
object PendingIncidentStore {
    private const val PREFS = "medipal_emergency_queue"
    private const val KEY_QUEUE = "pending_incidents"

    fun enqueue(context: Context, payloadJson: String) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val array = runCatching { JSONArray(prefs.getString(KEY_QUEUE, "[]")) }.getOrDefault(JSONArray())
        array.put(payloadJson)
        prefs.edit().putString(KEY_QUEUE, array.toString()).apply()
    }

    fun count(context: Context): Int {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return runCatching { JSONArray(prefs.getString(KEY_QUEUE, "[]")).length() }.getOrDefault(0)
    }
}
