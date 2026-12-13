package com.xona.staffapp.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.BatteryAlert
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.xona.staffapp.BuildConfig
import com.xona.staffapp.data.OfficeSchedulePrefs
import com.xona.staffapp.data.SecureAuthStore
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
fun SettingsScreen(
    session: StaffSession,
    telecomRegistered: Boolean,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val store = remember { SecureAuthStore(context) }

    var ringtoneUri by remember { mutableStateOf(store.getRingtoneUri()) }
    var vibrate by remember { mutableStateOf(store.isVibrationEnabled()) }
    var schedule by remember { mutableStateOf(store.loadSchedule()) }
    var pendingDisclosure by remember { mutableStateOf<Pair<String, PermissionDisclosure>?>(null) }

    val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    val batteryExempt = pm.isIgnoringBatteryOptimizations(context.packageName)

    val hasMic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    val hasNotif = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    val ringtonePickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            @Suppress("DEPRECATION")
            val picked: Uri? = result.data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
            val str = picked?.toString()
            ringtoneUri = str
            store.saveRingtoneUri(str)
        }
    }

    val permLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    val ringtoneTitle = remember(ringtoneUri) {
        runCatching {
            val uri = ringtoneUri?.let { Uri.parse(it) }
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            RingtoneManager.getRingtone(context, uri)?.getTitle(context)
        }.getOrNull() ?: "ডিফল্ট রিংটোন"
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaDarkBg),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        item {
            Text(
                text = "সেটিংস ও ডিভাইস",
                color = XonaIvory,
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold
            )
        }

        // Ringtone & Vibration
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Rounded.MusicNote, contentDescription = null, tint = XonaMarigold)
                        Text("রিংটোন ও ভাইব্রেশন", color = XonaIvory, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("রিংটোন", color = XonaIvory, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Text(ringtoneTitle, color = XonaMuted, fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = {
                                val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
                                    putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_RINGTONE)
                                    putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Xona কল রিংটোন বাছাই করুন")
                                    ringtoneUri?.let {
                                        putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(it))
                                    }
                                }
                                ringtonePickerLauncher.launch(intent)
                            },
                            shape = RoundedCornerShape(20.dp),
                            border = BorderStroke(1.dp, XonaMarigold)
                        ) {
                            Text("পরিবর্তন", color = XonaIvory, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("ভাইব্রেশন", color = XonaIvory, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            Text("ইনকামিং হ্যান্ডঅফ রিংয়ে ফোন ভাইব্রেট করবে", color = XonaMuted, fontSize = 12.sp)
                        }
                        Switch(
                            checked = vibrate,
                            onCheckedChange = {
                                vibrate = it
                                store.setVibrationEnabled(it)
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = XonaDarkBg,
                                checkedTrackColor = XonaMarigold
                            )
                        )
                    }
                }
            }
        }

        // Availability Schedule
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("অফিস সময়সূচি (রাত-বিরাতে রিং বন্ধ)", color = XonaIvory, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                            Text(
                                text = "চালু থাকলে ${schedule.startTime} – ${schedule.endTime} (ঢাকা সময়) এর বাইরে রিং বাজবে না",
                                color = XonaMuted,
                                fontSize = 12.sp
                            )
                        }
                        Switch(
                            checked = schedule.enabled,
                            onCheckedChange = { enabled ->
                                val next = schedule.copy(enabled = enabled)
                                schedule = next
                                store.saveSchedule(next)
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = XonaDarkBg,
                                checkedTrackColor = XonaMarigold
                            )
                        )
                    }
                }
            }
        }

        // Battery Optimization Exemption Guide (critical for Xiaomi/Samsung/Vivo/Oppo reliable ringing)
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = if (batteryExempt) XonaSurface else XonaMarigold.copy(alpha = 0.14f),
                border = BorderStroke(1.dp, if (batteryExempt) XonaBorder else XonaMarigold)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            Icons.Rounded.BatteryAlert,
                            contentDescription = null,
                            tint = if (batteryExempt) XonaEmerald else XonaMarigold
                        )
                        Text(
                            text = if (batteryExempt) "ব্যাটারি অপ্টিমাইজেশন বন্ধ (সঠিক)" else "ব্যাটারি অপ্টিমাইজেশন বন্ধ করুন",
                            color = XonaIvory,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Text(
                        text = "স্ক্রিন লক থাকা অবস্থায় কল রিং যাতে Android বন্ধ না করে দেয়, সেজন্য এই অ্যাপটিকে “Unrestricted / Don't optimize” তালিকায় রাখুন। Xiaomi, Vivo বা Oppo ফোনে Autostart চালু রাখুন।",
                        color = XonaMuted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp
                    )
                    if (!batteryExempt) {
                        Button(
                            onClick = {
                                runCatching {
                                    val intent = Intent(
                                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                        Uri.parse("package:${context.packageName}")
                                    )
                                    context.startActivity(intent)
                                }.onFailure {
                                    context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                                }
                            },
                            shape = RoundedCornerShape(22.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaMarigold,
                                contentColor = XonaDarkBg
                            )
                        ) {
                            Text("ব্যাটারি সেটিংস খুলুন", fontWeight = FontWeight.ExtraBold)
                        }
                    }
                }
            }
        }

        // Permissions & Honest Degraded States
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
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
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(Icons.Rounded.Security, contentDescription = null, tint = XonaMarigold)
                        Text("অনুমতি ও প্রাইভেসি", color = XonaIvory, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }

                    PermissionRow(
                        label = "মাইক্রোফোন (কথা বলার জন্য)",
                        granted = hasMic,
                        deniedNote = "অনুমতি না থাকলে কাস্টমারের সাথে কথা বলা যাবে না",
                        onRequest = {
                            pendingDisclosure = Manifest.permission.RECORD_AUDIO to PermissionDisclosure(
                                titleBn = "মাইক্রোফোন অনুমতি",
                                whyBn = "হ্যান্ডঅফ কল রিসিভ করলে কাস্টমারের সাথে সরাসরি ভয়েস কথা বলার জন্য মাইক্রোফোন প্রয়োজন।",
                                deniedImpactBn = "আপনি কল ধরতে পারবেন না।"
                            )
                        }
                    )

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        PermissionRow(
                            label = "নোটিফিকেশন ও ফুল-স্ক্রিন রিং",
                            granted = hasNotif,
                            deniedNote = "অনুমতি না থাকলে ব্যাকগ্রাউন্ডে ইনকামিং রিং দেখাবে না",
                            onRequest = {
                                pendingDisclosure = Manifest.permission.POST_NOTIFICATIONS to PermissionDisclosure(
                                    titleBn = "কল নোটিফিকেশন অনুমতি",
                                    whyBn = "অ্যাপ ব্যাকগ্রাউন্ডে বা স্ক্রিন লক থাকলেও ইনকামিং হ্যান্ডঅফ কলের ফুল-স্ক্রিন রিং দেখানোর জন্য নোটিফিকেশন অনুমতি জরুরি।",
                                    deniedImpactBn = "স্ক্রিন বন্ধ থাকলে ইনকামিং কল রিং দেখতে পারবেন না।"
                                )
                            }
                        )
                    }

                    Text(
                        text = "প্রাইভেসি নোট: এই অ্যাপ কোনো SMS বা কন্টাক্ট পড়ে না এবং প্যানেল রেকর্ডিং চালু না থাকলে কোনো কল রেকর্ড করে না।",
                        color = XonaMuted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp
                    )
                }
            }
        }

        // Device Info & Logout
        item {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text("ডিভাইস ও অ্যাকাউন্ট তথ্য", color = XonaIvory, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text("মডেল: ${Build.MANUFACTURER} ${Build.MODEL}", color = XonaMuted, fontSize = 12.sp)
                    Text("ইমেইল: ${session.email} · Ext ${session.extension}", color = XonaMuted, fontSize = 12.sp)
                    Text("অ্যাপ ভার্সন: ${BuildConfig.VERSION_NAME} · Telecom: ${if (telecomRegistered) "সক্রিয়" else "নোটিফিকেশন মোড"}", color = XonaMuted, fontSize = 12.sp)
                    Spacer(Modifier.height(8.dp))
                    Button(
                        onClick = onLogout,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(25.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = XonaCoral,
                            contentColor = XonaIvory
                        )
                    ) {
                        Icon(Icons.Rounded.Logout, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text("লগআউট করুন (ডিভাইস বিচ্ছিন্ন হবে)", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }

    pendingDisclosure?.let { (permission, disclosure) ->
        PermissionExplainerDialog(
            disclosure = disclosure,
            onConfirm = {
                pendingDisclosure = null
                permLauncher.launch(permission)
            },
            onDismiss = { pendingDisclosure = null }
        )
    }
}

@Composable
private fun PermissionRow(
    label: String,
    granted: Boolean,
    deniedNote: String,
    onRequest: () -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, color = XonaIvory, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = if (granted) "অনুমতি দেওয়া আছে" else deniedNote,
                color = if (granted) XonaEmerald else XonaCoral,
                fontSize = 11.sp
            )
        }
        if (!granted) {
            OutlinedButton(
                onClick = onRequest,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, XonaMarigold)
            ) {
                Text("চালু করুন", color = XonaIvory, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}
