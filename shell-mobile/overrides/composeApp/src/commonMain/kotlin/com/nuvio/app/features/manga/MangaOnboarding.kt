package com.nuvio.app.features.manga

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nuvio.app.core.ui.DialogButton
import com.nuvio.app.core.ui.DialogButtonStyle
import com.nuvio.app.core.ui.DialogButtons
import com.nuvio.app.core.ui.NuvioInputField
import com.nuvio.app.core.ui.NuvioLoadingIndicator
import com.nuvio.app.core.ui.SurfaceEdge
import com.nuvio.app.core.ui.nuvio
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The first-run manga setup popup.
 *
 * After the update that made the default source selectable, every reader sees
 * this once: search Keiyoushi, turn on the sources they want, then choose the
 * default. The server keeps the one-time flag, so it shows once per install.
 */
@Composable
internal fun MangaOnboardingHost(visible: Boolean) {
    val state = MangaSourcesApi.state
    LaunchedEffect(Unit) {
        repeat(4) {
            MangaSourcesApi.ensureLoaded()
            if (MangaSourcesApi.state.repos.isNotEmpty()) return@LaunchedEffect
            delay(700)
        }
    }
    if (!visible || state.onboarded || state.repos.isEmpty()) return
    val repoUrl = remember(state.repos) {
        state.repos.firstOrNull { it.isMihon && it.url.equals(KEIYOUSHI_REPO_URL, ignoreCase = true) }?.url
            ?: state.repos.firstOrNull { it.isMihon && it.url.contains("keiyoushi", ignoreCase = true) }?.url
            ?: KEIYOUSHI_REPO_URL
    }
    MangaOnboardingDialog(repoUrl = repoUrl)
}

private data class OnboardingSource(
    val id: String,
    val name: String,
    val lang: String,
    val extension: String,
    val pkg: String,
    val nsfw: Boolean,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MangaOnboardingDialog(repoUrl: String) {
    val tokens = MaterialTheme.nuvio
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf(1) }
    var query by remember { mutableStateOf("") }
    var detail by remember { mutableStateOf<MangaRepoDetail?>(null) }
    var loading by remember { mutableStateOf(true) }
    var failure by remember { mutableStateOf<String?>(null) }
    var onIds by remember { mutableStateOf(setOf<String>()) }
    var toggling by remember { mutableStateOf<String?>(null) }
    var picked by remember { mutableStateOf("") }
    var completing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }

    suspend fun loadRepo() {
        loading = true
        failure = null
        val answer = MangaSourcesApi.open(repoUrl)
        detail = answer.detail
        failure = answer.error ?: answer.detail?.error?.takeIf { it.isNotBlank() }
        onIds = answer.detail?.extensions.orEmpty()
            .flatMap { it.sources }
            .filter { it.enabled }
            .map { it.id }
            .toSet()
        loading = false
    }

    LaunchedEffect(repoUrl) { loadRepo() }

    val allSources = remember(detail) {
        val initialOn = detail?.extensions.orEmpty()
            .flatMap { it.sources }
            .filter { it.enabled }
            .map { it.id }
            .toSet()
        detail?.extensions.orEmpty()
            .flatMap { extension ->
                extension.sources.map { source ->
                    OnboardingSource(
                        id = source.id,
                        name = source.name.ifBlank { source.id },
                        lang = source.lang,
                        extension = extension.name,
                        pkg = extension.pkg,
                        nsfw = extension.contentWarning > 0,
                    )
                }
            }
            .sortedWith(
                compareByDescending<OnboardingSource> { it.id in initialOn }
                    .thenBy { it.name.lowercase() }
                    .thenBy { it.extension.lowercase() },
            )
    }

    fun finishOnboarding(defaultId: String?) {
        if (completing) return
        completing = true
        notice = null
        scope.launch {
            if (defaultId != null) {
                val refusedDefault = MangaSourcesApi.setDefault(defaultId)
                if (refusedDefault != null) {
                    notice = refusedDefault
                    completing = false
                    return@launch
                }
            }
            val refused = MangaSourcesApi.completeOnboarding()
            if (refused != null) {
                notice = refused
                completing = false
            }
        }
    }

    fun openDefaultStep() {
        notice = null
        val enabled = MangaSourcesApi.state.sources.filter { it.enabled }
        val saved = MangaSourcesApi.state.default
        picked = enabled.firstOrNull { it.id == saved }?.id ?: enabled.firstOrNull()?.id.orEmpty()
        step = 2
    }

    fun toggleSource(source: OnboardingSource, on: Boolean) {
        if (toggling != null || completing) return
        notice = null
        toggling = source.id
        scope.launch {
            val refused = MangaSourcesApi.toggle(source.id, on)
            if (refused != null) {
                notice = refused
            } else {
                onIds = if (on) onIds + source.id else onIds - source.id
            }
            toggling = null
        }
    }

    BasicAlertDialog(
        onDismissRequest = {
            if (!completing && toggling == null) finishOnboarding(null)
        },
    ) {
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
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (step == 1) "Step 1 of 2" else "Step 2 of 2",
                            style = MaterialTheme.typography.labelMedium,
                            color = tokens.colors.accent,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = if (step == 1) "Choose Keiyoushi sources" else "Select a default source",
                            style = MaterialTheme.typography.titleLarge,
                            color = tokens.colors.textPrimary,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text(
                            text = if (step == 1) {
                                "Search and turn on the manga sources you want. Then pick a default."
                            } else {
                                "Home and browsing use this source. Search still asks every source that is on."
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.colors.textMuted,
                        )
                    }
                    TextButton(
                        onClick = { finishOnboarding(null) },
                        enabled = !completing && toggling == null,
                    ) {
                        Text("Not now", style = MaterialTheme.typography.labelLarge)
                    }
                }

                if (step == 1) {
                    when {
                        loading -> Box(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 28.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            NuvioLoadingIndicator(modifier = Modifier.size(22.dp))
                        }

                        detail == null || failure != null -> Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = failure ?: "Keiyoushi sources could not be loaded.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.error,
                            )
                            DialogButtons {
                                DialogButton(
                                    text = "Try again",
                                    style = DialogButtonStyle.Primary,
                                    enabled = !completing,
                                    onClick = { scope.launch { loadRepo() } },
                                )
                            }
                        }

                        else -> {
                            NuvioInputField(
                                value = query,
                                onValueChange = { query = it },
                                placeholder = "Search Keiyoushi sources",
                            )
                            val needle = query.trim().lowercase()
                            val matches = if (needle.isEmpty()) {
                                allSources
                            } else {
                                allSources.filter { source ->
                                    source.name.lowercase().contains(needle) ||
                                        source.extension.lowercase().contains(needle) ||
                                        source.lang.lowercase().contains(needle) ||
                                        source.pkg.lowercase().contains(needle)
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = if (needle.isEmpty()) {
                                        "${allSources.size} Keiyoushi sources"
                                    } else {
                                        "${matches.size} of ${allSources.size} sources"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = tokens.colors.textMuted,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = "${onIds.size} on",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = tokens.colors.textMuted,
                                )
                            }
                            LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 300.dp)) {
                                if (matches.isEmpty()) {
                                    item {
                                        Text(
                                            text = "No source matches that search.",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = tokens.colors.textMuted,
                                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 12.dp),
                                        )
                                    }
                                }
                                items(matches, key = { it.id }) { source ->
                                    OnboardingSourceRow(
                                        source = source,
                                        checked = source.id in onIds,
                                        busy = toggling == source.id,
                                        enabled = toggling == null && !completing,
                                        onCheckedChange = { on -> toggleSource(source, on) },
                                    )
                                }
                            }
                            DialogButtons {
                                DialogButton(
                                    text = "Next: choose default",
                                    style = DialogButtonStyle.Primary,
                                    enabled = toggling == null && !completing,
                                    onClick = { openDefaultStep() },
                                )
                            }
                        }
                    }
                } else {
                    val enabledSources = MangaSourcesApi.state.sources.filter { it.enabled }
                    if (enabledSources.isEmpty()) {
                        Text(
                            text = "No source is on. Go back and turn on a source first.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = tokens.colors.textMuted,
                            modifier = Modifier.padding(vertical = 12.dp),
                        )
                        DialogButtons {
                            DialogButton(
                                text = "Back",
                                enabled = !completing,
                                onClick = {
                                    notice = null
                                    step = 1
                                },
                            )
                        }
                    } else {
                        LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 340.dp)) {
                            items(enabledSources, key = { it.id }) { source ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable(enabled = !completing) {
                                            notice = null
                                            picked = source.id
                                        }
                                        .padding(horizontal = 4.dp, vertical = 12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = source.name.ifBlank { source.id },
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = tokens.colors.textPrimary,
                                            fontWeight = FontWeight.Medium,
                                        )
                                        Text(
                                            text = onboardingSourceLine(source),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = tokens.colors.textMuted,
                                        )
                                    }
                                    if (source.id == picked) {
                                        Icon(
                                            imageVector = Icons.Rounded.Check,
                                            contentDescription = "Selected default",
                                            tint = tokens.colors.accent,
                                        )
                                    }
                                }
                            }
                        }
                        DialogButtons {
                            DialogButton(
                                text = "Back",
                                enabled = !completing,
                                onClick = {
                                    notice = null
                                    step = 1
                                },
                            )
                            DialogButton(
                                text = if (completing) "Saving" else "Finish",
                                style = DialogButtonStyle.Primary,
                                loading = completing,
                                enabled = picked.isNotBlank() && !completing,
                                onClick = { finishOnboarding(picked) },
                            )
                        }
                    }
                }

                notice?.let { message ->
                    Text(
                        text = message,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun OnboardingSourceRow(
    source: OnboardingSource,
    checked: Boolean,
    busy: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val tokens = MaterialTheme.nuvio
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(
                value = checked,
                enabled = enabled,
                role = Role.Switch,
                onValueChange = onCheckedChange,
            )
            .padding(horizontal = 4.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = source.name,
                style = MaterialTheme.typography.bodyLarge,
                color = tokens.colors.textPrimary,
                fontWeight = FontWeight.Medium,
            )
            val parts = mutableListOf<String>()
            if (source.extension.isNotBlank() && !source.extension.equals(source.name, ignoreCase = true)) {
                parts += source.extension
            }
            if (source.lang.isNotBlank()) parts += source.lang.uppercase()
            if (source.nsfw) parts += "18+"
            if (parts.isNotEmpty()) {
                Text(
                    text = parts.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.colors.textMuted,
                )
            }
        }
        if (busy) {
            NuvioLoadingIndicator(modifier = Modifier.size(18.dp))
        } else {
            Switch(
                checked = checked,
                onCheckedChange = null,
                enabled = enabled,
            )
        }
    }
}

private fun onboardingSourceLine(source: MangaSourceInfo): String {
    val parts = mutableListOf<String>()
    if (source.lang.isNotBlank()) parts += source.lang.uppercase()
    if (source.native) parts += "Built in" else if (source.version.isNotBlank()) parts += "v${source.version}"
    return parts.joinToString(" · ").ifBlank { "Manga source" }
}
