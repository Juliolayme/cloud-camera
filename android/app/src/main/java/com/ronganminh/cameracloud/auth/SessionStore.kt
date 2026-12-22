package com.ronganminh.cameracloud.auth

import java.util.Base64
import com.ronganminh.cameracloud.api.ApiJson
import com.ronganminh.cameracloud.api.TokensDto
import com.ronganminh.cameracloud.api.UserDto
import kotlinx.serialization.Serializable

@Serializable
data class Session(val user: UserDto, val deviceId: String, val tokens: TokensDto)

/** Key/value persistence, so the store is testable without Android. */
interface KeyValue {
    fun getString(key: String): String?
    fun putString(key: String, value: String?)
}

/** The signed-in session, encrypted with [SecretCipher]. A value that cannot be decrypted counts as signed out. */
class SessionStore(private val kv: KeyValue, private val cipher: SecretCipher) {
    fun load(): Session? {
        val stored = kv.getString(KEY) ?: return null
        return runCatching {
            val plain = cipher.decrypt(Base64.getDecoder().decode(stored))
            ApiJson.decodeFromString(Session.serializer(), plain.toString(Charsets.UTF_8))
        }.getOrElse {
            kv.putString(KEY, null)
            null
        }
    }

    fun save(session: Session?) {
        if (session == null) {
            kv.putString(KEY, null)
            return
        }
        val plain = ApiJson.encodeToString(Session.serializer(), session).toByteArray(Charsets.UTF_8)
        kv.putString(KEY, Base64.getEncoder().encodeToString(cipher.encrypt(plain)))
    }

    private companion object {
        const val KEY = "session.v1"
    }
}
