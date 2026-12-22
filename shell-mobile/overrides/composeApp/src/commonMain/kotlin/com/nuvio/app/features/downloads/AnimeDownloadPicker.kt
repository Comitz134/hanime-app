package com.nuvio.app.features.downloads

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.nuvio.app.core.ui.DialogButton
import com.nuvio.app.core.ui.DialogButtons
import com.nuvio.app.core.ui.NuvioInputField
import com.nuvio.app.core.ui.NuvioLoadingIndicator
import com.nuvio.app.core.ui.SurfaceEdge
import com.nuvio.app.core.ui.nuvio
import com.nuvio.app.features.manga.savedSize
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Pick an anime episode to keep on the phone.
 *
 * Both lists come from the addon routes the Home screen reads: the trending
 * shelf (or its search) for the titles, and the title's own page for the
 * episodes. Picking an episode asks the phone's server to save it and closes;
 * the Downloads screen's Anime section then shows how far it has got.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AnimeDownloadPickerDialog(onDismiss: () -> Unit) {
    val tokens = MaterialTheme.nuvio
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var cards by remember { mutableStateOf<List<AnimePickCard>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf<AnimePickCard?>(null) }
    var showTitle by remember { mutableStateOf("") }
    var episodes by remember { mutableStateOf<List<AnimePickVideo>>(emptyList()) }
    var loadingEpisodes by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(query) {
        if (picked != null) return@LaunchedEffect
        searching = true
        failure = null
        delay(AnimeDownloads.settleDelayMs())
        runCatching { AnimeDownloads.search(query) }
            .onSuccess { cards = it }
            .onFailure { failure = "The anime list did not come back. Check the connection and try again." }
        searching = false
    }

    BasicAlertDialog(onDismissRequest = onDismiss) {
        Surface(
            modifier = Modifier
                .fillMaxWidth()
                .widthIn(max = tokens.components.dialogMaxWidth),
            shape = tokens.shapes.dialog,
            color = tokens.colors.surfaceDialog,
            border = BorderStroke(tokens.borders.thin, SurfaceEdge),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 620.dp)
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = if (picked == null) "Download an anime episode" else picked?.name.orEmpty(),
                    style = MaterialTheme.typography.titleLarge,
                    color = tokens.colors.textPrimary,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (picked == null) {
                    Text(
                        text = "A saved episode plays from the Offline stream in the player, with no connection.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.colors.textMuted,
                    )
                    NuvioInputField(
                        value = query,
                        onValueChange = {
                            query = it
                            failure = null
                        },
                        placeholder = "Search anime, or pick from trending",
                    )
                }
                failure?.let { message ->
                    Text(
                        text = message,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                when {
                    picked == null && searching && cards.isEmpty() -> Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) { NuvioLoadingIndicator() }

                    picked == null -> LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 380.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(items = cards, key = { it.id }) { card ->
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        picked = card
                                        loadingEpisodes = true
                                        failure = null
                                        scope.launch {
                                            val found = AnimeDownloads.episodes(card.id)
                                            if (found == null) {
                                                failure = "This title's episodes did not come back."
                                            } else {
                                                showTitle = found.first.ifBlank { card.name }
                                                episodes = found.second
                                            }
                                            loadingEpisodes = false
                                        }
                                    },
                                shape = MaterialTheme.shapes.medium,
                                color = MaterialTheme.colorScheme.surfaceContainerLow,
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    AsyncImage(
                                        model = card.poster,
                                        contentDescription = null,
                                        modifier = Modifier
                                            .width(38.dp)
                                            .height(52.dp)
                                            .clip(RoundedCornerShape(6.dp)),
                                        contentScale = ContentScale.Crop,
                                    )
                                    Text(
                                        text = card.name,
                                        style = MaterialTheme.typography.titleSmall,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }

                    loadingEpisodes -> Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(24.dp),
                        contentAlignment = Alignment.Center,
                    ) { NuvioLoadingIndicator() }

                    episodes.isEmpty() -> Text(
                        text = "This title lists no episodes yet.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = tokens.colors.textMuted,
                    )

                    else -> LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 380.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val key = AnimeDownloads.animeKey(picked?.id.orEmpty())
                        items(items = episodes, key = { it.id }) { video ->
                            val saved = AnimeDownloads.stateOf("$key-ep${video.episode}")
                            EpisodePickRow(
                                video = video,
                                saved = saved,
                                onPick = {
                                    if (saved?.state == AnimeDownloads.DOWNLOADED) return@EpisodePickRow
                                    val show = showTitle.ifBlank { picked?.name.orEmpty() }
                                    scope.launch {
                                        AnimeDownloads.download(key, video.episode, show, video.title)
                                        onDismiss()
                                    }
                                },
                            )
                        }
                    }
                }
                DialogButtons {
                    if (picked != null) {
                        DialogButton(
                            text = "Back",
                            enabled = true,
                            onClick = {
                                picked = null
                                episodes = emptyList()
                                loadingEpisodes = false
                                failure = null
                            },
                        )
                    }
                    DialogButton(text = "Close", enabled = true, onClick = onDismiss)
                }
            }
        }
    }
}

@Composable
private fun EpisodePickRow(
    video: AnimePickVideo,
    saved: AnimeSavedEpisode?,
    onPick: () -> Unit,
) {
    val savedState = saved?.state
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onPick),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = video.title.ifBlank { "Episode ${video.episode}" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = "Episode ${video.episode}" + when (savedState) {
                        AnimeDownloads.DOWNLOADED -> " · saved"
                        AnimeDownloads.QUEUED -> " · waiting"
                        AnimeDownloads.DOWNLOADING -> " · downloading"
                        AnimeDownloads.FAILED -> " · failed, tap to retry"
                        else -> ""
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Icon(
                imageVector = when (savedState) {
                    AnimeDownloads.DOWNLOADED -> Icons.Rounded.Check
                    AnimeDownloads.FAILED -> Icons.Rounded.Refresh
                    else -> Icons.Rounded.Download
                },
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/**
 * One anime episode on the Downloads screen: what is saved, what is on its way
 * with how far it has got, or why it failed (tap to retry).
 */
@Composable
internal fun AnimeDownloadRow(
    item: AnimeSavedEpisode,
    onRemove: () -> Unit,
    onRetry: () -> Unit,
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = item.episode.ifBlank { "Episode ${item.ep}" },
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = animeSavedLine(item),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = { if (item.state == AnimeDownloads.FAILED) onRetry() else onRemove() }) {
                Icon(
                    imageVector = if (item.state == AnimeDownloads.FAILED) Icons.Rounded.Refresh else Icons.Rounded.Delete,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** The one line under an episode's title on the Downloads screen. */
internal fun animeSavedLine(item: AnimeSavedEpisode): String {
    val show = item.title.ifBlank { "Anime" }
    return when (item.state) {
        AnimeDownloads.DOWNLOADED -> "$show · saved · ${savedSize(item.bytes)} · plays from the Offline stream"
        AnimeDownloads.QUEUED -> "$show · waiting to start"
        AnimeDownloads.FAILED -> "$show · " + item.message.ifBlank { "The download failed. Tap to try again." }
        else -> {
            val percent = if (item.total > 0) (item.done * 100 / item.total).coerceIn(0, 100) else 0
            "$show · downloading $percent% · ${savedSize(item.bytes)}"
        }
    }
}
