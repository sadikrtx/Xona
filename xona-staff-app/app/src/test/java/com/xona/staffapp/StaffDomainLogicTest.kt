package com.xona.staffapp

import com.xona.staffapp.data.CallbackChannel
import com.xona.staffapp.data.IncomingHandoffCall
import com.xona.staffapp.data.OfficeSchedulePrefs
import com.xona.staffapp.data.StaffAvailability
import com.xona.staffapp.data.StaffDomainLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZonedDateTime
import java.time.ZoneId

class StaffDomainLogicTest {

    @Test
    fun parsesDeepLinkInviteAndLoginPayloads() {
        val inviteLink = "xona-staff://invite?token=abcDEF1234567890xyz&business=Dhaka%20Mart"
        val parsedInvite = StaffDomainLogic.parseDeepLinkOrQr(inviteLink)
        assertNotNull(parsedInvite)
        assertEquals("invite", parsedInvite?.mode)
        assertEquals("abcDEF1234567890xyz", parsedInvite?.inviteToken)
        assertEquals("Dhaka Mart", parsedInvite?.businessName)

        val loginLink = "xona-staff://login?tenant=t_01&email=staff%40xona.bd&ext=102"
        val parsedLogin = StaffDomainLogic.parseDeepLinkOrQr(loginLink)
        assertNotNull(parsedLogin)
        assertEquals("login", parsedLogin?.mode)
        assertEquals("staff@xona.bd", parsedLogin?.email)
        assertEquals(102, parsedLogin?.extension)

        val webInvite = "https://xonacall.web.app/invite/token1234567890abcdef"
        val parsedWeb = StaffDomainLogic.parseDeepLinkOrQr(webInvite)
        assertEquals("invite", parsedWeb?.mode)
        assertEquals("token1234567890abcdef", parsedWeb?.inviteToken)

        assertNull(StaffDomainLogic.parseDeepLinkOrQr("invalid"))
    }

    @Test
    fun formatsBanglaAgeingAndDurationDigits() {
        val now = 1_750_000_000_000L
        assertEquals("এইমাত্র", StaffDomainLogic.formatAgeingBangla(now - 20_000L, now))
        assertEquals("১২ মিনিট আগে", StaffDomainLogic.formatAgeingBangla(now - 12 * 60_000L, now))
        assertEquals("২ ঘণ্টা আগে", StaffDomainLogic.formatAgeingBangla(now - 2 * 3_600_000L, now))
        assertEquals("03:09", StaffDomainLogic.formatDurationDigits(189))
    }

    @Test
    fun enforcesRingEligibilityAndMissedWhileAvailableAlert() {
        val now = 1_750_000_000_000L
        val ringing = IncomingHandoffCall(
            callId = "call_1",
            tenantId = "t_1",
            status = "ringing",
            source = "widget",
            customerName = "Rahim",
            customerPhone = "01711000000",
            summary = "Order status inquiry",
            reason = "Customer asked for human",
            orderId = "ORD-42",
            createdAtMs = now - 5_000L,
            answeredBy = null,
            answeredByName = null,
            answeredAtMs = null,
            declinedBy = emptyList(),
            isTest = false,
            customerOffer = null,
            customerIce = emptyList(),
            staffAnswer = null,
            staffIce = emptyList()
        )

        assertTrue(
            StaffDomainLogic.shouldRingForStaff(
                call = ringing,
                myUid = "u1",
                myAvailability = StaffAvailability.AVAILABLE,
                inRingGroup = true,
                withinSchedule = true,
                nowMs = now
            )
        )
        assertFalse(
            StaffDomainLogic.shouldRingForStaff(
                call = ringing,
                myUid = "u1",
                myAvailability = StaffAvailability.BUSY,
                inRingGroup = true,
                withinSchedule = true,
                nowMs = now
            )
        )
        assertFalse(
            StaffDomainLogic.shouldRingForStaff(
                call = ringing.copy(declinedBy = listOf("u1")),
                myUid = "u1",
                myAvailability = StaffAvailability.AVAILABLE,
                inRingGroup = true,
                withinSchedule = true,
                nowMs = now
            )
        )

        val missed = ringing.copy(status = "missed")
        assertTrue(StaffDomainLogic.isMissedRingWhileAvailable(missed, "u1", wasAvailableDuringRing = true))
        assertFalse(StaffDomainLogic.isMissedRingWhileAvailable(missed.copy(declinedBy = listOf("u1")), "u1", wasAvailableDuringRing = true))
        assertFalse(StaffDomainLogic.isMissedRingWhileAvailable(missed, "u1", wasAvailableDuringRing = false))
    }

    @Test
    fun evaluatesDhakaOfficeScheduleAndCallbackChannels() {
        val schedule = OfficeSchedulePrefs(
            enabled = true,
            startTime = "09:00",
            endTime = "21:00",
            offDays = setOf("fri")
        )
        // Saturday 14:30 Asia/Dhaka -> inside schedule
        val satAfternoon = ZonedDateTime.of(2026, 12, 12, 14, 30, 0, 0, ZoneId.of("Asia/Dhaka")).toInstant().toEpochMilli()
        assertTrue(StaffDomainLogic.isWithinAvailabilitySchedule(schedule, satAfternoon))

        // Friday 14:30 Asia/Dhaka -> off-day
        val friAfternoon = ZonedDateTime.of(2026, 12, 11, 14, 30, 0, 0, ZoneId.of("Asia/Dhaka")).toInstant().toEpochMilli()
        assertFalse(StaffDomainLogic.isWithinAvailabilitySchedule(schedule, friAfternoon))

        assertEquals(CallbackChannel.SIM_GATEWAY, StaffDomainLogic.resolveCallbackChannel(sipConfigured = true, simGatewayOnline = true))
        assertEquals(CallbackChannel.SIP_096, StaffDomainLogic.resolveCallbackChannel(sipConfigured = true, simGatewayOnline = false))
        assertEquals(CallbackChannel.DEVICE_TEL, StaffDomainLogic.resolveCallbackChannel(sipConfigured = false, simGatewayOnline = false))
    }
}
