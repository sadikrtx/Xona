package com.xona.simgateway.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xona.simgateway.ui.theme.XonaColors

data class PermissionChecklistItem(
    val id: String,
    val titleBn: String,
    val whyNeededBn: String,
    val degradedIfDeniedBn: String,
    val granted: Boolean,
    val onRequest: () -> Unit
)

@Composable
fun PermissionsScreen(items: List<PermissionChecklistItem>) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(XonaColors.DarkBg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text(
            text = "অনুমতি ও স্পষ্ট ব্যাখ্যা",
            color = XonaColors.Ivory,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold
        )
        Text(
            text = "প্রতিটি অনুমতি চাওয়ার আগে কেন দরকার এবং না দিলে কোন সুবিধা সীমিত থাকবে তা নিচে পরিষ্কারভাবে লেখা আছে। আমরা কখনো SMS, কনট্যাক্ট বা কল রেকর্ডিং অনুমতি চাই না।",
            color = XonaColors.MutedTeal,
            fontSize = 13.sp,
            lineHeight = 19.sp
        )

        items.forEach { item ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(20.dp))
                    .background(XonaColors.Surface)
                    .border(
                        width = 1.dp,
                        color = if (item.granted) XonaColors.Emerald.copy(alpha = 0.4f) else XonaColors.Border,
                        shape = RoundedCornerShape(20.dp)
                    )
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = item.titleBn,
                        color = XonaColors.Ivory,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = if (item.granted) Icons.Default.CheckCircle else Icons.Default.ErrorOutline,
                            contentDescription = null,
                            tint = if (item.granted) XonaColors.Emerald else XonaColors.Marigold,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = if (item.granted) "চালু" else "বাকি",
                            color = if (item.granted) XonaColors.Emerald else XonaColors.Marigold,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }

                Text(
                    text = "কেন দরকার: ${item.whyNeededBn}",
                    color = XonaColors.MutedTeal,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )

                if (!item.granted) {
                    Text(
                        text = "না দিলে: ${item.degradedIfDeniedBn}",
                        color = XonaColors.Marigold.copy(alpha = 0.9f),
                        fontSize = 12.sp,
                        lineHeight = 17.sp
                    )
                    Button(
                        onClick = item.onRequest,
                        shape = RoundedCornerShape(50),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = XonaColors.Marigold,
                            contentColor = XonaColors.DarkBg
                        )
                    ) {
                        Text("অনুমতি দিন", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    }
                }
            }
        }
    }
}
