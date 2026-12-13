package com.xona.staffapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CallMissed
import androidx.compose.material.icons.rounded.CallReceived
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.staffapp.data.MyCallHistoryEntry
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaCoral
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaEmerald
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaSurface

@Composable
fun HistoryScreen(
    entries: List<MyCallHistoryEntry>
) {
    val answeredCount = entries.count { it.status != "missed" && it.answeredByOtherName == null }
    val missedWhileAvailCount = entries.count { it.missedWhileAvailable }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaDarkBg),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = "আজকের কল ইতিহাস",
                    color = XonaIvory,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "ধরা কল: ${StaffDomainLogic.toBanglaDigits(answeredCount.toString())} · উপলব্ধ অবস্থায় মিস: ${StaffDomainLogic.toBanglaDigits(missedWhileAvailCount.toString())}",
                    color = XonaMuted,
                    fontSize = 13.sp
                )
            }
        }

        if (missedWhileAvailCount > 0) {
            item {
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = XonaCoral.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, XonaCoral.copy(alpha = 0.55f))
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(Icons.Rounded.WarningAmber, contentDescription = null, tint = XonaCoral)
                        Text(
                            text = "আজ আপনি উপলব্ধ থাকা অবস্থায় ${StaffDomainLogic.toBanglaDigits(missedWhileAvailCount.toString())}টি রিং ধরা হয়নি — কলব্যাক ট্যাব ও ব্যাটারি অপ্টিমাইজেশন যাচাই করুন।",
                            color = XonaIvory,
                            fontSize = 13.sp,
                            lineHeight = 19.sp
                        )
                    }
                }
            }
        }

        if (entries.isEmpty()) {
            item {
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = XonaSurface,
                    border = BorderStroke(1.dp, XonaBorder)
                ) {
                    Text(
                        text = "আজ এখনো আপনার কোনো হ্যান্ডঅফ কল রেকর্ড হয়নি।",
                        color = XonaMuted,
                        fontSize = 14.sp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(22.dp)
                    )
                }
            }
        } else {
            items(entries, key = { it.id }) { item ->
                val isMissed = item.status == "missed"
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaSurface,
                    border = BorderStroke(
                        1.dp,
                        if (item.missedWhileAvailable) XonaCoral.copy(alpha = 0.55f) else XonaBorder
                    )
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.weight(1f)
                            ) {
                                Icon(
                                    imageVector = if (isMissed) Icons.Rounded.CallMissed else Icons.Rounded.CallReceived,
                                    contentDescription = null,
                                    tint = if (isMissed) XonaCoral else XonaEmerald,
                                    modifier = Modifier.size(18.dp)
                                )
                                Column {
                                    Text(
                                        text = item.customerName,
                                        color = XonaIvory,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                    if (!item.customerPhone.isNullOrBlank()) {
                                        Text(
                                            text = item.customerPhone,
                                            color = XonaMarigold,
                                            fontSize = 12.sp
                                        )
                                    }
                                }
                            }

                            Text(
                                text = StaffDomainLogic.formatAgeingBangla(item.createdAtMs),
                                color = XonaMuted,
                                fontSize = 11.sp
                            )
                        }

                        Text(
                            text = when {
                                item.missedWhileAvailable -> "মিসড রিং (আপনি উপলব্ধ ছিলেন)"
                                isMissed -> "মিসড কল"
                                !item.answeredByOtherName.isNullOrBlank() -> "কলটি ${item.answeredByOtherName} ধরেছেন"
                                else -> "আপনি কলটি ধরেছেন · ${StaffDomainLogic.formatDurationDigits(item.durationSeconds)}"
                            },
                            color = if (item.missedWhileAvailable) XonaCoral else XonaMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )

                        if (!item.summary.isNullOrBlank()) {
                            Text(
                                text = item.summary,
                                color = XonaIvory.copy(alpha = 0.85f),
                                fontSize = 12.sp,
                                lineHeight = 18.sp
                            )
                        }
                    }
                }
            }
        }
    }
}
