package com.nuvio.app.features.manga

import com.nuvio.app.core.network.createApiHttpClient
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * New-chapter alerts for the phone's manga shelf: the on/off switch in
 * Settings. The check itself, its six-hour guard and the notification live in
 * the shell (`ShelfAlerts.java`); the screen only reads and sets the switch.
 */
internal object MangaAlerts {

    private val http = createApiHttpClient()
    private val json = Json { ignoreUnknownKeys = true }

    private fun onOf(text: String, fallback: Boolean): Boolean =
        runCatching {
            ((json.parseToJsonElement(text) as? JsonObject)?.get("on")?.jsonPrimitive?.booleanOrNull)
        }.getOrNull() ?: fallback

    /** Whether alerts are on; on when the shell cannot be asked (the default). */
    suspend fun on(): Boolean = try {
        onOf(http.get("$MANGA_SERVER/manga/alerts.json").bodyAsText(), true)
    } catch (e: Exception) {
        true
    }

    /** Set the switch; returns the value in force afterwards. */
    suspend fun setOn(on: Boolean): Boolean = try {
        val text = http.get("$MANGA_SERVER/manga/alerts.json") {
            parameter("on", if (on) 1 else 0)
        }.bodyAsText()
        onOf(text, on)
    } catch (e: Exception) {
        on
    }
}
