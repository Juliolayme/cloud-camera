package com.ronganminh.cameracloud.ui

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ErrorTextTest {
    @Test
    fun knownCodesAreLocalized() {
        listOf("BAD_CREDENTIALS", "USERNAME_TAKEN", "QUOTA_EXCEEDED", "LAST_ADMIN", "RATE_LIMITED", "REGISTRATION_CLOSED", "NETWORK", "UNAUTHENTICATED")
            .forEach { assertNotNull(it, ErrorText.resFor(it)) }
        assertNull(ErrorText.resFor("SOMETHING_NEW"))
    }

    @Test
    fun bytesInDecimalUnits() {
        org.junit.Assert.assertEquals("999 B", Format.bytes(999, java.util.Locale.US))
        org.junit.Assert.assertEquals("1.5 KB", Format.bytes(1500, java.util.Locale.US))
        org.junit.Assert.assertEquals("5.0 GB", Format.bytes(5_000_000_000, java.util.Locale.US))
        org.junit.Assert.assertEquals("120 MB", Format.bytes(120_000_000, java.util.Locale.US))
    }
}
