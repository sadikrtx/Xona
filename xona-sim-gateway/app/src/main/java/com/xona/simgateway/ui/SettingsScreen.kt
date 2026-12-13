package com.xona.simgateway.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BatteryAlert
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DeleteForever
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.SimCard
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.simgateway.data.SimSlotInfo
import com.xona.simgateway.ui.theme.XonaColors

@Composable
fun SettingsScreen(
    sims: List<SimSlotInfo>,
    selectedSubId: Int,
    selectedSlot: Int,
    dailyDialLimit: Int,
    isIgnoringBatteryOpt: Boolean,
    unpairing: Boolean,
    onSelectSim: (SimSlotInfo) -> Unit,
    onChangeDailyLimit: (Int) -> Unit,
    onRequestBatteryExemption: () -> Unit,
    onOpenAppSettings: () -> Unit,
    onConfirmUnpair: () -> Unit
) {
    var showUnpairDialog by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaColors.DarkBg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text(
            text = "গেটওয়ে সেটিংস",
            color = XonaColors.Ivory,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold
        )

        // 1. DUAL-SIM PICKER
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Surface)
                .border(1.dp, XonaColors.Border, RoundedCornerShape(20.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.SimCard, contentDescription = null, tint = XonaColors.Marigold)
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = "কোন SIM দিয়ে কল যাবে (Dual-SIM)",
                    color = XonaColors.Ivory,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
            }

            if (sims.isEmpty()) {
                Text(
                    text = "কোনো সক্রিয় SIM তথ্য পড়া যায়নি। অনুমতি ট্যাব থেকে ফোন অনুমতি (READ_PHONE_STATE) চালু করুন।",
                    color = XonaColors.MutedTeal,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
            } else {
                sims.forEach { sim ->
                    val selected = (selectedSubId >= 0 && sim.subscriptionId == selectedSubId) ||
                        (selectedSubId < 0 && sim.slotIndex == selectedSlot)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (selected) XonaColors.DeepTeal.copy(alpha = 0.35f) else XonaColors.DarkBg)
                            .border(
                                1.dp,
                                if (selected) XonaColors.Marigold else XonaColors.Border,
                                RoundedCornerShape(14.dp)
                            )
                            .clickable { onSelectSim(sim) }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RadioButton(
                            selected = selected,
                            onClick = { onSelectSim(sim) },
                            colors = RadioButtonDefaults.colors(selectedColor = XonaColors.Marigold)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Column {
                            Text(
                                text = "SIM ${sim.slotIndex} · ${sim.carrierName}",
                                color = XonaColors.Ivory,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp
                            )
                            Text(
                                text = sim.phoneNumber ?: "নাম্বার অপারেটর থেকে পড়া যায়নি",
                                color = XonaColors.MutedTeal,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp
                            )
                        }
                    }
                }
            }
        }

        // 2. CONFIGURABLE DAILY DIAL LIMIT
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
                text = "দৈনিক সর্বোচ্চ কল সীমা (সুরক্ষা)",
                color = XonaColors.Ivory,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp
            )
            Text(
                text = "অতিরিক্ত অটো-ডায়াল রোধে প্রতিদিন এই সীমার পর গেটওয়ে নিজে থেকেই নতুন ডায়াল বন্ধ রাখবে।",
                color = XonaColors.MutedTeal,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(50, 150, 300, 500).forEach { preset ->
                    val active = dailyDialLimit == preset
                    Button(
                        onClick = { onChangeDailyLimit(preset) },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (active) XonaColors.Marigold else XonaColors.DarkBg,
                            contentColor = if (active) XonaColors.DarkBg else XonaColors.Ivory
                        )
                    ) {
                        Text(
                            text = preset.toString(),
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.sp
                        )
                    }
                }
            }
        }

        // 3. DEDICATED BANGLA BATTERY OPTIMIZATION EXEMPTION GUIDE
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Surface)
                .border(
                    1.dp,
                    if (isIgnoringBatteryOpt) XonaColors.Emerald.copy(alpha = 0.5f) else XonaColors.Marigold.copy(alpha = 0.5f),
                    RoundedCornerShape(20.dp)
                )
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = if (isIgnoringBatteryOpt) Icons.Default.CheckCircle else Icons.Default.BatteryAlert,
                    contentDescription = null,
                    tint = if (isIgnoringBatteryOpt) XonaColors.Emerald else XonaColors.Marigold,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = if (isIgnoringBatteryOpt) {
                        "ব্যাটারি অপটিমাইজেশন বন্ধ আছে (ভালো)"
                    } else {
                        "ব্যাটারি অপটিমাইজেশন বন্ধ করার গাইড"
                    },
                    color = XonaColors.Ivory,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp
                )
            }

            Text(
                text = "ব্যাকগ্রাউন্ডে ২৪ ঘণ্টা অনলাইন থাকতে এবং রিবুটের পর চালু হতে ফোনের ব্যাটারি সেভার থেকে এই অ্যাপকে বাদ দিন:",
                color = XonaColors.MutedTeal,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )

            Text(
                text = "১. নিচের বাটনে ট্যাপ করে “Allow / অনুমতি দিন” চাপুন।\n" +
                    "২. Xiaomi / Redmi / Poco: Settings → Apps → Xona SIM Gateway → Autostart চালু করুন এবং Battery saver → No restrictions দিন।\n" +
                    "৩. Samsung: Settings → Apps → Xona SIM Gateway → Battery → Unrestricted দিন।\n" +
                    "৪. Oppo / Realme / Vivo: Battery → Background activity ও Auto-launch চালু রাখুন।",
                color = XonaColors.Ivory.copy(alpha = 0.88f),
                fontSize = 12.sp,
                lineHeight = 19.sp
            )

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!isIgnoringBatteryOpt) {
                    Button(
                        onClick = onRequestBatteryExemption,
                        shape = RoundedCornerShape(50),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = XonaColors.Marigold,
                            contentColor = XonaColors.DarkBg
                        )
                    ) {
                        Text("ব্যাটারি ছাড় চালু করুন", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                    }
                }
                OutlinedButton(
                    onClick = onOpenAppSettings,
                    shape = RoundedCornerShape(50)
                ) {
                    Text("অ্যাপ সেটিংস খুলুন", color = XonaColors.Ivory, fontSize = 12.sp)
                }
            }
        }

        // 4. PRIVACY & SAFETY GUARANTEES
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Surface)
                .border(1.dp, XonaColors.Border, RoundedCornerShape(20.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Shield, contentDescription = null, tint = XonaColors.Emerald, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("গোপনীয়তা ও নিরাপত্তা", color = XonaColors.Ivory, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
            Text(
                text = "• শুধু আপনার যুক্ত Xona প্যানেল থেকে আসা বাংলাদেশি নাম্বারেই ডায়াল হয়।\n" +
                    "• কোনো SMS পড়া হয় না, কোনো কনট্যাক্ট আপলোড হয় না, কোনো কল রেকর্ড হয় না।\n" +
                    "• ইনকামিং কল কখনো অটো-রিসিভ হয় না।",
                color = XonaColors.MutedTeal,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
        }

        // 5. UNPAIR FROM PHONE
        Button(
            onClick = { showUnpairDialog = true },
            enabled = !unpairing,
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp),
            shape = RoundedCornerShape(50),
            colors = ButtonDefaults.buttonColors(
                containerColor = XonaColors.Coral,
                contentColor = XonaColors.Ivory
            )
        ) {
            Icon(Icons.Default.DeleteForever, contentDescription = null)
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = if (unpairing) "বিচ্ছিন্ন হচ্ছে..." else "প্যানেল থেকে ফোন আনপেয়ার করুন",
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp
            )
        }

        Spacer(modifier = Modifier.height(12.dp))
    }

    if (showUnpairDialog) {
        AlertDialog(
            onDismissRequest = { showUnpairDialog = false },
            containerColor = XonaColors.Surface,
            titleContentColor = XonaColors.Ivory,
            textContentColor = XonaColors.MutedTeal,
            title = { Text("সংযোগ বিচ্ছিন্ন করবেন?", fontWeight = FontWeight.Bold) },
            text = {
                Text("আনপেয়ার করলে প্যানেল থেকে SIM কল এবং মিসড কল সিঙ্ক বন্ধ হয়ে যাবে। পরে আবার নতুন কোড দিয়ে যুক্ত করতে পারবেন।")
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showUnpairDialog = false
                        onConfirmUnpair()
                    }
                ) {
                    Text("আনপেয়ার করুন", color = XonaColors.Coral, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showUnpairDialog = false }) {
                    Text("বাতিল", color = XonaColors.MutedTeal)
                }
            }
        )
    }
}
