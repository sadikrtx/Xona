package com.xona.staffapp.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.QrCodeScanner
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.xona.staffapp.data.DeepLinkPayload
import com.xona.staffapp.data.FirebaseAuthRestClient
import com.xona.staffapp.data.FirestoreStaffClient
import com.xona.staffapp.data.PublicInvitePreview
import com.xona.staffapp.data.SecureAuthStore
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
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(
    initialDeepLink: DeepLinkPayload?,
    revokedBanner: String?,
    onSignedIn: (StaffSession) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember { SecureAuthStore(context) }
    val authClient = remember { FirebaseAuthRestClient() }
    val firestore = remember { FirestoreStaffClient() }

    var tab by remember { mutableStateOf(if (initialDeepLink?.mode == "invite") 1 else 0) }
    var email by remember { mutableStateOf(initialDeepLink?.email.orEmpty()) }
    var password by remember { mutableStateOf("") }
    var showPassword by remember { mutableStateOf(false) }

    var inviteInput by remember { mutableStateOf(initialDeepLink?.inviteToken.orEmpty()) }
    var invitePreview by remember { mutableStateOf<PublicInvitePreview?>(null) }
    var invitePassword by remember { mutableStateOf("") }

    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(revokedBanner) }
    var showQrScanner by remember { mutableStateOf(false) }
    var showCameraDisclosure by remember { mutableStateOf(false) }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            showQrScanner = true
        } else {
            errorMsg = "ক্যামেরার অনুমতি মেলেনি — আপনি চাইলে আমন্ত্রণ লিংক পেস্ট করে বা ইমেইল দিয়ে লগইন করতে পারবেন।"
        }
    }

    fun lookupInvite(raw: String) {
        val parsed = StaffDomainLogic.parseDeepLinkOrQr(raw)
        if (parsed?.mode == "login") {
            tab = 0
            if (!parsed.email.isNullOrBlank()) email = parsed.email
            errorMsg = null
            return
        }
        val token = parsed?.inviteToken ?: raw.trim()
        if (token.length < 16) {
            errorMsg = "সঠিক আমন্ত্রণ লিংক বা QR কোড দিন"
            return
        }
        scope.launch {
            loading = true
            errorMsg = null
            val res = firestore.fetchPublicInvite(token)
            loading = false
            res.onSuccess { preview ->
                if (preview.status != "pending") {
                    errorMsg = "এই আমন্ত্রণটি ইতিমধ্যেই ব্যবহৃত বা বাতিল করা হয়েছে — ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।"
                    tab = 0
                    email = preview.inviteeEmail
                } else {
                    invitePreview = preview
                    inviteInput = token
                }
            }.onFailure { err ->
                errorMsg = err.message ?: "আমন্ত্রণ যাচাই করা যায়নি"
            }
        }
    }

    LaunchedEffect(initialDeepLink) {
        if (initialDeepLink?.mode == "invite" && !initialDeepLink.inviteToken.isNullOrBlank()) {
            tab = 1
            lookupInvite(initialDeepLink.inviteToken)
        } else if (initialDeepLink?.mode == "login" && !initialDeepLink.email.isNullOrBlank()) {
            tab = 0
            email = initialDeepLink.email
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(XonaTeal.copy(alpha = 0.34f), XonaDarkBg, XonaDarkBg)
                )
            )
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 22.dp, vertical = 32.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Spacer(Modifier.height(10.dp))

            // Brand Header with Marigold X
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = buildAnnotatedString {
                        withStyle(SpanStyle(color = XonaMarigold, fontWeight = FontWeight.ExtraBold)) {
                            append("X")
                        }
                        withStyle(SpanStyle(color = XonaIvory, fontWeight = FontWeight.Bold)) {
                            append("ona")
                        }
                        withStyle(SpanStyle(color = XonaMuted, fontWeight = FontWeight.Medium, fontSize = 15.sp)) {
                            append("  Staff")
                        }
                    },
                    fontSize = 34.sp
                )
                Text(
                    text = "কাস্টমারের হ্যান্ডঅফ কল সরাসরি ফোনে ধরুন",
                    color = XonaMuted,
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            }

            if (!errorMsg.isNullOrBlank()) {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = XonaCoral.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, XonaCoral.copy(alpha = 0.45f))
                ) {
                    Text(
                        text = errorMsg.orEmpty(),
                        color = XonaIvory,
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        modifier = Modifier.padding(14.dp)
                    )
                }
            }

            // Two-mode switcher: Account Login vs Invite / QR
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                ModeSegmentButton(
                    label = "অ্যাকাউন্ট লগইন",
                    selected = tab == 0,
                    modifier = Modifier.weight(1f),
                    onClick = { tab = 0; errorMsg = null }
                )
                ModeSegmentButton(
                    label = "আমন্ত্রণ / QR",
                    selected = tab == 1,
                    modifier = Modifier.weight(1f),
                    onClick = { tab = 1; errorMsg = null }
                )
            }

            // QR quick trigger
            OutlinedButton(
                onClick = {
                    val granted = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (granted) {
                        showQrScanner = true
                    } else {
                        showCameraDisclosure = true
                    }
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(50.dp),
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, XonaMarigold.copy(alpha = 0.55f))
            ) {
                Icon(Icons.Rounded.QrCodeScanner, contentDescription = null, tint = XonaMarigold)
                Spacer(Modifier.size(8.dp))
                Text("ওয়েব প্যানেলের QR কোড স্ক্যান করুন", color = XonaIvory, fontWeight = FontWeight.SemiBold)
            }

            Surface(
                shape = RoundedCornerShape(24.dp),
                color = XonaSurface,
                border = BorderStroke(1.dp, XonaBorder)
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp)
                ) {
                    if (tab == 0) {
                        Text(
                            text = "স্টাফ ইমেইল ও পাসওয়ার্ড",
                            color = XonaIvory,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold
                        )
                        OutlinedTextField(
                            value = email,
                            onValueChange = { email = it },
                            label = { Text("ইমেইল", color = XonaMuted) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                            modifier = Modifier.fillMaxWidth(),
                            colors = xonaFieldColors()
                        )
                        OutlinedTextField(
                            value = password,
                            onValueChange = { password = it },
                            label = { Text("পাসওয়ার্ড", color = XonaMuted) },
                            singleLine = true,
                            visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                            trailingIcon = {
                                IconButton(onClick = { showPassword = !showPassword }) {
                                    Icon(
                                        if (showPassword) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                                        contentDescription = "পাসওয়ার্ড দেখুন",
                                        tint = XonaMuted
                                    )
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                            colors = xonaFieldColors()
                        )

                        Button(
                            enabled = !loading && email.isNotBlank() && password.length >= 6,
                            onClick = {
                                scope.launch {
                                    loading = true
                                    errorMsg = null
                                    val authRes = authClient.signInWithPassword(email, password)
                                    authRes.onSuccess { tokens ->
                                        val sessionRes = firestore.resolveSessionProfile(
                                            auth = tokens,
                                            deviceId = store.getOrCreateDeviceId(),
                                            fcmToken = store.getFcmToken()
                                        )
                                        loading = false
                                        sessionRes.onSuccess { session ->
                                            store.saveSession(session)
                                            onSignedIn(session)
                                        }.onFailure { err ->
                                            errorMsg = err.message ?: "স্টাফ প্রোফাইল লোড হয়নি"
                                        }
                                    }.onFailure { err ->
                                        loading = false
                                        errorMsg = err.message ?: "লগইন ব্যর্থ হয়েছে"
                                    }
                                }
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(54.dp),
                            shape = RoundedCornerShape(27.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = XonaMarigold,
                                contentColor = XonaDarkBg
                            )
                        ) {
                            if (loading) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(22.dp),
                                    strokeWidth = 2.4.dp,
                                    color = XonaDarkBg
                                )
                            } else {
                                Text("লগইন করুন", fontSize = 15.sp, fontWeight = FontWeight.ExtraBold)
                            }
                        }
                    } else {
                        Text(
                            text = "নতুন স্টাফ আমন্ত্রণ সক্রিয় করুন",
                            color = XonaIvory,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold
                        )

                        if (invitePreview == null) {
                            OutlinedTextField(
                                value = inviteInput,
                                onValueChange = { inviteInput = it },
                                label = { Text("আমন্ত্রণ লিংক বা টোকেন", color = XonaMuted) },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                                colors = xonaFieldColors()
                            )
                            Button(
                                enabled = !loading && inviteInput.trim().length >= 16,
                                onClick = { lookupInvite(inviteInput) },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(52.dp),
                                shape = RoundedCornerShape(26.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = XonaMarigold,
                                    contentColor = XonaDarkBg
                                )
                            ) {
                                Text("আমন্ত্রণ যাচাই করুন", fontWeight = FontWeight.Bold)
                            }
                        } else {
                            val inv = invitePreview!!
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = XonaEmerald.copy(alpha = 0.14f),
                                border = BorderStroke(1.dp, XonaEmerald.copy(alpha = 0.4f))
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Text(inv.businessName, color = XonaMarigold, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                    Text("${inv.inviteeName} · Ext ${inv.extension}", color = XonaIvory, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                    Text(inv.inviteeEmail, color = XonaMuted, fontSize = 12.sp)
                                }
                            }

                            OutlinedTextField(
                                value = invitePassword,
                                onValueChange = { invitePassword = it },
                                label = { Text("নতুন পাসওয়ার্ড সেট করুন (কমপক্ষে ৬ অক্ষর)", color = XonaMuted) },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth(),
                                colors = xonaFieldColors()
                            )

                            Button(
                                enabled = !loading && invitePassword.length >= 6,
                                onClick = {
                                    scope.launch {
                                        loading = true
                                        errorMsg = null
                                        val authRes = authClient.signUpWithPassword(inv.inviteeEmail, invitePassword)
                                            .recoverCatching {
                                                // If account already exists in Firebase Auth, sign in instead
                                                authClient.signInWithPassword(inv.inviteeEmail, invitePassword).getOrThrow()
                                            }
                                        authRes.onSuccess { tokens ->
                                            val devId = store.getOrCreateDeviceId()
                                            val acceptRes = firestore.acceptStaffInviteAtomic(
                                                invite = inv,
                                                auth = tokens,
                                                deviceId = devId,
                                                fcmToken = store.getFcmToken()
                                            )
                                            acceptRes.onSuccess {
                                                val sessionRes = firestore.resolveSessionProfile(tokens, devId, store.getFcmToken())
                                                loading = false
                                                sessionRes.onSuccess { s ->
                                                    store.saveSession(s)
                                                    onSignedIn(s)
                                                }.onFailure { err ->
                                                    errorMsg = err.message ?: "লগইন সম্পূর্ণ হয়নি"
                                                }
                                            }.onFailure { err ->
                                                loading = false
                                                errorMsg = err.message ?: "আমন্ত্রণ সক্রিয় করা যায়নি"
                                            }
                                        }.onFailure { err ->
                                            loading = false
                                            errorMsg = err.message ?: "অ্যাকাউন্ট তৈরি হয়নি"
                                        }
                                    }
                                },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(54.dp),
                                shape = RoundedCornerShape(27.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = XonaEmerald,
                                    contentColor = XonaDarkBg
                                )
                            ) {
                                Text("আমন্ত্রণ গ্রহণ ও লগইন করুন", fontWeight = FontWeight.ExtraBold)
                            }
                        }
                    }
                }
            }
        }
    }

    if (showCameraDisclosure) {
        PermissionExplainerDialog(
            disclosure = PermissionDisclosure(
                titleBn = "QR স্ক্যানের জন্য ক্যামেরা অনুমতি",
                whyBn = "ওয়েব প্যানেলের “স্টাফ” ট্যাবের QR কোড স্ক্যান করে দ্রুত লগইন করার জন্য ক্যামেরা ব্যবহার হবে। কোনো ছবি বা ভিডিও সংরক্ষণ করা হয় না।",
                deniedImpactBn = "QR স্ক্যান কাজ করবে না; তবে আপনি ইমেইল-পাসওয়ার্ড বা আমন্ত্রণ লিংক পেস্ট করেই লগইন করতে পারবেন।"
            ),
            onConfirm = {
                showCameraDisclosure = false
                cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
            },
            onDismiss = { showCameraDisclosure = false }
        )
    }

    if (showQrScanner) {
        QrScannerDialog(
            onQrDetected = { raw ->
                showQrScanner = false
                lookupInvite(raw)
            },
            onDismiss = { showQrScanner = false }
        )
    }
}

@Composable
private fun ModeSegmentButton(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        modifier = modifier.height(46.dp),
        shape = RoundedCornerShape(23.dp),
        color = if (selected) XonaTeal else XonaSurface,
        border = BorderStroke(1.dp, if (selected) XonaMarigold else XonaBorder)
    ) {
        Box(contentAlignment = Alignment.Center) {
            Text(
                text = label,
                color = if (selected) XonaIvory else XonaMuted,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

@Composable
private fun xonaFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = XonaMarigold,
    unfocusedBorderColor = XonaBorder,
    focusedTextColor = XonaIvory,
    unfocusedTextColor = XonaIvory,
    cursorColor = XonaMarigold
)
