package com.nuvio.app.features.manga

/**
 * Where a linked account's chapter count moves the reading position to, or
 * null when it moves nothing.
 *
 * The account's number is a position ("I am at chapter N"), and the catalogue
 * can disagree with it: a numbering gap, a special, a chapter added elsewhere.
 * The nearest chapter at or below the account's number is then the one the
 * reader is already in. Writing that is no move at all — and it would reset the
 * saved page to 0. So only a chapter ahead of the shelf's own is returned, and
 * a saved position the chapters cannot place is left alone rather than guessed
 * at.
 */
internal fun progressSyncTarget(
    remote: Int,
    local: MangaPosition?,
    chapters: List<MangaChapter>,
): MangaChapter? {
    if (chapters.isEmpty()) return null
    // The chapter number the shelf knows: the position's own number, or the
    // row it names.
    val localNumber = local?.let { position ->
        position.number.trim().toFloatOrNull()
            ?: chapters.firstOrNull { it.id == position.chapter }?.number?.trim()?.toFloatOrNull()
    }
    if (local != null && localNumber == null) return null
    val read = localNumber ?: 0f
    if (remote <= read) return null

    val wanted = chapters
        .mapNotNull { chapter ->
            val number = chapter.number.trim().toFloatOrNull()
            if (number == null) null else chapter to number
        }
        .filter { (_, number) -> number <= remote }
        .maxByOrNull { (_, number) -> number }
        ?.first
        ?: return null

    if (local != null && (wanted.id == local.chapter || wanted.number.trim() == local.number.trim())) {
        return null
    }
    return wanted
}
