package com.nuvio.app.features.manga

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items as lazyItems
import androidx.compose.foundation.lazy.itemsIndexed as lazyItemsIndexed
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.nuvio.app.core.ui.NuvioAsyncImage
import com.nuvio.app.core.ui.NuvioInputField
import com.nuvio.app.core.ui.nuvio
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/**
 * The manga tab.
 *
 * Three screens held in one composable because they are one journey: a shelf
 * of titles, the chapters of one title, the pages of one chapter. A tab cannot
 * push routes onto the app's own navigation stack — it is one destination — so
 * the stack below the shelf lives here, and every screen draws its own back
 * button.
 *
 * Everything comes from this project's server (`server/src/manga.mjs`): the
 * trending shelf and search, the chapter list, the proxied page URLs and the
 * local shelf, positions and read marks. Nothing here reaches mangafire.to.
 */

private sealed interface MangaRoute {
    data object Browse : MangaRoute
    data class Title(
        val id: String,
        val title: String,
        val poster: String,
        val resume: MangaPosition? = null,
    ) : MangaRoute
    data class Reader(
        val id: String,
        val title: String,
        val poster: String,
        val chapters: List<MangaChapter>,
        val index: Int,
        val startPage: Int = 0,
    ) : MangaRoute
}

private class MangaFeedState {
    val cards = mutableStateListOf<MangaCard>()
    var query by mutableStateOf("")
    var submitted by mutableStateOf("")
    var page by mutableIntStateOf(1)
    var hasNext by mutableStateOf(false)
    var loading by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)

    val browsing: Boolean
        get() = submitted.isBlank()

    suspend fun load(reset: Boolean) {
        if (reset) {
            cards.clear()
            page = 1
            hasNext = false
        }
        loading = true
        error = null
        try {
            if (browsing) {
                val items = MangaApi.trending(30)
                cards.clear()
                cards.addAll(items)
                page = 1
                hasNext = false
            } else {
                val result = MangaApi.search(query = submitted, page = page)
                if (page == 1) cards.clear()
                cards.addAll(result.items.filter { row -> cards.none { it.id == row.id } })
                hasNext = result.hasNext
                page = result.page
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The manga catalogue did not answer."
        } finally {
            loading = false
        }
    }

    suspend fun loadNext() {
        if (loading || browsing || !hasNext) return
        val wanted = page + 1
        loading = true
        error = null
        try {
            val result = MangaApi.search(query = submitted, page = wanted)
            cards.addAll(result.items.filter { row -> cards.none { it.id == row.id } })
            hasNext = result.hasNext
            page = result.page
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The manga catalogue did not answer."
        } finally {
            loading = false
        }
    }
}

@Composable
internal fun MangaScreen(
    modifier: Modifier = Modifier,
    topChromePadding: Dp? = null,
) {
    val scope = rememberCoroutineScope()
    val feed = remember { MangaFeedState() }
    var route by remember { mutableStateOf<MangaRoute>(MangaRoute.Browse) }
    var shelf by remember { mutableStateOf<List<MangaLibraryItem>>(emptyList()) }
    var positions by remember { mutableStateOf<List<MangaPosition>>(emptyList()) }
    var libraryIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    suspend fun refreshShelf() {
        runCatching { MangaApi.library() }.getOrNull()?.let { items ->
            shelf = items
            libraryIds = items.map { it.id }.toSet()
        }
        runCatching { MangaApi.positions() }.getOrNull()?.let { positions = it }
    }

    LaunchedEffect(Unit) {
        refreshShelf()
        feed.load(reset = true)
    }

    // Showing the browse screen re-reads the shelf, so a title saved, removed
    // or read is on it when the shelf draws again. The key is "is Browse on
    // screen", not "is the reader closed": going from a title back to the
    // shelf keeps the reader closed and must still refresh.
    LaunchedEffect(route is MangaRoute.Browse) {
        if (route is MangaRoute.Browse) refreshShelf()
    }

    fun toggleLibrary(id: String, title: String, poster: String, chapters: Int) {
        scope.launch {
            runCatching {
                if (libraryIds.contains(id)) {
                    MangaApi.removeFromLibrary(id)
                } else {
                    MangaApi.addToLibrary(
                        MangaCard(id = id, title = title, poster = poster),
                        chapters = chapters,
                    )
                }
            }
            refreshShelf()
        }
    }

    Box(modifier.fillMaxSize().background(MaterialTheme.nuvio.colors.background)) {
        when (val current = route) {
            MangaRoute.Browse -> MangaBrowseView(
                feed = feed,
                shelf = shelf,
                topChromePadding = topChromePadding,
                onOpen = { card ->
                    route = MangaRoute.Title(
                        id = card.id,
                        title = card.title,
                        poster = card.poster,
                        resume = positions.firstOrNull { it.id == card.id },
                    )
                },
                onOpenShelf = { item ->
                    route = MangaRoute.Title(
                        id = item.id,
                        title = item.title,
                        poster = item.poster,
                        resume = item.position ?: positions.firstOrNull { it.id == item.id },
                    )
                },
            )

            is MangaRoute.Title -> MangaTitleView(
                id = current.id,
                knownTitle = current.title,
                knownPoster = current.poster,
                resumeHint = current.resume,
                topChromePadding = topChromePadding,
                inLibrary = libraryIds.contains(current.id),
                onToggleLibrary = { title, poster, chapters ->
                    toggleLibrary(current.id, title, poster, chapters)
                },
                onBack = { route = MangaRoute.Browse },
                onRead = { chapters, index, page ->
                    route = MangaRoute.Reader(
                        id = current.id,
                        title = current.title,
                        poster = current.poster,
                        chapters = chapters,
                        index = index,
                        startPage = page,
                    )
                },
            )

            is MangaRoute.Reader -> MangaReaderView(
                route = current,
                topChromePadding = topChromePadding,
                onBack = { position ->
                    route = MangaRoute.Title(
                        id = current.id,
                        title = current.title,
                        poster = current.poster,
                        resume = position,
                    )
                },
                onChapter = { index ->
                    route = current.copy(index = index, startPage = 0)
                },
            )
        }
    }
}

// ------------------------------------------------------------------- browse

@Composable
private fun MangaBrowseView(
    feed: MangaFeedState,
    shelf: List<MangaLibraryItem>,
    topChromePadding: Dp?,
    onOpen: (MangaCard) -> Unit,
    onOpenShelf: (MangaLibraryItem) -> Unit,
) {
    val tokens = MaterialTheme.nuvio
    val scope = rememberCoroutineScope()

    fun submitSearch() {
        feed.submitted = feed.query.trim()
        scope.launch { feed.load(reset = true) }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(tokens.colors.background)) {
        val columns = ((maxWidth - 40.dp) / 148.dp).toInt().coerceIn(2, 10)
        LazyVerticalGrid(
            columns = GridCells.Fixed(columns),
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(
                start = 20.dp,
                end = 20.dp,
                top = (topChromePadding ?: 0.dp) + 20.dp,
                bottom = 32.dp,
            ),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = "Manga",
                        style = MaterialTheme.typography.headlineMedium,
                        color = tokens.colors.textPrimary,
                        fontWeight = FontWeight.Bold,
                    )
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        NuvioInputField(
                            value = feed.query,
                            onValueChange = { feed.query = it },
                            placeholder = "Search manga",
                            modifier = Modifier
                                .weight(1f)
                                .onPreviewKeyEvent { event ->
                                    if (
                                        event.type == KeyEventType.KeyDown &&
                                        (event.key == Key.Enter || event.key == Key.NumPadEnter)
                                    ) {
                                        submitSearch()
                                        true
                                    } else {
                                        false
                                    }
                                },
                        )
                        Spacer(Modifier.width(10.dp))
                        Button(onClick = { submitSearch() }) {
                            Text("Search")
                        }
                        if (feed.query.isNotBlank() || feed.submitted.isNotBlank()) {
                            Spacer(Modifier.width(8.dp))
                            TextButton(onClick = {
                                feed.query = ""
                                feed.submitted = ""
                                scope.launch { feed.load(reset = true) }
                            }) {
                                Text("Clear")
                            }
                        }
                    }
                }
            }

            if (feed.browsing && shelf.isNotEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Column(modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = "Continue reading",
                            style = MaterialTheme.typography.titleLarge,
                            color = tokens.colors.textPrimary,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.height(8.dp))
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            lazyItems(shelf, key = { it.id }) { item ->
                                MangaShelfCard(item = item, onClick = { onOpenShelf(item) })
                            }
                        }
                    }
                }
            }

            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        text = if (feed.submitted.isNotBlank()) {
                            "Results for \u201C${feed.submitted}\u201D"
                        } else {
                            "Trending"
                        },
                        style = MaterialTheme.typography.titleLarge,
                        color = tokens.colors.textPrimary,
                        fontWeight = FontWeight.SemiBold,
                    )
                    val error = feed.error
                    if (error != null) {
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = error,
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.colors.danger,
                        )
                    }
                }
            }

            gridItems(feed.cards, key = { it.id }) { card ->
                MangaCardItem(card = card, onClick = { onOpen(card) })
            }

            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 16.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    when {
                        feed.loading -> CircularProgressIndicator()
                        feed.hasNext -> Button(onClick = { scope.launch { feed.loadNext() } }) {
                            Text("Load more")
                        }
                        feed.cards.isEmpty() && feed.error != null -> Button(onClick = { submitSearch() }) {
                            Text("Try again")
                        }
                        feed.cards.isEmpty() -> Text(
                            text = "Nothing came back from the catalogue.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.colors.textMuted,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MangaCardItem(card: MangaCard, onClick: () -> Unit) {
    val tokens = MaterialTheme.nuvio
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(tokens.colors.surfaceCard),
            contentAlignment = Alignment.Center,
        ) {
            if (card.poster.isNotBlank()) {
                NuvioAsyncImage(
                    model = card.poster,
                    contentDescription = card.title,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop,
                )
            } else {
                Text(
                    text = card.title,
                    modifier = Modifier.padding(8.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.colors.textMuted,
                    textAlign = TextAlign.Center,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = card.title,
            style = MaterialTheme.typography.bodyMedium,
            color = tokens.colors.textPrimary,
            fontWeight = FontWeight.Medium,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        val meta = listOf(
            card.type,
            if (card.latestChapter.isNotBlank()) "Ch. ${card.latestChapter}" else "",
        ).filter { it.isNotBlank() }.joinToString(" · ")
        if (meta.isNotBlank()) {
            Text(
                text = meta,
                style = MaterialTheme.typography.bodySmall,
                color = tokens.colors.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun MangaShelfCard(item: MangaLibraryItem, onClick: () -> Unit) {
    val tokens = MaterialTheme.nuvio
    Column(
        modifier = Modifier
            .width(118.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(tokens.colors.surfaceCard),
            contentAlignment = Alignment.Center,
        ) {
            if (item.poster.isNotBlank()) {
                NuvioAsyncImage(
                    model = item.poster,
                    contentDescription = item.title,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop,
                )
            } else {
                Text(
                    text = item.title,
                    modifier = Modifier.padding(6.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.colors.textMuted,
                    textAlign = TextAlign.Center,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = item.title,
            style = MaterialTheme.typography.bodyMedium,
            color = tokens.colors.textPrimary,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        val line = when {
            item.number.isNotBlank() && item.chapters > 0 -> "Ch. ${item.number} of ${item.chapters}"
            item.number.isNotBlank() -> "Ch. ${item.number}"
            else -> "Saved"
        }
        Text(
            text = line,
            style = MaterialTheme.typography.bodySmall,
            color = tokens.colors.textMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

// -------------------------------------------------------------------- title

@Composable
private fun MangaTitleView(
    id: String,
    knownTitle: String,
    knownPoster: String,
    resumeHint: MangaPosition?,
    topChromePadding: Dp?,
    inLibrary: Boolean,
    onToggleLibrary: (title: String, poster: String, chapters: Int) -> Unit,
    onBack: () -> Unit,
    onRead: (chapters: List<MangaChapter>, index: Int, page: Int) -> Unit,
) {
    val tokens = MaterialTheme.nuvio
    var card by remember(id) { mutableStateOf(MangaCard(id = id, title = knownTitle, poster = knownPoster)) }
    var chapters by remember(id) { mutableStateOf<List<MangaChapter>>(emptyList()) }
    var readMarks by remember(id) { mutableStateOf<Set<String>>(emptySet()) }
    var resume by remember(id) { mutableStateOf(resumeHint) }
    var loading by remember(id) { mutableStateOf(true) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var reloadKey by remember { mutableIntStateOf(0) }
    val readRevision = MangaApi.readRevision

    LaunchedEffect(id, reloadKey) {
        loading = true
        error = null
        try {
            runCatching { MangaApi.title(id) }.getOrNull()?.takeIf { it.id.isNotBlank() }?.let { card = it }
            chapters = MangaApi.chapters(id)
            readMarks = runCatching { MangaApi.readChapters(id) }.getOrDefault(emptySet())
            resume = runCatching { MangaApi.positions().firstOrNull { it.id == id } }.getOrNull() ?: resumeHint
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The title did not load."
        } finally {
            loading = false
        }
    }

    LaunchedEffect(resumeHint) {
        if (resumeHint != null) resume = resumeHint
    }

    LaunchedEffect(id, readRevision) {
        runCatching { MangaApi.readChapters(id) }.getOrNull()?.let { readMarks = it }
    }

    val currentResume = resume
    val resumeIndex = when {
        currentResume == null || chapters.isEmpty() -> -1
        else -> chapters.indexOfFirst { it.id == currentResume.chapter }.let { byId ->
            if (byId >= 0) byId
            else chapters.indexOfFirst { it.number.trim().isNotBlank() && it.number.trim() == currentResume.number.trim() }
        }
    }
    val resumeValid = resumeIndex >= 0
    val startIndex = if (resumeValid) resumeIndex else chapters.lastIndex
    val startPage = if (resumeValid) currentResume?.page ?: 0 else 0
    val primaryLabel = when {
        chapters.isEmpty() -> "Start reading"
        resumeValid -> {
            val number = currentResume?.number?.trim().orEmpty().ifBlank { chapters[resumeIndex].number.trim() }
            if (number.isNotBlank()) "Continue reading · Ch. $number" else "Continue reading"
        }
        else -> "Start reading"
    }
    val shelfTitle = card.title.ifBlank { knownTitle }
    val shelfPoster = card.poster.ifBlank { knownPoster }

    LazyColumn(
        modifier = Modifier.fillMaxSize().background(tokens.colors.background),
        contentPadding = PaddingValues(
            start = 20.dp,
            end = 20.dp,
            top = (topChromePadding ?: 0.dp) + 8.dp,
            bottom = 40.dp,
        ),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "Back to manga",
                        tint = tokens.colors.textPrimary,
                    )
                }
                Text(
                    text = "Manga",
                    style = MaterialTheme.typography.titleMedium,
                    color = tokens.colors.textSecondary,
                )
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Box(
                    modifier = Modifier
                        .width(170.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(tokens.colors.surfaceCard),
                    contentAlignment = Alignment.Center,
                ) {
                    if (card.poster.isNotBlank()) {
                        NuvioAsyncImage(
                            model = card.poster,
                            contentDescription = card.title,
                            modifier = Modifier.fillMaxSize(),
                            contentScale = ContentScale.Crop,
                        )
                    } else {
                        Text(
                            text = card.title,
                            modifier = Modifier.padding(10.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.colors.textMuted,
                            textAlign = TextAlign.Center,
                            maxLines = 4,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = card.title.ifBlank { knownTitle },
                        style = MaterialTheme.typography.headlineSmall,
                        color = tokens.colors.textPrimary,
                        fontWeight = FontWeight.Bold,
                    )
                    val meta = listOf(
                        card.type,
                        card.year,
                        card.status,
                        if (card.rating.isNotBlank()) "\u2605 ${card.rating}" else "",
                    ).filter { it.isNotBlank() }.joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(
                            text = meta,
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.colors.textSecondary,
                        )
                    }
                    if (card.genres.isNotEmpty()) {
                        Text(
                            text = card.genres.joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.colors.textMuted,
                        )
                    }
                    Spacer(Modifier.height(4.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Button(
                            onClick = { if (chapters.isNotEmpty()) onRead(chapters, startIndex, startPage) },
                            enabled = chapters.isNotEmpty(),
                        ) {
                            Text(primaryLabel)
                        }
                        if (inLibrary) {
                            OutlinedButton(onClick = {
                                onToggleLibrary(shelfTitle, shelfPoster, mangaChapterTotal(chapters))
                            }) {
                                Icon(
                                    imageVector = Icons.Rounded.DeleteOutline,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text("Remove from shelf")
                            }
                        } else {
                            Button(onClick = {
                                onToggleLibrary(shelfTitle, shelfPoster, mangaChapterTotal(chapters))
                            }) {
                                Icon(
                                    imageVector = Icons.Rounded.Add,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text("Add to shelf")
                            }
                        }
                    }
                }
            }
        }

        if (card.description.isNotBlank()) {
            item {
                Text(
                    text = card.description,
                    style = MaterialTheme.typography.bodyMedium,
                    color = tokens.colors.textSecondary,
                )
            }
        }

        item {
            Text(
                text = if (chapters.isNotEmpty()) "Chapters · ${mangaChapterTotal(chapters)}" else "Chapters",
                style = MaterialTheme.typography.titleLarge,
                color = tokens.colors.textPrimary,
                fontWeight = FontWeight.SemiBold,
            )
        }

        when {
            loading -> item {
                Box(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator()
                }
            }

            error != null -> item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = error.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.colors.danger,
                    )
                    Button(onClick = { reloadKey++ }) {
                        Text("Try again")
                    }
                }
            }

            chapters.isEmpty() -> item {
                Text(
                    text = "This title listed no chapters.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = tokens.colors.textMuted,
                )
            }

            else -> lazyItemsIndexed(chapters, key = { _, chapter -> chapter.id }) { index, chapter ->
                val read = chapter.number.trim().isNotBlank() && chapter.number.trim() in readMarks
                MangaChapterRow(
                    chapter = chapter,
                    read = read,
                    onClick = {
                        val page = if (resumeValid && index == resumeIndex) currentResume?.page ?: 0 else 0
                        onRead(chapters, index, page)
                    },
                )
            }
        }
    }
}

@Composable
private fun MangaChapterRow(chapter: MangaChapter, read: Boolean, onClick: () -> Unit) {
    val tokens = MaterialTheme.nuvio
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = chapterLabel(chapter.number),
            style = MaterialTheme.typography.titleSmall,
            color = if (read) tokens.colors.textMuted else tokens.colors.textPrimary,
            fontWeight = FontWeight.SemiBold,
        )
        if (chapter.name.isNotBlank()) {
            Spacer(Modifier.width(10.dp))
            Text(
                text = chapter.name,
                style = MaterialTheme.typography.bodyMedium,
                color = tokens.colors.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        } else {
            Spacer(Modifier.weight(1f))
        }
        if (chapter.at.isNotBlank()) {
            Text(
                text = chapter.at,
                style = MaterialTheme.typography.bodySmall,
                color = tokens.colors.textMuted,
            )
        }
        if (read) {
            Spacer(Modifier.width(8.dp))
            Icon(
                imageVector = Icons.Rounded.Check,
                contentDescription = "Read",
                tint = tokens.colors.accent,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

private fun chapterLabel(number: String): String {
    val text = number.trim()
    if (text.isBlank()) return "Chapter"
    if (text.startsWith("Ch.", ignoreCase = true) ||
        text.startsWith("Chapter", ignoreCase = true) ||
        text.startsWith("#")
    ) {
        return text
    }
    return "Ch. $text"
}

// ------------------------------------------------------------------- reader

@Composable
private fun MangaReaderView(
    route: MangaRoute.Reader,
    topChromePadding: Dp?,
    onBack: (MangaPosition) -> Unit,
    onChapter: (Int) -> Unit,
) {
    val tokens = MaterialTheme.nuvio
    val scope = rememberCoroutineScope()
    // One list state per chapter: a new chapter opens at its first page (or the
    // chapter's saved page), never at the index the previous chapter stopped on.
    val listState = remember(route.id, route.index) { LazyListState() }
    val chapter = route.chapters.getOrNull(route.index)
    var pages by remember(route.id, route.index) { mutableStateOf<List<MangaPage>>(emptyList()) }
    var loading by remember(route.id, route.index) { mutableStateOf(true) }
    var error by remember(route.id, route.index) { mutableStateOf<String?>(null) }
    var reloadKey by remember(route.id, route.index) { mutableIntStateOf(0) }
    var scrolled by remember(route.id, route.index) { mutableStateOf(false) }
    val loadedPages = remember(route.id, route.index) { mutableStateMapOf<Int, Boolean>() }

    fun currentPage(total: Int): Int {
        val raw = listState.firstVisibleItemIndex
        return if (total <= 0) 0 else raw.coerceIn(0, total - 1)
    }

    fun saveHere(total: Int, onDone: (MangaPosition) -> Unit = {}) {
        val ch = chapter ?: return
        val page = currentPage(total)
        val position = MangaPosition(
            id = route.id,
            title = route.title,
            poster = route.poster,
            chapter = ch.id,
            number = ch.number,
            page = page,
            pages = total,
            at = kotlin.time.Clock.System.now().toEpochMilliseconds(),
        )
        onDone(position)
        scope.launch {
            runCatching { MangaApi.savePosition(position) }
        }
    }

    LaunchedEffect(route.id, route.index, reloadKey) {
        val ch = chapter ?: return@LaunchedEffect
        loading = true
        error = null
        scrolled = false
        pages = emptyList()
        loadedPages.clear()
        try {
            pages = MangaApi.pages(ch.id)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "The chapter did not load."
        } finally {
            loading = false
        }
    }

    // Once the pages have landed: jump to the remembered page, mark the
    // chapter read and write the position down (so the shelf knows it).
    LaunchedEffect(chapter?.id, pages) {
        val ch = chapter ?: return@LaunchedEffect
        if (pages.isEmpty()) return@LaunchedEffect
        val target = route.startPage.coerceIn(0, pages.lastIndex)
        if (target > 0) listState.scrollToItem(target)
        scrolled = true
        runCatching { MangaApi.markRead(route.id, ch.number) }
        runCatching {
            MangaApi.savePosition(
                MangaPosition(
                    id = route.id,
                    title = route.title,
                    poster = route.poster,
                    chapter = ch.id,
                    number = ch.number,
                    page = target,
                    pages = pages.size,
                ),
            )
        }
    }

    // Every page turned is written down, debounced: a scroll through a chapter
    // is one position at rest, not one write per page.
    LaunchedEffect(chapter?.id, pages.size, scrolled) {
        val ch = chapter ?: return@LaunchedEffect
        if (!scrolled || pages.isEmpty()) return@LaunchedEffect
        snapshotFlow { listState.firstVisibleItemIndex }
            .distinctUntilChanged()
            .collectLatest { index ->
                delay(500)
                val page = index.coerceIn(0, pages.lastIndex)
                runCatching {
                    MangaApi.savePosition(
                        MangaPosition(
                            id = route.id,
                            title = route.title,
                            poster = route.poster,
                            chapter = ch.id,
                            number = ch.number,
                            page = page,
                            pages = pages.size,
                        ),
                    )
                }
            }
    }

    Column(modifier = Modifier.fillMaxSize().background(tokens.colors.background).padding(top = topChromePadding ?: 0.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(tokens.colors.surface)
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = { saveHere(pages.size) { position -> onBack(position) } }) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = "Back to title",
                    tint = tokens.colors.textPrimary,
                )
            }
            Column(modifier = Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    text = chapter?.let { chapterLabel(it.number) } ?: "Chapter",
                    style = MaterialTheme.typography.titleMedium,
                    color = tokens.colors.textPrimary,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val subtitle = listOfNotNull(
                    chapter?.name?.takeIf { it.isNotBlank() },
                    route.title.takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                if (subtitle.isNotBlank()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.colors.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            TextButton(
                onClick = { saveHere(pages.size) { onChapter(route.index + 1) } },
                enabled = route.index < route.chapters.lastIndex,
            ) {
                Icon(Icons.Rounded.ChevronLeft, contentDescription = null, modifier = Modifier.size(18.dp))
                Text("Prev")
            }
            TextButton(
                onClick = { saveHere(pages.size) { onChapter(route.index - 1) } },
                enabled = route.index > 0,
            ) {
                Text("Next")
                Icon(Icons.Rounded.ChevronRight, contentDescription = null, modifier = Modifier.size(18.dp))
            }
        }

        Box(modifier = Modifier.fillMaxSize().weight(1f), contentAlignment = Alignment.Center) {
            when {
                loading -> CircularProgressIndicator()
                error != null -> Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.padding(24.dp),
                ) {
                    Text(
                        text = error.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.colors.danger,
                        textAlign = TextAlign.Center,
                    )
                    Button(onClick = { reloadKey++ }) {
                        Text("Try again")
                    }
                }
                pages.isEmpty() -> Text(
                    text = "This chapter listed no pages.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = tokens.colors.textMuted,
                )
                else -> LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    contentPadding = PaddingValues(bottom = 32.dp),
                ) {
                    lazyItemsIndexed(pages) { index, page ->
                        val loaded = loadedPages[index] == true
                        Box(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            NuvioAsyncImage(
                                model = page.u,
                                contentDescription = "Page ${index + 1}",
                                modifier = Modifier
                                    .widthIn(max = 1000.dp)
                                    .fillMaxWidth()
                                    // Until its image arrives a page holds a
                                    // tall placeholder, so the chapter buttons
                                    // below stay at the end of the chapter and
                                    // do not float up under a loaded page.
                                    .then(
                                        if (loaded) Modifier
                                        else Modifier
                                            .aspectRatio(0.7f)
                                            .background(tokens.colors.surfaceCard, RoundedCornerShape(6.dp)),
                                    ),
                                contentScale = ContentScale.FillWidth,
                                onSuccess = { loadedPages[index] = true },
                                onError = { loadedPages[index] = true },
                            )
                        }
                    }
                    item {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 20.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            TextButton(
                                onClick = {
                                    saveHere(pages.size) { onChapter(route.index + 1) }
                                },
                                enabled = route.index < route.chapters.lastIndex,
                            ) {
                                Icon(Icons.Rounded.ChevronLeft, contentDescription = null, modifier = Modifier.size(18.dp))
                                Text("Previous chapter")
                            }
                            Spacer(Modifier.width(16.dp))
                            TextButton(
                                onClick = {
                                    saveHere(pages.size) { onChapter(route.index - 1) }
                                },
                                enabled = route.index > 0,
                            ) {
                                Text("Next chapter")
                                Icon(Icons.Rounded.ChevronRight, contentDescription = null, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}
