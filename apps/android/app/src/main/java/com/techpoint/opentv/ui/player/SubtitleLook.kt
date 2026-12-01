package com.techpoint.opentv.ui.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.sp
import com.techpoint.opentv.core.model.SubtitleStylePrefs

/** Subtitle looks, same set and names as the PC app. `cine` is the default. */
object SubtitleLook {
    val PRESETS: List<Pair<String, String>> = listOf(
        "cine" to "Cine",
        "clasico" to "Con fondo",
        "contorno" to "Contorno",
        "amarillo" to "Amarillo",
    )

    fun presetOf(style: SubtitleStylePrefs): String =
        style.preset.takeIf { id -> PRESETS.any { it.first == id } } ?: "cine"
}

private val CinemaShadow = Shadow(color = Color(0xE6000000), offset = Offset(0f, 2f), blurRadius = 7f)
private val Yellow = Color(0xFFFFE14D)
private val ClassicBox = Color(0xC708080A)

/**
 * Subtitle text in the chosen look. `cine` and `amarillo` use one soft text shadow (cheap on a
 * 1 GB Fire TV: no blur layer, no box); `contorno` draws an outline pass under the fill.
 */
@Composable
fun SubtitleText(text: String, style: SubtitleStylePrefs, modifier: Modifier = Modifier, sizeSp: Float = style.sizeSp) {
    val preset = SubtitleLook.presetOf(style)
    val base = remember(sizeSp) {
        TextStyle(
            fontSize = sizeSp.sp,
            lineHeight = (sizeSp * 1.28f).sp,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
    }
    val density = LocalDensity.current
    when (preset) {
        "clasico" -> {
            // One rounded box per line (PC: box-decoration-break: clone), not one box for the block.
            var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
            val padH = with(density) { (sizeSp * 0.42f).sp.toDp() }
            val radiusPx = with(density) { (sizeSp * 0.22f).sp.toPx() }
            Text(
                text = text,
                style = base.copy(color = Color.White),
                onTextLayout = { layout = it },
                modifier = modifier
                    .drawBehind {
                        val l = layout ?: return@drawBehind
                        val pad = padH.toPx()
                        for (i in 0 until l.lineCount) {
                            val left = l.getLineLeft(i)
                            val right = l.getLineRight(i)
                            if (right <= left) continue
                            val top = l.getLineTop(i)
                            drawRoundRect(
                                color = ClassicBox,
                                topLeft = Offset(left, top),
                                size = Size(right - left + pad * 2, l.getLineBottom(i) - top),
                                cornerRadius = CornerRadius(radiusPx, radiusPx),
                            )
                        }
                    }
                    .padding(horizontal = padH),
            )
        }
        "contorno" -> Box(modifier) {
            // 0.16em like PC's -webkit-text-stroke, so the outline looks the same at any density.
            val strokePx = with(density) { (sizeSp * 0.16f).sp.toPx() }
            Text(
                text = text,
                style = base.copy(
                    color = Color.Black,
                    fontWeight = FontWeight.Bold,
                    drawStyle = Stroke(width = strokePx),
                ),
            )
            Text(text = text, style = base.copy(color = Color.White, fontWeight = FontWeight.Bold))
        }
        "amarillo" -> Text(text = text, style = base.copy(color = Yellow, shadow = CinemaShadow), modifier = modifier)
        else -> Text(text = text, style = base.copy(color = Color(0xFFFBFBFB), shadow = CinemaShadow), modifier = modifier)
    }
}
