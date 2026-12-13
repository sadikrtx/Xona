package com.xona.staffapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CallEnd
import androidx.compose.material.icons.rounded.Dialpad
import androidx.compose.material.icons.rounded.Mic
import androidx.compose.material.icons.rounded.MicOff
import androidx.compose.material.icons.rounded.PhoneCallback
import androidx.compose.material.icons.rounded.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.staffapp.data.IncomingHandoffCall
import com.xona.staffapp.data.StaffDomainLogic
import com.xona.staffapp.data.VoiceConnectionState
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaCoral
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaEmerald
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaSurface
import com.xona.staffapp.ui.theme.XonaTeal
import kotlinx.coroutines.delay

@Composable
fun ActiveCallScreen(
    call: IncomingHandoffCall,
    voiceState: VoiceConnectionState,
    micMuted: Boolean,
    speakerOn: Boolean,
    recordingEnabled: Boolean,
    fallbackTicketCreated: Boolean,
    onToggleMute: () -> Unit,
    onToggleSpeaker: () -> Unit,
    onSendDtmf: (Char) -> Unit,
    onCreateFallbackTicket: () -> Unit,
    onEndCall: (Int) -> Unit
) {
    var elapsedSec by remember(call.callId) { mutableIntStateOf(0) }
    var dtmfOpen by remember { mutableStateOf(false) }
    var dtmfHistory by remember { mutableStateOf("") }

    LaunchedEffect(call.callId) {
        val start = call.answeredAtMs ?: System.currentTimeMillis()
        while (true) {
            elapsedSec = (((System.currentTimeMillis() - start) / 1000L).toInt()).coerceAtLeast(0)
            delay(1000L)
        }
    }

    val stateAccent = when (voiceState) {
        VoiceConnectionState.CONNECTED, VoiceConnectionState.TEST_MODE -> XonaEmerald
        VoiceConnectionState.RECONNECTING -> XonaMarigold
        VoiceConnectionState.FAILED -> XonaCoral
        else -> XonaTeal
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(stateAccent.copy(alpha = 0.24f), XonaDarkBg, XonaDarkBg)
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 20.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            // Top bar: voice state + timer
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = stateAccent.copy(alpha = 0.18f),
                    border = BorderStroke(1.dp, stateAccent.copy(alpha = 0.5f))
                ) {
                    Text(
                        text = voiceState.labelBn,
                        color = XonaIvory,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                    )
                }

                Text(
                    text = StaffDomainLogic.formatDurationDigits(elapsedSec),
                    color = XonaIvory,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.ExtraBold
                )
            }

            // Middle: Pinned AI Summary + Caller Info + Honest Reconnect/Fallback banner
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = XonaSurface,
                    border = BorderStroke(1.dp, XonaMarigold.copy(alpha = 0.45f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Text(
                            text = "পিন করা AI সারাংশ",
                            color = XonaMarigold,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            text = call.summary,
                            color = XonaIvory,
                            fontSize = 14.sp,
                            lineHeight = 20.sp
                        )
                        if (!call.reason.isNullOrBlank()) {
                            Text(
                                text = "কারণ: ${call.reason}",
                                color = XonaMuted,
                                fontSize = 12.sp
                            )
                        }
                    }
                }

                Text(
                    text = call.customerName,
                    color = XonaIvory,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
                if (!call.customerPhone.isNullOrBlank()) {
                    Text(
                        text = call.customerPhone,
                        color = XonaMarigold,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                // Honest recording disclosure
                Text(
                    text = if (recordingEnabled) {
                        "প্যানেল রেকর্ডিং চালু আছে — কাস্টমারকে পূর্বেই জানানো হয়েছে"
                    } else {
                        "এই কলটি রেকর্ড করা হচ্ছে না"
                    },
                    color = XonaMuted,
                    fontSize = 11.sp
                )

                // Honest network drop & automatic callback ticket fallback
                if (voiceState == VoiceConnectionState.RECONNECTING || voiceState == VoiceConnectionState.FAILED) {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = XonaCoral.copy(alpha = 0.16f),
                        border = BorderStroke(1.dp, XonaCoral.copy(alpha = 0.5f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = if (voiceState == VoiceConnectionState.RECONNECTING) {
                                    "নেটওয়ার্ক সংযোগ দুর্বল — অডিও পুনরায় যুক্ত করার চেষ্টা চলছে।"
                                } else {
                                    "ভয়েস সংযোগ বিচ্ছিন্ন হয়েছে। কাস্টমারের জন্য কলব্যাক টিকেট তৈরি করুন।"
                                },
                                color = XonaIvory,
                                fontSize = 13.sp,
                                lineHeight = 18.sp
                            )
                            if (!call.customerPhone.isNullOrBlank() && !fallbackTicketCreated) {
                                OutlinedButton(
                                    onClick = onCreateFallbackTicket,
                                    shape = RoundedCornerShape(20.dp),
                                    border = BorderStroke(1.dp, XonaMarigold)
                                ) {
                                    Icon(Icons.Rounded.PhoneCallback, contentDescription = null, tint = XonaMarigold, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.size(6.dp))
                                    Text("কলব্যাক টিকেট সংরক্ষণ করুন", color = XonaIvory, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                }
                            } else if (fallbackTicketCreated) {
                                Text(
                                    text = "কলব্যাক টিকেট স্বয়ংক্রিয়ভাবে সংরক্ষণ হয়েছে।",
                                    color = XonaEmerald,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }

                // Optional DTMF Keypad
                if (dtmfOpen) {
                    Surface(
                        shape = RoundedCornerShape(20.dp),
                        color = XonaSurface,
                        border = BorderStroke(1.dp, XonaBorder),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally
                        ) {
                            if (dtmfHistory.isNotEmpty()) {
                                Text(dtmfHistory, color = XonaMarigold, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                            }
                            val rows = listOf(
                                listOf('1', '2', '3'),
                                listOf('4', '5', '6'),
                                listOf('7', '8', '9'),
                                listOf('*', '0', '#')
                            )
                            rows.forEach { row ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceEvenly
                                ) {
                                    row.forEach { ch ->
                                        Surface(
                                            onClick = {
                                                dtmfHistory = (dtmfHistory + ch).takeLast(18)
                                                onSendDtmf(ch)
                                            },
                                            shape = CircleShape,
                                            color = XonaDarkBg,
                                            border = BorderStroke(1.dp, XonaBorder),
                                            modifier = Modifier.size(52.dp)
                                        ) {
                                            Box(contentAlignment = Alignment.Center) {
                                                Text(ch.toString(), color = XonaIvory, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Bottom Thumb-Zone Controls: Mute, Speaker, DTMF + End Call
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly
                ) {
                    CallToggleCircle(
                        icon = if (micMuted) Icons.Rounded.MicOff else Icons.Rounded.Mic,
                        label = if (micMuted) "মিউট আছে" else "মিউট",
                        active = micMuted,
                        onClick = onToggleMute
                    )
                    CallToggleCircle(
                        icon = Icons.Rounded.VolumeUp,
                        label = if (speakerOn) "স্পিকার চালু" else "স্পিকার",
                        active = speakerOn,
                        onClick = onToggleSpeaker
                    )
                    CallToggleCircle(
                        icon = Icons.Rounded.Dialpad,
                        label = "কীপ্যাড",
                        active = dtmfOpen,
                        onClick = { dtmfOpen = !dtmfOpen }
                    )
                }

                Button(
                    onClick = { onEndCall(elapsedSec) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(58.dp),
                    shape = RoundedCornerShape(29.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaCoral,
                        contentColor = XonaIvory
                    )
                ) {
                    Icon(Icons.Rounded.CallEnd, contentDescription = null)
                    Spacer(Modifier.size(8.dp))
                    Text("কল শেষ করুন", fontSize = 16.sp, fontWeight = FontWeight.ExtraBold)
                }
            }
        }
    }
}

@Composable
private fun CallToggleCircle(
    icon: ImageVector,
    label: String,
    active: Boolean,
    onClick: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Surface(
            onClick = onClick,
            shape = CircleShape,
            color = if (active) XonaMarigold else XonaSurface,
            border = BorderStroke(1.dp, if (active) XonaMarigold else XonaBorder),
            modifier = Modifier.size(62.dp)
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    imageVector = icon,
                    contentDescription = label,
                    tint = if (active) XonaDarkBg else XonaIvory,
                    modifier = Modifier.size(26.dp)
                )
            }
        }
        Text(
            text = label,
            color = if (active) XonaMarigold else XonaMuted,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold
        )
    }
}
