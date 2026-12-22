package com.ronganminh.cameracloud.auth

import com.ronganminh.cameracloud.MapKeyValue
import com.ronganminh.cameracloud.XorCipher
import com.ronganminh.cameracloud.api.TokensDto
import com.ronganminh.cameracloud.api.UserDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionStoreTest {
    private val session = Session(UserDto("u1", "alice", "user"), "d1", TokensDto("a", "x", "r", "y"))

    @Test
    fun roundTrip() {
        val kv = MapKeyValue()
        SessionStore(kv, XorCipher()).save(session)
        assertEquals(session, SessionStore(kv, XorCipher()).load())
    }

    @Test
    fun undecryptableValueIsSignedOutAndRemoved() {
        val kv = MapKeyValue()
        kv.putString("session.v1", "not-base64-or-not-ours")
        assertNull(SessionStore(kv, XorCipher()).load())
        assertTrue(kv.map.isEmpty())
    }

    @Test
    fun saveNullClears() {
        val kv = MapKeyValue()
        val store = SessionStore(kv, XorCipher())
        store.save(session)
        store.save(null)
        assertNull(store.load())
    }
}
