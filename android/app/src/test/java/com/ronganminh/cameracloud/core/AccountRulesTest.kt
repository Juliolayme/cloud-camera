package com.ronganminh.cameracloud.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountRulesTest {
    @Test
    fun usernamesLikeTheServer() {
        listOf("abc", "alice.b", "a_1-2", "A".repeat(64), " bob ").forEach { assertTrue(it, AccountRules.validUsername(it)) }
        listOf("ab", "_abc", ".abc", "có dấu", "a b c", "A".repeat(65), "x@y").forEach { assertFalse(it, AccountRules.validUsername(it)) }
    }

    @Test
    fun passwordAtLeastFour() {
        assertFalse(AccountRules.validPassword("abc"))
        assertTrue(AccountRules.validPassword("abcd"))
        assertFalse(AccountRules.validPassword("x".repeat(257)))
    }
}
