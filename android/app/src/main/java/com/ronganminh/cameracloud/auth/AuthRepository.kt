package com.ronganminh.cameracloud.auth

import com.ronganminh.cameracloud.core.ignoreErrors
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.api.ApiException
import com.ronganminh.cameracloud.api.LoginRequest
import com.ronganminh.cameracloud.api.LoginResponse
import com.ronganminh.cameracloud.api.TokenProvider
import com.ronganminh.cameracloud.core.DeviceIdentity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Signed-in state + token rotation. One refresh at a time: concurrent 401s share the result. */
class AuthRepository(
    private val store: SessionStore,
    private val device: DeviceIdentity,
    apiFactory: (TokenProvider) -> ApiClient,
) : TokenProvider {
    private val _session = MutableStateFlow(store.load())
    val session: StateFlow<Session?> = _session.asStateFlow()
    val api: ApiClient = apiFactory(this)
    private val refreshLock = Mutex()

    suspend fun login(username: String, password: String) =
        accept(api.login(LoginRequest(username.trim(), password, device.info())))

    suspend fun register(username: String, password: String) =
        accept(api.register(LoginRequest(username.trim(), password, device.info())))

    /** Best effort on the server; always signs out locally. */
    suspend fun logout() {
        ignoreErrors { api.logout() }
        clear()
    }

    /** Deletes the account and all its data on the server, then signs out. Throws when the server refuses. */
    suspend fun deleteAccount() {
        api.deleteAccount()
        clear()
    }

    fun clear() {
        store.save(null)
        _session.value = null
    }

    override fun currentAccessToken(): String? = _session.value?.tokens?.accessToken

    override suspend fun refreshAccessToken(): String? {
        val before = _session.value ?: return null
        return refreshLock.withLock {
            val now = _session.value ?: return@withLock null
            // Another caller refreshed while we waited.
            if (now.tokens.accessToken != before.tokens.accessToken) return@withLock now.tokens.accessToken
            try {
                val res = api.refresh(now.tokens.refreshToken)
                val next = now.copy(tokens = res.tokens)
                store.save(next)
                _session.value = next
                next.tokens.accessToken
            } catch (e: ApiException.Http) {
                // Refresh token refused (expired, revoked, reused, device revoked): sign in again.
                if (e.status in 400..499) clear()
                null
            } catch (e: ApiException) {
                null // network: keep the session, the caller reports the error
            }
        }
    }

    private fun accept(res: LoginResponse) {
        val s = Session(res.user, res.device.id, res.tokens)
        store.save(s)
        _session.value = s
    }
}
