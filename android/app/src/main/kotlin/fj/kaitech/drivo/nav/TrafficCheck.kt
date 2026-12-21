package fj.kaitech.drivo.nav

import fj.kaitech.drivo.BuildConfig
import fj.kaitech.drivo.DrivoApp
import io.github.jan.supabase.auth.auth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Duration

/**
 * Asks Drivo's route endpoint, with traffic from the company's own vehicles,
 * whether there is a faster way to the stop than the route being followed.
 * The same endpoint gives Ferrostar its routes; the extra "drivo" field asks
 * for the route's edges and the comparison. See web/src/app/api/navigation/route.
 */
object TrafficCheck {
    /** The route as [edge, fromM, toM] triples, to send back for comparison. */
    data class Result(val parts: JsonArray?, val savesS: Int?, val delayS: Int)

    private val http = OkHttpClient.Builder().callTimeout(Duration.ofSeconds(20)).build()
    private val json = "application/json".toMediaType()

    suspend fun check(app: DrivoApp, fromLon: Double, fromLat: Double, toLon: Double, toLat: Double, compare: JsonArray?): Result? = withContext(Dispatchers.IO) {
        runCatching {
            val token = app.supabase.auth.currentSessionOrNull()?.accessToken ?: return@runCatching null
            val body = buildJsonObject {
                put("locations", buildJsonArray {
                    add(buildJsonObject { put("lat", fromLat); put("lon", fromLon) })
                    add(buildJsonObject { put("lat", toLat); put("lon", toLon) })
                })
                put("drivo", buildJsonObject { if (compare != null) put("compare", compare) })
            }
            val request = Request.Builder()
                .url("${BuildConfig.DRIVO_WEB_URL}/api/navigation/route")
                .header("Authorization", "Bearer $token")
                .post(body.toString().toRequestBody(json))
                .build()
            http.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@use null
                val root = Json.parseToJsonElement(response.body?.string() ?: return@use null).jsonObject
                val drivo = root["drivo"] as? JsonObject ?: return@use null
                val faster = drivo["faster"] as? JsonObject
                Result(
                    parts = drivo["parts"] as? JsonArray,
                    savesS = (faster?.get("savesS") as? JsonPrimitive)?.doubleOrNull?.toInt(),
                    delayS = (drivo["delayS"] as? JsonPrimitive)?.intOrNull ?: 0,
                )
            }
        }.getOrNull()
    }

    /** True when the answer has at least one edge, so it can be compared later. */
    fun hasParts(r: Result?) = r?.parts?.let { it.isNotEmpty() && it.first().jsonArray.isNotEmpty() } == true
}
