package com.xona.simgateway.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object XonaColors {
    val DeepTeal = Color(0xFF0E6B5C)
    val DarkBg = Color(0xFF06231E)
    val Surface = Color(0xFF0A2E27)
    val SurfaceElevated = Color(0xFF103C33)
    val Marigold = Color(0xFFE9A426)
    val Ivory = Color(0xFFFAF6F0)
    val MutedTeal = Color(0xFFB9CFC9)
    val DimTeal = Color(0xFF7FA39A)
    val Emerald = Color(0xFF2FBF71)
    val Coral = Color(0xFFE4572E)
    val Border = Color(0x26FAF6F0)
}

private val XonaDarkScheme = darkColorScheme(
    primary = XonaColors.Marigold,
    onPrimary = XonaColors.DarkBg,
    secondary = XonaColors.DeepTeal,
    onSecondary = XonaColors.Ivory,
    background = XonaColors.DarkBg,
    onBackground = XonaColors.Ivory,
    surface = XonaColors.Surface,
    onSurface = XonaColors.Ivory,
    surfaceVariant = XonaColors.SurfaceElevated,
    onSurfaceVariant = XonaColors.MutedTeal,
    error = XonaColors.Coral,
    onError = XonaColors.Ivory,
    outline = XonaColors.Border
)

@Composable
fun XonaTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = XonaDarkScheme,
        content = content
    )
}
