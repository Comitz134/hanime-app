package com.nuvio.app.features.manga

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Offering the same title on the reader's other sources when a catalogue
 * chapter will not load. Mirrors the website's findMangaOnSources.
 */
class MangaOtherSourcesTest {

    private fun card(id: String, title: String, source: String = "") =
        MangaCard(id = id, title = title, source = source)

    @Test
    fun `a title is normalized to lower-case words`() {
        assertEquals("one piece", normMangaTitle("  One   Piece!! "))
        assertEquals("re zero", normMangaTitle("Re:Zero"))
        assertEquals("", normMangaTitle(" - "))
    }

    @Test
    fun `only another source's close titles are offered`() {
        val matches = otherSourceMatches(
            title = "One Piece",
            currentId = "h123",
            candidates = listOf(
                card("h123", "One Piece"),                       // the open title itself
                card("h999", "One Piece"),                       // the catalogue again
                card("mangadex:abc", "One Piece", "MangaDex"),
                card("mangapill:def", "One Piece", "MangaPill"),
                card("mangadex:zzz", "Berserk", "MangaDex"),
            ),
        )
        assertEquals(listOf("mangadex:abc", "mangapill:def"), matches.map { it.id })
        assertEquals("MangaDex", matches.first().source)
    }

    @Test
    fun `an exact title comes before a partial one, and four is the cap`() {
        val candidates = listOf(
            card("a:1", "One Piece Party"),
            card("a:2", "One Piece"),
            card("a:3", "One Piece"),
            card("a:4", "One Piece"),
            card("a:5", "One Piece"),
            card("a:6", "One Piece"),
        )
        val matches = otherSourceMatches("One Piece", "h1", candidates)
        assertEquals(4, matches.size)
        assertEquals("a:2", matches.first().id)
    }

    @Test
    fun `a word match needs most of the title's long words`() {
        assertTrue(mangaTitleScore("one piece", "piece of cake one day") > 0.0)
        assertEquals(0.0, mangaTitleScore("one piece", "berserk"), 0.0)
        // A title that only shares one short word is not a match.
        assertEquals(0.0, mangaTitleScore("one", "one punch man"), 0.0)
    }

    @Test
    fun `a source with no name is still labelled`() {
        val matches = otherSourceMatches("Berserk", "h1", listOf(card("mangadex:x", "Berserk")))
        assertEquals("Other source", matches.single().source)
    }
}
