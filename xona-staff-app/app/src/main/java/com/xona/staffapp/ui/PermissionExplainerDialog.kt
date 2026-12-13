package com.xona.staffapp.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.xona.staffapp.ui.theme.XonaBorder
import com.xona.staffapp.ui.theme.XonaDarkBg
import com.xona.staffapp.ui.theme.XonaIvory
import com.xona.staffapp.ui.theme.XonaMarigold
import com.xona.staffapp.ui.theme.XonaMuted
import com.xona.staffapp.ui.theme.XonaSurface

data class PermissionDisclosure(
    val titleBn: String,
    val whyBn: String,
    val deniedImpactBn: String,
    val ctaLabelBn: String = "অনুমতি দিন"
)

@Composable
fun PermissionExplainerDialog(
    disclosure: PermissionDisclosure,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = XonaSurface,
            border = BorderStroke(1.dp, XonaBorder)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(22.dp)
            ) {
                Text(
                    text = "অনুমতির কারণ",
                    color = XonaMarigold,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = disclosure.titleBn,
                    color = XonaIvory,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = disclosure.whyBn,
                    color = XonaIvory.copy(alpha = 0.92f),
                    fontSize = 14.sp,
                    lineHeight = 21.sp
                )
                Spacer(Modifier.height(10.dp))
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = XonaDarkBg.copy(alpha = 0.72f),
                    border = BorderStroke(1.dp, XonaBorder)
                ) {
                    Text(
                        text = "অনুমতি না দিলে: ${disclosure.deniedImpactBn}",
                        color = XonaMuted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        modifier = Modifier.padding(12.dp)
                    )
                }
                Spacer(Modifier.height(18.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                        shape = RoundedCornerShape(24.dp),
                        border = BorderStroke(1.dp, XonaBorder)
                    ) {
                        Text("এখন না", color = XonaMuted, fontWeight = FontWeight.SemiBold)
                    }
                    Button(
                        onClick = onConfirm,
                        modifier = Modifier
                            .weight(1.2f)
                            .height(48.dp),
                        shape = RoundedCornerShape(24.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = XonaMarigold,
                            contentColor = XonaDarkBg
                        )
                    ) {
                        Text(disclosure.ctaLabelBn, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
