package com.nuvio.app.features.manga

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.nuvio.app.features.addons.httpRequestRaw
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * The manga tab's data, spoken to this project's own server.
 *
 * Nothing here reaches mangafire.to. Their API signs every call and their
 * image CDN refuses a request without their referer, so the server this window
 * boots (`server/src/manga.mjs`) fetches, signs and shapes; this is the thin
 * client on the other side of loopback. The routes mirror the phone's
 * `/manga/…` contract, under `/api/manga/…`.
 */

/** Where the server this window starts answers — the same port the window boots. */
internal const val MANGA_SERVER = "http://127.0.0.1:8787"

private val mangaJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = true
}

@Serializable
internal data class MangaCard(
    val id: String = "",
    val title: String = "",
    val poster: String = "",
    val type: String = "",
    val year: String = "",
    val status: String = "",
    val description: String = "",
    val rating: String = "",
    val malId: String = "",
    val latestChapter: String = "",
    val genres: List<String> = emptyList(),
)

@Serializable
internal data class MangaChapter(
    val id: String = "",
    val number: String = "",
    val name: String = "",
    val at: String = "",
    val created: Long = 0L,
)

@Serializable
internal data class MangaBrowse(
    val items: List<MangaCard> = emptyList(),
    val page: Int = 1,
    val hasNext: Boolean = false,
)

@Serializable
internal data class MangaPage(val u: String = "")

@Serializable
internal data class MangaPosition(
    val id: String = "",
    val title: String = "",
    val poster: String = "",
    val chapter: String = "",
    val number: String = "0",
    val page: Int = 0,
    val pages: Int = 0,
    val at: Long = 0L,
)

@Serializable
internal data class MangaLibraryItem(
    val id: String = "",
    val title: String = "",
    val poster: String = "",
    val chapter: String = "",
    val number: String = "",
    val page: Int = 0,
    val pages: Int = 0,
    val at: Long = 0L,
    val chapters: Int = 0,
    val read: Long = 0L,
) {
    val position: MangaPosition?
        get() = if (chapter.isBlank()) null else MangaPosition(
            id = id,
            title = title,
            poster = poster,
            chapter = chapter,
            number = number.ifBlank { "0" },
            page = page,
            pages = pages,
        )
}

@Serializable
private data class CardsResponse(val items: List<MangaCard> = emptyList())

@Serializable
private data class TitleResponse(val title: MangaCard = MangaCard())

@Serializable
private data class ChaptersResponse(val chapters: List<MangaChapter> = emptyList())

@Serializable
private data class PagesResponse(val pages: List<MangaPage> = emptyList())

@Serializable
private data class PositionsResponse(val items: List<MangaPosition> = emptyList())

@Serializable
private data class LibraryResponse(val items: List<MangaLibraryItem> = emptyList())

@Serializable
private data class ReadResponse(val chapters: List<String> = emptyList())

// --------------------------------------------------------------- helpers

/** The number a chapter row is called by, as a number; null when it is a label. */
internal fun chapterNumberValue(number: String): Double? {
    val text = number.trim()
        .removePrefix("#")
        .removePrefix("Ch.")
        .removePrefix("ch.")
        .removePrefix("Chapter ")
        .removePrefix("chapter ")
        .trim()
    if (text.isEmpty()) return null
    return text.replace(',', '.').toDoubleOrNull()?.takeIf { it.isFinite() }
}

/**
 * How long a series is, counted by chapter number rather than by rows: the
 * highest whole chapter number, so `167.1` does not lengthen a 167-chapter
 * series. Falls back to the row count when no row carries a number.
 */
internal fun mangaChapterTotal(chapters: List<MangaChapter>): Int {
    if (chapters.isEmpty()) return 0
    var highest = 0.0
    var numbered = false
    for (chapter in chapters) {
        val value = chapterNumberValue(chapter.number) ?: continue
        numbered = true
        if (value > highest) highest = value
    }
    if (!numbered) return chapters.size
    return highest.toInt().coerceAtLeast(1)
}

/** One row per chapter number, in the order the catalogue sent them. */
internal fun uniqueChapters(chapters: List<MangaChapter>): List<MangaChapter> {
    if (chapters.size < 2) return chapters
    val kept = ArrayList<MangaChapter>(chapters.size)
    val slots = HashMap<String, Int>()
    for (chapter in chapters) {
        val number = chapter.number.trim()
        if (number.isEmpty()) {
            kept += chapter
            continue
        }
        val slot = slots[number]
        if (slot == null) {
            slots[number] = kept.size
            kept += chapter
        } else if (kept[slot].name.isBlank() && chapter.name.isNotBlank()) {
            kept[slot] = kept[slot].copy(name = chapter.name)
        }
    }
    return if (kept.size == chapters.size) chapters else kept
}

/** The chapter numbers this title's record holds, as whole chapters. */
internal fun readChapterWholeCount(readNumbers: Set<String>): Int {
    if (readNumbers.isEmpty()) return 0
    val keys = HashSet<String>(readNumbers.size)
    for (number in readNumbers) {
        val value = chapterNumberValue(number)
        keys += if (value == null) "label:${number.trim()}" else "chapter:${value.toInt()}"
    }
    return keys.size
}

private fun enc(value: String): String = buildString {
    for (byte in value.encodeToByteArray()) {
        val code = byte.toInt() and 0xFF
        val ch = code.toChar()
        if (ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' || ch == '-' || ch == '_' || ch == '.' || ch == '~') {
            append(ch)
        } else {
            append('%')
            append("0123456789ABCDEF"[code shr 4 and 0xF])
            append("0123456789ABCDEF"[code and 0xF])
        }
    }
}

internal object MangaApi {

    /** Bumped whenever the shelf or a reading position changes. */
    internal var libraryRevision by mutableStateOf(0)
        private set

    /** Bumped whenever a chapter is written down as read. */
    internal var readRevision by mutableStateOf(0)
        private set

    private suspend fun body(path: String): String {
        val response = httpRequestRaw(
            method = "GET",
            url = "$MANGA_SERVER$path",
            headers = emptyMap(),
            body = "",
            maxResponseBodyBytes = 4 * 1024 * 1024,
        )
        if (response.status !in 200..299) {
            val message = runCatching {
                (mangaJson.parseToJsonElement(response.body) as? JsonObject)
                    ?.get("message")
                    ?.let { (it as? JsonPrimitive)?.contentOrNull }
            }.getOrNull()
            throw IllegalStateException(
                message?.takeIf { it.isNotBlank() } ?: "The manga server answered ${response.status}.",
            )
        }
        return response.body
    }

    /** Trending titles, one page of them. */
    suspend fun trending(limit: Int = 30): List<MangaCard> {
        val json = body("/api/manga/trending?limit=$limit")
        return mangaJson.decodeFromString<CardsResponse>(json).items
    }

    /** Search (keyword ranks by relevance) or browse (latest chapter update). */
    suspend fun search(query: String = "", page: Int = 1, limit: Int = 24): MangaBrowse {
        val qs = buildString {
            append("?page=").append(page)
            append("&limit=").append(limit)
            if (query.isNotBlank()) append("&q=").append(enc(query.trim()))
        }
        return mangaJson.decodeFromString<MangaBrowse>(body("/api/manga/search$qs"))
    }

    suspend fun title(id: String): MangaCard {
        val json = body("/api/manga/title?hid=${enc(id)}")
        return mangaJson.decodeFromString<TitleResponse>(json).title
    }

    /** The chapter list, deduped, newest first; also remembers the title's length. */
    suspend fun chapters(id: String): List<MangaChapter> {
        val json = body("/api/manga/chapters?hid=${enc(id)}")
        val list = uniqueChapters(mangaJson.decodeFromString<ChaptersResponse>(json).chapters)
        runCatching { recordChapterCount(id, mangaChapterTotal(list)) }
        return list
    }

    /** Remember how long a title is on its shelf row; best effort. */
    suspend fun recordChapterCount(id: String, chapters: Int) {
        if (id.isBlank() || chapters <= 0) return
        runCatching { body("/api/manga/size?hid=${enc(id)}&chapters=$chapters") }
    }

    /** The chapter numbers this title's record holds. */
    suspend fun readChapters(id: String): Set<String> {
        if (id.isBlank()) return emptySet()
        val json = body("/api/manga/read?hid=${enc(id)}")
        return mangaJson.decodeFromString<ReadResponse>(json).chapters
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .toSet()
    }

    /** Write down that one chapter has been read. Best effort. */
    suspend fun markRead(id: String, number: String) {
        if (id.isBlank() || number.trim().isEmpty()) return
        runCatching { body("/api/manga/read?hid=${enc(id)}&chapter=${enc(number.trim())}") }
        readRevision++
    }

    /** One chapter's pages, already pointing at this server's image proxy. */
    suspend fun pages(chapterId: String): List<MangaPage> {
        if (chapterId.isBlank()) return emptyList()
        val json = body("/api/manga/pages?chapter=${enc(chapterId)}")
        return mangaJson.decodeFromString<PagesResponse>(json).pages.filter { it.u.isNotBlank() }
    }

    /** The reader's shelf, newest added first. */
    suspend fun library(): List<MangaLibraryItem> {
        val json = body("/api/manga/library")
        return mangaJson.decodeFromString<LibraryResponse>(json).items
    }

    suspend fun addToLibrary(card: MangaCard, chapters: Int = 0) {
        if (card.id.isBlank()) return
        val count = if (chapters > 0) "&chapters=$chapters" else ""
        body("/api/manga/library?hid=${enc(card.id)}&title=${enc(card.title)}&poster=${enc(card.poster)}$count")
        libraryRevision++
    }

    suspend fun removeFromLibrary(id: String) {
        if (id.isBlank()) return
        body("/api/manga/library?hid=${enc(id)}&remove=1")
        libraryRevision++
    }

    /** Every title with a reading position, most recently read first. */
    suspend fun positions(): List<MangaPosition> {
        val json = body("/api/manga/pos")
        return mangaJson.decodeFromString<PositionsResponse>(json).items
    }

    /** Record the reader's place: the chapter and the page inside it. */
    suspend fun savePosition(position: MangaPosition) {
        if (position.id.isBlank() || position.chapter.isBlank()) return
        body(
            "/api/manga/pos?hid=${enc(position.id)}" +
                "&chapter=${enc(position.chapter)}" +
                "&number=${enc(position.number)}" +
                "&page=${position.page}" +
                "&pages=${position.pages}" +
                "&title=${enc(position.title)}" +
                "&poster=${enc(position.poster)}",
        )
        libraryRevision++
    }
}
