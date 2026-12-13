package com.xona.staffapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.PhoneCallback
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.xona.staffapp.data.CallbackChannel
import com.xona.staffapp.data.CallbackTicket
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaEmerald
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaSurface

@Composable
fun CallbacksScreen(
    callbacks: List<CallbackTicket>,
    activeChannel: CallbackChannel,
    actionFeedback: String?,
    onOneTapCallback: (CallbackTicket) -> Unit,
    onMarkDone: (CallbackTicket, String) -> Unit
) {
    var completingTicket by remember { mutableStateOf<CallbackTicket?>(null) }
    var outcomeNote by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaDarkBg),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = "কলব্যাক কিউ",
                    color = XonaIvory,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "পেন্ডিং: ${StaffDomainLogic.toBanglaDigits(callbacks.size.toString())}টি · সক্রিয় কল চ্যানেল: ${activeChannel.labelBn}",
                    color = XonaMuted,
                    fontSize = 13.sp
                )
            }
        }

        if (!actionFeedback.isNullOrBlank()) {
            item {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = XonaEmerald.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, XonaEmerald.copy(alpha = 0.45f))
                ) {
                    Text(
                        text = actionFeedback,
                        color = XonaIvory,
                        fontSize = 13.sp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp)
                    )
                }
            }
        }

        if (callbacks.isEmpty()) {
            item {
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = XonaSurface,
                    border = BorderStroke(1.dp, XonaBorder)
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = "কোনো পেন্ডিং কলব্যাক নেই",
                            color = XonaIvory,
                            fontSize = 17.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = "কেউ কল মিস করলে বা অফিস সময়ের বাইরে AI টিকেট তৈরি করলে সাথে সাথে এখানে সময়সহ দেখাবে।",
                            color = XonaMuted,
                            fontSize = 13.sp,
                            lineHeight = 19.sp
                        )
                    }
                }
            }
        } else {
            items(callbacks, key = { "${it.sourceCollection}_${it.id}" }) { ticket ->
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = XonaSurface,
                    border = BorderStroke(1.dp, XonaBorder)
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
                            verticalAlignment = Alignment.Top
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = ticket.customerName?.takeIf { it.isNotBlank() } ?: "কাস্টমার",
                                    color = XonaIvory,
                                    fontSize = 16.sp,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = ticket.customerPhone,
                                    color = XonaMarigold,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }

                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp)
                            ) {
                                Icon(Icons.Rounded.Schedule, contentDescription = null, tint = XonaMarigold, modifier = Modifier.size(14.dp))
                                Text(
                                    text = StaffDomainLogic.formatAgeingBangla(ticket.createdAtMs),
                                    color = XonaMarigold,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }

                        val detailText = ticket.summary ?: ticket.reason
                        if (!detailText.isNullOrBlank()) {
                            Text(
                                text = detailText,
                                color = XonaIvory.copy(alpha = 0.88f),
                                fontSize = 13.sp,
                                lineHeight = 19.sp
                            )
                        }

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Button(
                                onClick = { onOneTapCallback(ticket) },
                                modifier = Modifier
                                    .weight(1.2f)
                                    .height(48.dp),
                                shape = RoundedCornerShape(24.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = XonaMarigold,
                                    contentColor = XonaDarkBg
                                )
                            ) {
                                Icon(Icons.Rounded.PhoneCallback, contentDescription = null, modifier = Modifier.size(17.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("কল ব্যাক", fontWeight = FontWeight.ExtraBold)
                            }

                            OutlinedButton(
                                onClick = {
                                    outcomeNote = ""
                                    completingTicket = ticket
                                },
                                modifier = Modifier
                                    .weight(1f)
                                    .height(48.dp),
                                shape = RoundedCornerShape(24.dp),
                                border = BorderStroke(1.dp, XonaEmerald.copy(alpha = 0.65f))
                            ) {
                                Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = XonaEmerald, modifier = Modifier.size(17.dp))
                                Spacer(Modifier.size(6.dp))
                                Text("সম্পন্ন", color = XonaIvory, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
    }

    completingTicket?.let { ticket ->
        Dialog(onDismissRequest = { completingTicket = null }) {
            Surface(
                shape = RoundedCornerShape(24.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = "কলব্যাক সম্পন্ন নোট",
                        color = XonaIvory,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.Bold
                    )
                    Text(
                        text = "${ticket.customerName ?: "কাস্টমার"} (${ticket.customerPhone})",
                        color = XonaMarigold,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    OutlinedTextField(
                        value = outcomeNote,
                        onValueChange = { outcomeNote = it.take(360) },
                        label = { Text("ফলাফল নোট (ঐচ্ছিক)", color = XonaMuted) },
                        placeholder = { Text("যেমন: অর্ডার কনফার্ম হয়েছে / পরে কল দিতে বলেছেন", color = XonaMuted) },
                        minLines = 2,
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth(),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = XonaMarigold,
                            unfocusedBorderColor = XonaBorder,
                            focusedTextColor = XonaIvory,
                            unfocusedTextColor = XonaIvory
                        )
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = { completingTicket = null },
                            modifier = Modifier
                                .weight(1f)
                                .height(46.dp),
                            shape = RoundedCornerShape(23.dp),
                            border = BorderStroke(1.dp, XonaBorder)
                        ) {
                            Text("বাতিল", color = XonaMuted)
                        }
                        Button(
                            onClick = {
                                val target = ticket
                                completingTicket = null
                                onMarkDone(target, outcomeNote)
                            },
                            modifier = Modifier
                                .weight(1.2f)
                                .height(46.dp),
                            shape = RoundedCornerShape(23.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaEmerald,
                                contentColor = XonaDarkBg
                            )
                        ) {
                            Text("সম্পন্ন চিহ্নিত করুন", fontWeight = FontWeight.ExtraBold)
                        }
                    }
                }
            }
        }
    }
}
