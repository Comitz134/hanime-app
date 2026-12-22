package com.nuvio.app.features.manga

/**
 * The same title on another enabled source, offered when the catalogue's own
 * pages cannot load. Mirrors `findMangaOnSources` in
 * site/public/js/manga-sources.js: a normalized title match, the best first.
 *
 * A script or extension source namespaces its ids with its own id and a colon
 * (`mangadex:<uuid>`); the catalogue's own ids are left alone, so "another
 * source" is exactly a candidate whose id carries that prefix.
 */
internal data class MangaOtherSource(
    val id: String,
    val title: String,
    val poster: String,
    val source: String,
)

/** Lower-case words: anything that is not a letter or a digit becomes one space. */
internal fun normMangaTitle(value: String): String {
    val out = StringBuilder()
    var gap = false
    for (ch in value.lowercase()) {
        if (ch.isLetterOrDigit()) {
            if (gap && out.isNotEmpty()) out.append(' ')
            out.append(ch)
            gap = false
        } else {
            gap = true
        }
    }
    return out.toString()
}

/** How well a search result's title matches the title being read: 0 = not a match. */
internal fun mangaTitleScore(query: String, title: String): Double {
    if (query.isEmpty() || title.isEmpty()) return 0.0
    if (query == title) return 3.0
    if (title.startsWith(query) || query.startsWith(title)) {
        return if (minOf(query.length, title.length) >= 4) 2.0 else 0.0
    }
    if (query.length >= 4 && (title.contains(query) || query.contains(title))) return 1.5
    val words = query.split(' ').filter { it.length > 2 }
    if (words.size >= 2) {
        val have = title.split(' ').toSet()
        val hits = words.count { it in have }
        if (hits.toDouble() / words.size >= 0.75) return 1.0
    }
    return 0.0
}

/**
 * The best matches on other enabled sources for [title], up to [limit], the
 * open title's catalogue results left out.
 */
internal fun otherSourceMatches(
    title: String,
    currentId: String,
    candidates: List<MangaCard>,
    limit: Int = 4,
): List<MangaOtherSource> {
    val needle = normMangaTitle(title)
    return candidates
        .asSequence()
        .filter { it.id.isNotEmpty() && it.id != currentId && it.id.contains(':') }
        .map { card -> card to mangaTitleScore(needle, normMangaTitle(card.title)) }
        .filter { (_, score) -> score > 0.0 }
        .sortedByDescending { (_, score) -> score }
        .take(limit)
        .map { (card, _) ->
            MangaOtherSource(
                id = card.id,
                title = card.title,
                poster = card.poster,
                source = card.source.ifBlank { "Other source" },
            )
        }
        .toList()
}
