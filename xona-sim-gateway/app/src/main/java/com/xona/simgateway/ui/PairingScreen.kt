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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.simgateway.data.BdPhoneValidator
import com.xona.simgateway.data.PairingLookupResult
import com.xona.simgateway.ui.theme.XonaColors

@Composable
fun PairingScreen(
    codeInput: String,
    onCodeInputChange: (String) -> Unit,
    pendingLookup: PairingLookupResult?,
    loading: Boolean,
    errorMessage: String?,
    onScanQrClick: () -> Unit,
    onLookupCodeClick: () -> Unit,
    onConfirmPairClick: () -> Unit,
    onCancelLookupClick: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    colors = listOf(XonaColors.DarkBg, XonaColors.Surface, XonaColors.DarkBg)
                )
            )
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 28.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        // Brand Header
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                text = buildAnnotatedString {
                    withStyle(SpanStyle(color = XonaColors.Marigold, fontWeight = FontWeight.ExtraBold)) {
                        append("X")
                    }
                    withStyle(SpanStyle(color = XonaColors.Ivory, fontWeight = FontWeight.Bold)) {
                        append("ona")
                    }
                },
                fontSize = 32.sp,
                letterSpacing = (-0.5).sp
            )
            Text(
                text = "SIM গেটওয়ে কম্প্যানিয়ন",
                color = XonaColors.MutedTeal,
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium
            )
        }

        // Main Pairing Card OR Business Confirmation Stage
        if (pendingLookup == null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp))
                    .background(XonaColors.Surface)
                    .border(1.dp, XonaColors.Border, RoundedCornerShape(24.dp))
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Text(
                    text = "প্যানেলের সাথে ফোন যুক্ত করুন",
                    color = XonaColors.Ivory,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Xona ওয়েব প্যানেলের “নাম্বার → নিজের SIM” থেকে পেয়ারিং কোড তৈরি করে QR স্ক্যান করুন অথবা ৮ অক্ষরের কোডটি নিচে লিখুন।",
                    color = XonaColors.MutedTeal,
                    fontSize = 13.sp,
                    lineHeight = 20.sp
                )

                Button(
                    onClick = onScanQrClick,
                    enabled = !loading,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp),
                    shape = RoundedCornerShape(50),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaColors.Marigold,
                        contentColor = XonaColors.DarkBg
                    )
                ) {
                    Icon(Icons.Default.QrCodeScanner, contentDescription = null)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("QR কোড স্ক্যান করুন", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(modifier = Modifier.weight(1f).height(1.dp).background(XonaColors.Border))
                    Text(
                        text = "অথবা কোড লিখুন",
                        color = XonaColors.DimTeal,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(horizontal = 12.dp)
                    )
                    Box(modifier = Modifier.weight(1f).height(1.dp).background(XonaColors.Border))
                }

                OutlinedTextField(
                    value = codeInput,
                    onValueChange = { onCodeInputChange(it.take(12)) },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                    placeholder = {
                        Text(
                            text = "ABCD-1234",
                            fontFamily = FontFamily.Monospace,
                            color = XonaColors.DimTeal,
                            modifier = Modifier.fillMaxWidth(),
                            textAlign = TextAlign.Center
                        )
                    },
                    textStyle = TextStyle(
                        fontFamily = FontFamily.Monospace,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        color = XonaColors.Ivory,
                        textAlign = TextAlign.Center,
                        letterSpacing = 3.sp
                    ),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                    shape = RoundedCornerShape(16.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = XonaColors.Marigold,
                        unfocusedBorderColor = XonaColors.Border,
                        focusedContainerColor = XonaColors.DarkBg,
                        unfocusedContainerColor = XonaColors.DarkBg
                    )
                )

                Button(
                    onClick = onLookupCodeClick,
                    enabled = !loading && codeInput.trim().length >= 8,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp),
                    shape = RoundedCornerShape(50),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaColors.DeepTeal,
                        contentColor = XonaColors.Ivory
                    )
                ) {
                    if (loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            color = XonaColors.Ivory,
                            strokeWidth = 2.dp
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("যাচাই করা হচ্ছে...", fontWeight = FontWeight.Bold)
                    } else {
                        Text("কোড যাচাই করুন", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    }
                }

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = XonaColors.Coral,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                }
            }
        } else {
            // Explicit Business Confirmation Card before linking
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(24.dp))
                    .background(XonaColors.Surface)
                    .border(1.5.dp, XonaColors.Marigold, RoundedCornerShape(24.dp))
                    .padding(22.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(CircleShape)
                        .background(XonaColors.Emerald.copy(alpha = 0.18f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.VerifiedUser,
                        contentDescription = null,
                        tint = XonaColors.Emerald,
                        modifier = Modifier.size(30.dp)
                    )
                }

                Text(
                    text = "ব্যবসার নাম নিশ্চিত করুন",
                    color = XonaColors.Marigold,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold
                )

                Text(
                    text = pendingLookup.businessName,
                    color = XonaColors.Ivory,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.ExtraBold,
                    textAlign = TextAlign.Center
                )

                Text(
                    text = "কোড: ${BdPhoneValidator.formatPairingCodeDisplay(pendingLookup.code)}",
                    color = XonaColors.MutedTeal,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 14.sp
                )

                Text(
                    text = "আপনি কি নিশ্চিতভাবে এই ব্যবসার প্যানেলের সাথে আপনার ফোনের SIM গেটওয়ে যুক্ত করতে চান?",
                    color = XonaColors.MutedTeal,
                    fontSize = 13.sp,
                    textAlign = TextAlign.Center,
                    lineHeight = 19.sp
                )

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = XonaColors.Coral,
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center
                    )
                }

                Button(
                    onClick = onConfirmPairClick,
                    enabled = !loading,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(54.dp),
                    shape = RoundedCornerShape(50),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = XonaColors.Emerald,
                        contentColor = XonaColors.DarkBg
                    )
                ) {
                    if (loading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(20.dp),
                            color = XonaColors.DarkBg,
                            strokeWidth = 2.dp
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("যুক্ত হচ্ছে...", fontWeight = FontWeight.Bold)
                    } else {
                        Icon(Icons.Default.CheckCircle, contentDescription = null)
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("নিশ্চিত ও যুক্ত করুন", fontWeight = FontWeight.ExtraBold, fontSize = 15.sp)
                    }
                }

                OutlinedButton(
                    onClick = onCancelLookupClick,
                    enabled = !loading,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(50)
                ) {
                    Text("অন্য কোড দিন", color = XonaColors.MutedTeal)
                }
            }
        }

        // Honest Android SIM Limits Notice
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(XonaColors.Marigold.copy(alpha = 0.12f))
                .border(1.dp, XonaColors.Marigold.copy(alpha = 0.35f), RoundedCornerShape(20.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    imageVector = Icons.Default.Info,
                    contentDescription = null,
                    tint = XonaColors.Marigold,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = "গুরুত্বপূর্ণ সীমাবদ্ধতা (স্পষ্ট তথ্য)",
                    color = XonaColors.Marigold,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            Text(
                text = "Android কোনো অ্যাপকে সাধারণ SIM কলে AI ভয়েস ঢুকাতে দেয় না। এই অ্যাপে প্যানেল থেকে অটো-ডায়াল হবে ও আপনি ফোনে কথা বলবেন, আর মিসড কল ও কল রিপোর্ট প্যানেলে যাবে। AI দিয়ে ফোন কলে কথা বলাতে চাইলে 096 নাম্বার ব্যবহার করুন অথবা SIM থেকে 096-এ কল ফরওয়ার্ড দিন।",
                color = XonaColors.Ivory.copy(alpha = 0.9f),
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
            Text(
                text = "নিরাপত্তা: এই অ্যাপ কখনো SMS পড়ে না, কনট্যাক্ট আপলোড করে না বা কল রেকর্ড করে না।",
                color = XonaColors.MutedTeal,
                fontSize = 11.sp,
                lineHeight = 16.sp
            )
        }
    }
}
