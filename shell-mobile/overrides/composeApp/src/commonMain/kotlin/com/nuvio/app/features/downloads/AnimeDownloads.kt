package com.nuvio.app.features.downloads

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.nuvio.app.core.network.createApiHttpClient
import com.nuvio.app.features.manga.MANGA_SERVER
import io.ktor.client.request.get
import io.ktor.client.request.parameter
import io.ktor.client.statement.bodyAsText
import io.ktor.http.encodeURLParameter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Anime episodes kept on the phone, for watching without a connection.
 *
 * The fetching lives in the app's own server (`AnimeOffline`): an anime stream
 * is an HLS chain behind the relay, so the server walks the playlist and fuses
 * the segments into one file itself. This is the thin client: the list the
 * Downloads screen draws, the picker that starts a download, and the same
 * poll-until-done loop the manga store uses.
 *
 * A saved episode needs no list entry of its own in the player: the addon
 * offers it as an "Offline" stream before any network source, so Play on the
 * episode plays the file on the phone even in airplane mode.
 */

/** One episode, saved or on its way. */
@Serializable
internal data class AnimeSavedEpisode(
    val id: String = "",
    val anime: String = "",
    val ep: Int = 0,
    val title: String = "",
    val episode: String = "",
    val provider: String = "",
    /** `downloaded`, `queued`, `downloading` or `failed`. */
    val state: String = "downloaded",
    val done: Int = 0,
    val total: Int = 0,
    val bytes: Long = 0L,
    /** Why a failed episode failed, when the server said. */
    val message: String = "",
    val saved: Long = 0L,
)

/** The whole store, as the Downloads screen draws it. */
@Serializable
internal data class AnimeSavedIndex(
    val items: List<AnimeSavedEpisode> = emptyList(),
    val active: Int = 0,
    val bytes: Long = 0L,
) {
    /** How far one episode has got, 0f when it has not started. */
    fun progressOf(item: AnimeSavedEpisode): Float {
        if (item.state == AnimeDownloads.DOWNLOADED) return 1f
        if (item.total <= 0) return 0f
        return (item.done.toFloat() / item.total).coerceIn(0f, 1f)
    }
}

/** One anime card from the addon's own catalogue, for the download picker. */
@Serializable
internal data class AnimePickCard(
    val id: String = "",
    val name: String = "",
    val poster: String = "",
)

/** One episode row of an anime's page. */
@Serializable
internal data class AnimePickVideo(
    val id: String = "",
    val title: String = "",
    val episode: Int = 0,
    val season: Int = 1,
)

@Serializable
private data class AnimePickMeta(
    val name: String = "",
    val poster: String = "",
    val videos: List<AnimePickVideo> = emptyList(),
)

@Serializable
private data class AnimeCatalogAnswer(
    val metas: List<AnimePickCard> = emptyList(),
)

@Serializable
private data class AnimeMetaAnswer(
    val meta: AnimePickMeta? = null,
)

internal object AnimeDownloads {

    var index by mutableStateOf(AnimeSavedIndex())
        private set

    var error by mutableStateOf<String?>(null)
        private set

    private const val POLL_MS = 1_500L
    /** How long the picker waits after the last key before it searches. */
    private const val SEARCH_SETTLE_MS = 350L

    private val http = createApiHttpClient()
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var poll: Job? = null

    suspend fun refresh() {
        try {
            index = json.decodeFromString<AnimeSavedIndex>(
                http.get("$MANGA_SERVER/anime/offline.json").bodyAsText(),
            )
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The download list did not come back."
        }
    }

    /** Ask the phone's server to keep one episode. Answers at once; [watch] follows it. */
    suspend fun download(anime: String, ep: Int, title: String, episode: String) {
        if (anime.isBlank() || ep <= 0) return
        try {
            http.get("$MANGA_SERVER/anime/offline/download.json") {
                parameter("id", anime)
                parameter("ep", ep)
                parameter("title", title)
                parameter("episode", episode)
            }.bodyAsText()
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The episode could not be queued."
        }
        refresh()
        watch()
    }

    suspend fun remove(id: String) {
        if (id.isBlank()) return
        try {
            http.get("$MANGA_SERVER/anime/offline/remove.json") {
                parameter("id", id)
            }.bodyAsText()
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The episode could not be removed."
        }
        refresh()
    }

    /** Follow the queue until nothing is on its way. Safe to call repeatedly. */
    fun watch() {
        if (poll?.isActive == true) return
        poll = scope.launch {
            while (isActive) {
                try {
                    index = json.decodeFromString<AnimeSavedIndex>(
                        http.get("$MANGA_SERVER/anime/offline.json").bodyAsText(),
                    )
                    error = null
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // The next tick asks again; a failed poll is not a failed
                    // download, and the server keeps working either way.
                }
                if (index.active <= 0) break
                delay(POLL_MS)
            }
        }
    }

    /**
     * Anime titles for the picker: the trending shelf when the box is empty,
     * the catalogue's own search when it is not. Both come from the same addon
     * routes the Home screen reads.
     */
    suspend fun search(query: String): List<AnimePickCard> {
        val url = if (query.isBlank()) {
            "$MANGA_SERVER/addon/catalog/series/anime-trending.json"
        } else {
            "$MANGA_SERVER/addon/catalog/series/anime-trending/search=" +
                query.trim().encodeURLParameter() + ".json"
        }
        return json.decodeFromString<AnimeCatalogAnswer>(http.get(url).bodyAsText()).metas
            .filter { it.id.isNotBlank() && it.name.isNotBlank() }
    }

    /** One anime's episodes, when the picker opens the title. */
    suspend fun episodes(metaId: String): Pair<String, List<AnimePickVideo>>? {
        if (metaId.isBlank()) return null
        val answer = runCatching {
            json.decodeFromString<AnimeMetaAnswer>(
                http.get("$MANGA_SERVER/addon/meta/series/$metaId.json").bodyAsText(),
            ).meta
        }.getOrNull() ?: return null
        val episodes = answer.videos
            .filter { it.episode > 0 }
            .sortedBy { it.episode }
        return answer.name to episodes
    }

    /** The anime key the server knows an episode by: the id without its `ha:an:` prefix. */
    fun animeKey(metaId: String): String = metaId.removePrefix("ha:an:")

    fun settleDelayMs(): Long = SEARCH_SETTLE_MS

    fun stateOf(id: String): AnimeSavedEpisode? = index.items.firstOrNull { it.id == id }

    const val DOWNLOADED = "downloaded"
    const val QUEUED = "queued"
    const val DOWNLOADING = "downloading"
    const val FAILED = "failed"
}
