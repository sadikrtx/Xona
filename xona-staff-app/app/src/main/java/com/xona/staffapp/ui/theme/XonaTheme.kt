package com.xona.staffapp.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val XonaDarkBg = Color(0xFF06231E)
val XonaSurface = Color(0xFF0A2E27)
val XonaSurfaceRaised = Color(0xFF0F3B32)
val XonaTeal = Color(0xFF0E6B5C)
val XonaTealBright = Color(0xFF199580)
val XonaMarigold = Color(0xFFE9A426)
val XonaIvory = Color(0xFFFAF6F0)
val XonaMuted = Color(0xFFB9CFC9)
val XonaEmerald = Color(0xFF2FBF71)
val XonaCoral = Color(0xFFE4572E)
val XonaBorder = Color(0x26FAF6F0)

private val XonaDarkColorScheme = darkColorScheme(
    primary = XonaMarigold,
    onPrimary = XonaDarkBg,
    secondary = XonaTeal,
    onSecondary = XonaIvory,
    background = XonaDarkBg,
    onBackground = XonaIvory,
    surface = XonaSurface,
    onSurface = XonaIvory,
    surfaceVariant = XonaSurfaceRaised,
    onSurfaceVariant = XonaMuted,
    error = XonaCoral,
    onError = XonaIvory,
    outline = XonaBorder
)

@Composable
fun XonaStaffTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = XonaDarkColorScheme,
        content = content
    )
}
