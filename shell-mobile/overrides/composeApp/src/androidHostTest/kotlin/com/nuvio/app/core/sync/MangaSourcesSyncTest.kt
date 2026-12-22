package com.nuvio.app.core.sync

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MangaSourcesSyncTest {

    @Test
    fun parseTrimsSortsAndDropsBlanks() {
        val parsed = parseSourceSetup(
            """{"default":" kei:en.mangadex:en ","enabled":["kei:pt.mangapill:pt"," kei:en.mangadex:en ","","kei:en.mangadex:en"],"at":1700000000000,"extra":"ignored"}""",
        )
        assertEquals("kei:en.mangadex:en", parsed?.default)
        assertEquals(listOf("kei:en.mangadex:en", "kei:pt.mangapill:pt"), parsed?.enabled)
        assertEquals(1700000000000L, parsed?.at)
    }

    @Test
    fun parseFallsBackToMangaFireForABlankDefault() {
        val parsed = parseSourceSetup("""{"default":"  ","enabled":[],"at":5}""")
        assertEquals("mangafire", parsed?.default)
        assertEquals(5L, parsed?.at)
    }

    @Test
    fun parseRejectsGarbage() {
        assertNull(parseSourceSetup("not json"))
        assertNull(parseSourceSetup(""))
    }

    @Test
    fun remoteWinsOnlyWhenItChangedLater() {
        val local = """{"default":"mangafire","enabled":["kei:en.mangadex:en"],"at":1000}"""
        val newer = """{"default":"kei:en.mangadex:en","enabled":["kei:en.mangadex:en"],"at":2000}"""
        val same = """{"default":"kei:en.mangadex:en","enabled":["kei:en.mangadex:en"],"at":1000}"""
        val older = """{"default":"mangafire","enabled":[],"at":500}"""
        assertTrue(sourcesRemoteWins(newer, local))
        assertFalse(sourcesRemoteWins(same, local))
        assertFalse(sourcesRemoteWins(older, local))
    }

    @Test
    fun aRemoteWithNoStampDoesNotBeatThePhone() {
        val local = """{"default":"mangafire","enabled":[],"at":0}"""
        val unstamped = """{"default":"kei:en.mangadex:en","enabled":["kei:en.mangadex:en"],"at":0}"""
        assertFalse(sourcesRemoteWins(unstamped, local))
    }

    @Test
    fun anUnreadableLocalLetsAStampedRemoteWin() {
        val stamped = """{"default":"kei:en.mangadex:en","enabled":["kei:en.mangadex:en"],"at":1234}"""
        val unstamped = """{"default":"kei:en.mangadex:en","enabled":["kei:en.mangadex:en"]}"""
        assertTrue(sourcesRemoteWins(stamped, "garbage"))
        assertFalse(sourcesRemoteWins(unstamped, "garbage"))
    }

    @Test
    fun anUnreadableRemoteNeverWins() {
        assertFalse(sourcesRemoteWins("garbage", """{"default":"mangafire","enabled":[],"at":10}"""))
    }
}
