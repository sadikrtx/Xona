package com.xona.simgateway

import com.xona.simgateway.data.BdPhoneValidator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GatewayLogicTest {

    @Test
    fun normalizesValidBangladeshMobileNumbers() {
        val r1 = BdPhoneValidator.normalizeBdPhone("01712345678")
        assertTrue(r1.valid)
        assertEquals("01712345678", r1.normalized)

        val r2 = BdPhoneValidator.normalizeBdPhone("+880 1812-345678")
        assertTrue(r2.valid)
        assertEquals("01812345678", r2.normalized)

        val r3 = BdPhoneValidator.normalizeBdPhone("8801912345678")
        assertTrue(r3.valid)
        assertEquals("01912345678", r3.normalized)
    }

    @Test
    fun rejectsNonBangladeshOrInvalidNumbers() {
        assertFalse(BdPhoneValidator.normalizeBdPhone("01212345678").valid)
        assertFalse(BdPhoneValidator.normalizeBdPhone("+14155551234").valid)
        assertFalse(BdPhoneValidator.normalizeBdPhone("*121#").valid)
        assertFalse(BdPhoneValidator.normalizeBdPhone("").valid)
    }

    @Test
    fun parsesQrUriAndManualPairingCodes() {
        val fromUri = BdPhoneValidator.extractPairingCode("xona-sim://pair?code=AB23CD45&project=xonacall")
        assertEquals("AB23CD45", fromUri)

        val fromManual = BdPhoneValidator.extractPairingCode("ab23-cd45")
        assertEquals("AB23CD45", fromManual)

        assertNull(BdPhoneValidator.extractPairingCode("short"))
        assertNull(BdPhoneValidator.extractPairingCode("xona-sim://pair?project=xonacall"))
    }

    @Test
    fun enforcesPauseBusyAndDailyLimitGates() {
        assertNull(BdPhoneValidator.canAcceptDialCommand(paused = false, isBusy = false, dailyDialCount = 10, dailyDialLimit = 150))
        assertNotNull(BdPhoneValidator.canAcceptDialCommand(paused = true, isBusy = false, dailyDialCount = 10, dailyDialLimit = 150))
        assertNotNull(BdPhoneValidator.canAcceptDialCommand(paused = false, isBusy = true, dailyDialCount = 10, dailyDialLimit = 150))
        assertNotNull(BdPhoneValidator.canAcceptDialCommand(paused = false, isBusy = false, dailyDialCount = 150, dailyDialLimit = 150))
    }

    @Test
    fun generatesHighEntropyGatewayKey() {
        val k1 = BdPhoneValidator.generateGatewayKey(48)
        val k2 = BdPhoneValidator.generateGatewayKey(48)
        assertEquals(48, k1.length)
        assertTrue(k1 != k2)
        assertTrue(k1.matches(Regex("^[a-zA-Z0-9]{48}$")))
    }
}
