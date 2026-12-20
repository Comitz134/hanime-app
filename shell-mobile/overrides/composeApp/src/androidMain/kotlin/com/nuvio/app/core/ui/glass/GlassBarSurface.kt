package com.nuvio.app.core.ui.glass

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

private val GlassSurfaceColor = Color(0xFF1C1C1E)

/**
 * Static glass pill for the floating navigation bar.
 *
 * The upstream version blurs and refracts the content behind the bar with a
 * Haze effect and a RuntimeShader on every frame. That work runs on every
 * non-reader screen while scrolling, and the bar is only 48-64dp tall on a
 * mostly dark UI, so the live effect costs more than it shows. A translucent
 * fill and edge highlight keep the look with plain draw calls.
 */
@Composable
internal fun GlassBarSurface(hazeState: HazeState?, modifier: Modifier = Modifier, glowStrength: Float = 1f) {
    Box(
        modifier.drawWithCache {
            val fill = GlassSurfaceColor.copy(alpha = 0.82f)
            val edge = Brush.verticalGradient(
                listOf(Color.White.copy(alpha = 0.27f), Color.White.copy(alpha = 0.02f)),
            )
            val width = 0.75.dp.toPx()
            onDrawBehind {
                drawRect(fill)
                drawRoundRect(
                    brush = edge,
                    topLeft = Offset(width / 2, width / 2),
                    size = Size(size.width - width, size.height - width),
                    cornerRadius = CornerRadius((size.height - width) / 2),
                    style = Stroke(width),
                    alpha = glowStrength,
                )
            }
        },
    )
}
