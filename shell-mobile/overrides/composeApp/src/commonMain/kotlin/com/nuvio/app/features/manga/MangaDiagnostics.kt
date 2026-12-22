package com.nuvio.app.features.manga

import com.nuvio.app.core.network.createApiHttpClient
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The text behind Settings -> Manga sources -> Copy diagnostics.
 *
 * One loopback call: the phone's server writes the block itself — the MangaFire
 * signer's build, the endpoint config in force, the provider that last played
 * and what the relay's own play check answered — because every part of that
 * lives on the Java side.
 */
@Serializable
private data class MangaDiagnosticsAnswer(
    val text: String = "",
)

internal object MangaDiagnostics {

    private val http = createApiHttpClient()
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }

    suspend fun text(): String {
        val body = http.get("$MANGA_SERVER/manga/diagnostics.json").bodyAsText()
        return json.decodeFromString<MangaDiagnosticsAnswer>(body).text
            .ifBlank { "SEKAI diagnostics\n$body" }
    }
}
