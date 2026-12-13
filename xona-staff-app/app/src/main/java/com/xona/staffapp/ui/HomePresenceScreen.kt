package com.xona.staffapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.PhoneForwarded
import androidx.compose.material.icons.rounded.RecordVoiceOver
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.staffapp.data.LiveAiCall
import com.xona.staffapp.data.RingGroupPeer
import com.xona.staffapp.data.StaffAvailability
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.data.StaffSession
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaCoral
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaEmerald
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaSurface
import com.xona.staffapp.ui.theme.XonaTeal

@Composable
fun HomePresenceScreen(
    session: StaffSession,
    peers: List<RingGroupPeer>,
    liveAiCalls: List<LiveAiCall>,
    missedRingAlert: Triple<String, String, Long>?,
    lostToBanner: String?,
    statusToast: String?,
    takingOverCallId: String?,
    onSelectAvailability: (StaffAvailability) -> Unit,
    onTakeoverAiCall: (LiveAiCall) -> Unit,
    onDismissMissedAlert: () -> Unit,
    onDismissLostBanner: () -> Unit
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaDarkBg),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Identity & Extension Header
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = session.businessName,
                        color = XonaMarigold,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = session.name,
                        color = XonaIvory,
                        fontSize = 24.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = if (session.ringGroup) "রিং গ্রুপে যুক্ত · লাইভ সিঙ্ক চালু" else "রিং গ্রুপের বাইরে",
                        color = XonaMuted,
                        fontSize = 12.sp
                    )
                }

                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = XonaMarigold
                ) {
                    Text(
                        text = "Ext ${session.extension}",
                        color = XonaDarkBg,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                    )
                }
            }
        }

        // Lost-to-another-staff feedback banner
        if (!lostToBanner.isNullOrBlank()) {
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = XonaTeal.copy(alpha = 0.35f),
                    border = BorderStroke(1.dp, XonaMarigold.copy(alpha = 0.6f))
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = lostToBanner,
                            color = XonaIvory,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = onDismissLostBanner) {
                            Text("ঠিক আছে", color = XonaMarigold, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        // Prominent Missed-Ring Alert if staff was available when ring arrived
        if (missedRingAlert != null) {
            item {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaCoral.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, XonaCoral.copy(alpha = 0.55f))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = XonaCoral)
                            Text(
                                text = "আপনি উপলব্ধ থাকা অবস্থায় একটি কল মিস হয়েছে",
                                color = XonaIvory,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        Text(
                            text = "${missedRingAlert.second} · ${StaffDomainLogic.formatAgeingBangla(missedRingAlert.third)}",
                            color = XonaMuted,
                            fontSize = 12.sp
                        )
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            TextButton(onClick = onDismissMissedAlert) {
                                Text("বুঝেছি", color = XonaMarigold, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }

        if (!statusToast.isNullOrBlank()) {
            item {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = XonaEmerald.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, XonaEmerald.copy(alpha = 0.45f))
                ) {
                    Text(
                        text = statusToast,
                        color = XonaIvory,
                        fontSize = 13.sp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp)
                    )
                }
            }
        }

        // 3-Way Availability Control Deck
        item {
            Surface(
                shape = RoundedCornerShape(24.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "আপনার বর্তমান অবস্থা",
                            color = XonaIvory,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "প্যানেলের সাথে লাইভ সিঙ্ক",
                            color = XonaMuted,
                            fontSize = 11.sp
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        AvailabilityChip(
                            label = "উপলব্ধ",
                            dotColor = XonaEmerald,
                            selected = session.availability == StaffAvailability.AVAILABLE,
                            modifier = Modifier.weight(1f),
                            onClick = { onSelectAvailability(StaffAvailability.AVAILABLE) }
                        )
                        AvailabilityChip(
                            label = "ব্যস্ত",
                            dotColor = XonaMarigold,
                            selected = session.availability == StaffAvailability.BUSY,
                            modifier = Modifier.weight(1f),
                            onClick = { onSelectAvailability(StaffAvailability.BUSY) }
                        )
                        AvailabilityChip(
                            label = "অফ-ডিউটি",
                            dotColor = Color(0xFF7D928C),
                            selected = session.availability == StaffAvailability.AWAY,
                            modifier = Modifier.weight(1f),
                            onClick = { onSelectAvailability(StaffAvailability.AWAY) }
                        )
                    }

                    Text(
                        text = when (session.availability) {
                            StaffAvailability.AVAILABLE -> "AI কল ট্রান্সফার করলে আপনার ফোনে সাথে সাথে রিং বাজবে।"
                            StaffAvailability.BUSY -> "ব্যস্ত থাকায় নতুন রিং আসবে না — অন্য উপলব্ধ স্টাফ রিং পাবেন।"
                            StaffAvailability.AWAY -> "অফ-ডিউটি চালু — আপনার ফোনে কোনো কল রিং হবে না।"
                        },
                        color = XonaMuted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp
                    )
                }
            }
        }

        // Ring Group Live Presence Strip
        item {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Icon(Icons.Rounded.NotificationsActive, contentDescription = null, tint = XonaMarigold, modifier = Modifier.size(18.dp))
                    Text(
                        text = "রিং গ্রুপ (${StaffDomainLogic.toBanglaDigits(peers.size.toString())})",
                        color = XonaIvory,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold
                    )
                }

                if (peers.isEmpty()) {
                    Text(
                        text = "রিং গ্রুপের তথ্য লোড হচ্ছে…",
                        color = XonaMuted,
                        fontSize = 13.sp
                    )
                } else {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        peers.forEach { peer ->
                            val dot = when {
                                !peer.online -> Color(0xFF7D928C)
                                peer.availability == StaffAvailability.AVAILABLE -> XonaEmerald
                                peer.availability == StaffAvailability.BUSY -> XonaMarigold
                                else -> Color(0xFF7D928C)
                            }
                            Surface(
                                shape = RoundedCornerShape(18.dp),
                                color = XonaSurface,
                                border = BorderStroke(1.dp, XonaBorder)
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .background(dot, CircleShape)
                                    )
                                    Column {
                                        Text(peer.name, color = XonaIvory, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                        Text(
                                            text = "Ext ${peer.extension} · ${if (peer.online) peer.availability.labelBn else "অফলাইন"}",
                                            color = XonaMuted,
                                            fontSize = 11.sp
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Live AI Calls — Takeover Queue
        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(Icons.Rounded.RecordVoiceOver, contentDescription = null, tint = XonaEmerald, modifier = Modifier.size(18.dp))
                Text(
                    text = "চলমান AI কল (লাইভ টেকওভার)",
                    color = XonaIvory,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        if (liveAiCalls.isEmpty()) {
            item {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaSurface.copy(alpha = 0.65f),
                    border = BorderStroke(1.dp, XonaBorder)
                ) {
                    Text(
                        text = "এই মুহূর্তে কোনো লাইভ AI কল চলছে না। কাস্টমার AI-এর সাথে কথা বলার সময় এখানে কলটি দেখাবে এবং চাইলে আপনি সরাসরি টেকওভার করতে পারবেন।",
                        color = XonaMuted,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp)
                    )
                }
            }
        } else {
            items(liveAiCalls, key = { it.callId }) { aiCall ->
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaSurface,
                    border = BorderStroke(1.dp, XonaEmerald.copy(alpha = 0.45f))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(aiCall.customerName, color = XonaIvory, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                                if (!aiCall.customerPhone.isNullOrBlank()) {
                                    Text(aiCall.customerPhone, color = XonaMarigold, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            Text(
                                text = StaffDomainLogic.formatAgeingBangla(aiCall.startedAtMs),
                                color = XonaMuted,
                                fontSize = 11.sp
                            )
                        }

                        Text(
                            text = aiCall.summary,
                            color = XonaIvory.copy(alpha = 0.9f),
                            fontSize = 13.sp,
                            lineHeight = 19.sp
                        )

                        Button(
                            enabled = takingOverCallId == null,
                            onClick = { onTakeoverAiCall(aiCall) },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                            shape = RoundedCornerShape(24.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaMarigold,
                                contentColor = XonaDarkBg
                            )
                        ) {
                            Icon(Icons.Rounded.PhoneForwarded, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.size(8.dp))
                            Text(
                                text = if (takingOverCallId == aiCall.callId) "টেকওভার হচ্ছে…" else "কলটি নিন (AI বিদায় নেবে)",
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AvailabilityChip(
    label: String,
    dotColor: Color,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        modifier = modifier.height(48.dp),
        shape = RoundedCornerShape(16.dp),
        color = if (selected) XonaTeal else XonaDarkBg,
        border = BorderStroke(1.dp, if (selected) XonaMarigold else XonaBorder)
    ) {
        Row(
            modifier = Modifier.fillMaxSize(),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .background(dotColor, CircleShape)
            )
            Spacer(Modifier.size(6.dp))
            Text(
                text = label,
                color = if (selected) XonaIvory else XonaMuted,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}
