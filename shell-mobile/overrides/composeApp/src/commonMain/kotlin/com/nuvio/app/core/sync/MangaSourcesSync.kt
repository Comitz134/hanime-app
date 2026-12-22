package com.nuvio.app.core.sync

import co.touchlab.kermit.Logger
import com.nuvio.app.core.network.createApiHttpClient
import com.nuvio.app.features.manga.MANGA_SERVER
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/**
 * Which manga sources are on, and which one is the default, as the account
 * blob carries them in `manga_sources`.
 *
 * The ids are the ones both clients can name: "mangafire", or
 * "kei:<package>:<lang>" for a Keiyoushi extension (the phone's MangaSources
 * builds the same id; the website already uses it). The payload also holds the
 * moment the setup last changed (`at`), so two devices that both changed it keep
 * the later choice instead of trading the same value back and forth.
 *
 * Two rules from [MangaAccountSync]: nothing is exported before the phone's own
 * setup has been read, and the newer setup wins.
 */
@Serializable
internal data class MangaSourceSetup(
    val default: String = "mangafire",
    val enabled: List<String> = emptyList(),
    val at: Long = 0L,
)

private val sourcesSyncJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

/** Trimmed, de-duplicated, sorted ids: the same setup always compares equal. */
internal fun MangaSourceSetup.normalized(): MangaSourceSetup = copy(
    default = default.trim().ifEmpty { "mangafire" },
    enabled = enabled.map { it.trim() }.filter { it.isNotEmpty() }.distinct().sorted(),
)

/** Decode a setup payload; null when it is not one. */
internal fun parseSourceSetup(text: String): MangaSourceSetup? = runCatching {
    sourcesSyncJson.decodeFromString<MangaSourceSetup>(text).normalized()
}.getOrNull()

/** True when the account's setup is newer than the one this phone holds. */
internal fun sourcesRemoteWins(remoteJson: String, localJson: String): Boolean {
    val remote = parseSourceSetup(remoteJson) ?: return false
    val local = parseSourceSetup(localJson) ?: return remote.at > 0L
    return remote.at > local.at
}

internal object MangaSourcesSync {

    private val log = Logger.withTag("MangaSourcesSync")
    private val http = createApiHttpClient()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Volatile
    private var loaded: Boolean = false

    @Volatile
    private var setup: String = ""

    private var job: Job? = null

    private val _version = MutableStateFlow(0)

    /** Moves when the setup this phone would export has changed. */
    val version: StateFlow<Int> = _version.asStateFlow()

    /** False until the phone's own setup has been read at least once. */
    val isLoaded: Boolean
        get() = loaded

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch { refresh() }
    }

    /** Read the phone's setup and say if it changed. */
    suspend fun refresh() {
        val next = runCatching {
            val text = http.get("$MANGA_SERVER/manga/sources/setup.json").bodyAsText()
            val parsed = sourcesSyncJson.decodeFromString<MangaSourceSetup>(text).normalized()
            sourcesSyncJson.encodeToString(MangaSourceSetup.serializer(), parsed)
        }.getOrNull() ?: return
        if (!loaded || next != setup) {
            setup = next
            loaded = true
            _version.value += 1
        } else {
            loaded = true
        }
    }

    suspend fun ensureLoaded() {
        if (!loaded) refresh()
    }

    /** The setup for the account blob; null until it has been read once. */
    fun setupPayload(): String? = if (loaded) setup else null

    /** A switch or the default was written through the loopback. */
    fun onChanged() {
        scope.launch { refresh() }
    }

    /**
     * Apply what the account holds, when it is newer than this phone's setup.
     * The phone's own route does the work, because the setup lives there.
     */
    suspend fun applyRemote(remoteJson: String) {
        if (remoteJson.isBlank()) return
        try {
            if (!loaded) refresh()
            if (!sourcesRemoteWins(remoteJson, setup)) return
            val remote = parseSourceSetup(remoteJson) ?: return
            val enabledJson = sourcesSyncJson.encodeToString(
                ListSerializer(String.serializer()),
                remote.enabled,
            )
            http.get("$MANGA_SERVER/manga/sources/setup.json") {
                parameter("enabled", enabledJson)
                parameter("default", remote.default)
                parameter("at", remote.at)
            }.bodyAsText()
            log.i { "applied the account's manga source setup" }
            refresh()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            log.w(error) { "could not apply the account's manga source setup" }
        }
    }
}
