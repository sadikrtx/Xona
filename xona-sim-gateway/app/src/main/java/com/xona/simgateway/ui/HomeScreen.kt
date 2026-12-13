package com.xona.simgateway.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BatteryStd
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PhoneCallback
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.PhoneMissed
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SignalCellularAlt
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.simgateway.data.GatewayLiveUiState
import com.xona.simgateway.data.RecentGatewayCall
import com.xona.simgateway.ui.theme.XonaColors
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HomeScreen(
    state: GatewayLiveUiState,
    missingCorePermissionsCount: Int,
    batteryOptimized: Boolean,
    onTogglePause: () -> Unit,
    onSyncNow: () -> Unit,
    onOneTapCallback: (String) -> Unit,
    onOpenPermissions: () -> Unit,
    onOpenSettings: () -> Unit
) {
    val (statusLabel, statusColor, statusSub) = when {
        state.paused -> Triple(
            "বিরতিতে আছে",
            XonaColors.Marigold,
            "প্যানেল থেকে নতুন ডায়াল কমান্ড সাময়িকভাবে বন্ধ আছে"
        )
        state.callState != "idle" -> Triple(
            "ব্যস্ত · ১টি কল চালু",
            XonaColors.Marigold,
            "একটি SIM-এ একসাথে কেবল ১টি কল করা যায়"
        )
        state.isOnline -> Triple(
            "অনলাইন · প্রস্তুত",
            XonaColors.Emerald,
            "প্যানেল থেকে SIM কল কমান্ডের জন্য প্রস্তুত"
        )
        else -> Triple(
            "অফলাইন / সংযোগ হচ্ছে",
            XonaColors.Coral,
            state.lastSyncError ?: "ইন্টারনেট সংযোগ যাচাই করা হচ্ছে..."
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaColors.DarkBg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // 1. LIVE STATUS HERO VESSEL
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(24.dp))
                .background(
                    Brush.linearGradient(
                        listOf(XonaColors.SurfaceElevated, XonaColors.Surface)
                    )
                )
                .border(1.dp, statusColor.copy(alpha = 0.45f), RoundedCornerShape(24.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(12.dp)
                            .clip(CircleShape)
                            .background(statusColor)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = statusLabel,
                        color = statusColor,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 15.sp
                    )
                }

                IconButton(onClick = onSyncNow) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "এখনই সিঙ্ক করুন",
                        tint = XonaColors.MutedTeal
                    )
                }
            }

            Column {
                Text(
                    text = state.businessName.ifBlank { "Xona Business" },
                    color = XonaColors.MutedTeal,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(modifier = Modifier.height(2.dp))
                Text(
                    text = state.simNumber.ifBlank { "SIM ${state.activeSimSlot} সক্রিয়" },
                    color = XonaColors.Ivory,
                    fontSize = 26.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.ExtraBold
                )
                Text(
                    text = "${state.operatorName.ifBlank { "অপারেটর" }} · ${state.deviceModel}",
                    color = XonaColors.MutedTeal,
                    fontSize = 13.sp
                )
            }

            // Battery & Signal mini-strip
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(XonaColors.DarkBg.copy(alpha = 0.7f))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Default.BatteryStd,
                        contentDescription = null,
                        tint = XonaColors.Marigold,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = if (state.batteryLevel >= 0) "ব্যাটারি ${state.batteryLevel}%" else "ব্যাটারি —",
                        color = XonaColors.Ivory,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(XonaColors.DarkBg.copy(alpha = 0.7f))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Default.SignalCellularAlt,
                        contentDescription = null,
                        tint = XonaColors.Emerald,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = "সিগন্যাল: ${signalLabelBangla(state.signalLevel)}",
                        color = XonaColors.Ivory,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            Text(
                text = statusSub,
                color = XonaColors.MutedTeal,
                fontSize = 12.sp
            )

            // Giant Thumb-Friendly Pause / Resume Switch
            Button(
                onClick = onTogglePause,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(56.dp),
                shape = RoundedCornerShape(50),
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (state.paused) XonaColors.Emerald else XonaColors.Marigold,
                    contentColor = XonaColors.DarkBg
                )
            ) {
                Icon(
                    imageVector = if (state.paused) Icons.Default.PlayArrow else Icons.Default.Pause,
                    contentDescription = null
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = if (state.paused) "গেটওয়ে পুনরায় চালু করুন" else "সাময়িক বিরতি দিন (Pause)",
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 15.sp
                )
            }
        }

        // Permission / Battery Health Alert Strip (only if something needs attention)
        if (missingCorePermissionsCount > 0 || batteryOptimized) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(XonaColors.Coral.copy(alpha = 0.14f))
                    .border(1.dp, XonaColors.Coral.copy(alpha = 0.45f), RoundedCornerShape(18.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.Default.Warning,
                        contentDescription = null,
                        tint = XonaColors.Coral,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "ব্যাকগ্রাউন্ডে স্থির রাখতে করণীয়",
                        color = XonaColors.Ivory,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp
                    )
                }
                if (missingCorePermissionsCount > 0) {
                    Text(
                        text = "• $missingCorePermissionsCount টি প্রয়োজনীয় অনুমতি বাকি আছে — অনুমতি ট্যাব থেকে চালু করুন।",
                        color = XonaColors.MutedTeal,
                        fontSize = 12.sp
                    )
                }
                if (batteryOptimized) {
                    Text(
                        text = "• ব্যাটারি অপটিমাইজেশন বন্ধ করা হয়নি — Android ফোন ব্যাকগ্রাউন্ডে অ্যাপটি ঘুম পাড়িয়ে দিতে পারে।",
                        color = XonaColors.MutedTeal,
                        fontSize = 12.sp
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (missingCorePermissionsCount > 0) {
                        Button(
                            onClick = onOpenPermissions,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaColors.Marigold,
                                contentColor = XonaColors.DarkBg
                            ),
                            shape = RoundedCornerShape(50)
                        ) {
                            Text("অনুমতি দিন", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    if (batteryOptimized) {
                        Button(
                            onClick = onOpenSettings,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaColors.DeepTeal,
                                contentColor = XonaColors.Ivory
                            ),
                            shape = RoundedCornerShape(50)
                        ) {
                            Text("ব্যাটারি গাইড", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        // 2. TODAY'S CALLS FLOWING RIBBON (Single container, not 3 identical stat cards)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Surface)
                .border(1.dp, XonaColors.Border, RoundedCornerShape(20.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "আজকের কল হিসাব",
                color = XonaColors.MutedTeal,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                RibbonStatItem("আউটগোয়িং", state.todayOutgoing.toString(), XonaColors.Ivory)
                RibbonStatItem("ইনকামিং", state.todayIncoming.toString(), XonaColors.Emerald)
                RibbonStatItem("মিসড কল", state.todayMissed.toString(), XonaColors.Coral)
            }

            // Daily dial safety cap progress
            val limit = state.dailyDialLimit.coerceAtLeast(1)
            val progress = (state.dailyDialCount.toFloat() / limit.toFloat()).coerceIn(0f, 1f)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("দৈনিক অটো-ডায়াল সীমা", color = XonaColors.DimTeal, fontSize = 12.sp)
                    Text(
                        text = "${state.dailyDialCount} / $limit",
                        color = XonaColors.Ivory,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        fontSize = 12.sp
                    )
                }
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(7.dp)
                        .clip(RoundedCornerShape(50)),
                    color = if (progress > 0.9f) XonaColors.Coral else XonaColors.Marigold,
                    trackColor = XonaColors.DarkBg
                )
            }
        }

        // 3. RECENT CALLS & ONE-TAP MISSED CALLBACKS
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Surface)
                .border(1.dp, XonaColors.Border, RoundedCornerShape(20.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "সাম্প্রতিক কল ও এক-ট্যাপ কলব্যাক",
                color = XonaColors.Ivory,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp
            )

            if (state.recentCalls.isEmpty()) {
                Text(
                    text = "আজ এখনো কোনো SIM কল লগ হয়নি। প্যানেল থেকে “SIM থেকে কল” পাঠালে বা ফোনে কল এলে এখানে দেখা যাবে।",
                    color = XonaColors.MutedTeal,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
            } else {
                state.recentCalls.take(8).forEach { call ->
                    RecentCallRow(call = call, onCallback = onOneTapCallback)
                }
            }
        }

        // 4. HONEST AI-CANNOT-TALK-ON-SIM GUIDANCE CARD
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(XonaColors.DeepTeal.copy(alpha = 0.25f))
                .border(1.dp, XonaColors.DeepTeal.copy(alpha = 0.6f), RoundedCornerShape(18.dp))
                .padding(14.dp),
            verticalAlignment = Alignment.Top
        ) {
            Icon(
                imageVector = Icons.Default.Info,
                contentDescription = null,
                tint = XonaColors.Marigold,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = "মনে রাখুন: SIM কলে AI সরাসরি কথা বলতে পারে না — আপনি হ্যান্ডসেটে কথা বলবেন। ফোন নাম্বারে AI ভয়েস চাইলে Xona প্যানেলে 096 নাম্বার যুক্ত করুন অথবা SIM থেকে 096-এ কল ফরওয়ার্ডিং চালু করুন।",
                color = XonaColors.MutedTeal,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
        }
    }
}

@Composable
private fun RibbonStatItem(label: String, value: String, valueColor: Color) {
    Column(horizontalAlignment = Alignment.Start) {
        Text(text = label, color = XonaColors.DimTeal, fontSize = 12.sp)
        Text(
            text = value,
            color = valueColor,
            fontFamily = FontFamily.Monospace,
            fontSize = 24.sp,
            fontWeight = FontWeight.ExtraBold
        )
    }
}

@Composable
private fun RecentCallRow(call: RecentGatewayCall, onCallback: (String) -> Unit) {
    val isMissed = call.status == "missed"
    val timeFmt = SimpleDateFormat("hh:mm a", Locale.US)
    val timeLabel = if (call.timestampMs > 0L) timeFmt.format(Date(call.timestampMs)) else ""

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(XonaColors.DarkBg.copy(alpha = 0.65f))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = if (isMissed) Icons.Default.PhoneMissed else Icons.Default.PhoneInTalk,
                contentDescription = null,
                tint = if (isMissed) XonaColors.Coral else XonaColors.Emerald,
                modifier = Modifier.size(18.dp)
            )
            Spacer(modifier = Modifier.width(10.dp))
            Column {
                Text(
                    text = call.customerName ?: call.phone,
                    color = XonaColors.Ivory,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp
                )
                val statusBn = when (call.status) {
                    "missed" -> "মিসড কল"
                    "completed" -> "সম্পন্ন (${call.durationSeconds}s)"
                    "no-answer" -> "উত্তর মেলেনি"
                    "busy" -> "ব্যস্ত"
                    else -> call.status
                }
                Text(
                    text = "${call.phone} · $statusBn · $timeLabel",
                    color = XonaColors.MutedTeal,
                    fontSize = 11.sp
                )
            }
        }

        IconButton(onClick = { onCallback(call.phone) }) {
            Icon(
                imageVector = Icons.Default.PhoneCallback,
                contentDescription = "কলব্যাক করুন",
                tint = XonaColors.Marigold
            )
        }
    }
}

private fun signalLabelBangla(level: Int): String = when (level) {
    0 -> "নেট নেই"
    1 -> "দুর্বল"
    2 -> "মাঝারি"
    3 -> "ভালো"
    4 -> "চমৎকার"
    else -> "অজানা"
}
