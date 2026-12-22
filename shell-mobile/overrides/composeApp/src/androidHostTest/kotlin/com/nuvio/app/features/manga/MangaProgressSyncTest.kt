package com.nuvio.app.features.manga

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Where a linked account's chapter count may move the shelf's position.
 *
 * The rule that matters: a move is forward or it is nothing. The account's
 * count can sit past the last chapter the catalogue has, or in a numbering
 * gap, and the nearest chapter at or below it is then the one the reader is
 * already in — writing that position again would only reset its saved page.
 */
class MangaProgressSyncTest {

    private fun chapters(count: Int) = (count downTo 1).map { n ->
        MangaChapter(id = "c$n", number = n.toString())
    }

    private fun local(chapter: String, number: String, page: Int = 26, pages: Int = 134) =
        MangaPosition(id = "h1", title = "T", chapter = chapter, number = number, page = page, pages = pages)

    @Test
    fun `a chapter ahead of the shelf is the target`() {
        val target = progressSyncTarget(103, local("c101", "101"), chapters(105))
        assertEquals("c103", target?.id)
    }

    @Test
    fun `a count at the shelf's own chapter moves nothing`() {
        assertNull(progressSyncTarget(101, local("c101", "101"), chapters(101)))
    }

    @Test
    fun `a count past the newest chapter does not rewrite it`() {
        // The tracker says 104, the catalogue ends at 101, the reader is on 101
        // page 26. The nearest chapter is the one they are in.
        assertNull(progressSyncTarget(104, local("c101", "101"), chapters(101)))
    }

    @Test
    fun `a numbering gap does not rewrite the chapter being read`() {
        val gap = listOf(
            MangaChapter(id = "c100", number = "100"),
            MangaChapter(id = "c98", number = "98"),
        )
        // The tracker says 99; the nearest chapter at or below it is 98, the
        // chapter the reader is in. There is no 99 to move to.
        assertNull(progressSyncTarget(99, local("c98", "98"), gap))
    }

    @Test
    fun `a position without a number is placed by its chapter row`() {
        val target = progressSyncTarget(102, local("c101", ""), chapters(105))
        assertEquals("c102", target?.id)
    }

    @Test
    fun `a position the chapters cannot place is left alone`() {
        assertNull(progressSyncTarget(102, local("gone", ""), chapters(105)))
    }

    @Test
    fun `with no saved position the count leads to the nearest chapter`() {
        val target = progressSyncTarget(50, null, chapters(100))
        assertEquals("c50", target?.id)
    }

    @Test
    fun `no count moves nothing`() {
        assertNull(progressSyncTarget(0, local("c101", "101"), chapters(105)))
        assertNull(progressSyncTarget(50, null, emptyList()))
    }
}
