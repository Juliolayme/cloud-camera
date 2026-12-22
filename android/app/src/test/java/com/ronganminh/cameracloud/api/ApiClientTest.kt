package com.ronganminh.cameracloud.api

import com.ronganminh.cameracloud.FakeServer
import com.ronganminh.cameracloud.MapKeyValue
import com.ronganminh.cameracloud.XorCipher
import com.ronganminh.cameracloud.auth.AuthRepository
import com.ronganminh.cameracloud.auth.SessionStore
import com.ronganminh.cameracloud.core.DeviceIdentity
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.net.URL

class ApiClientTest {
    private fun login(access: String, refresh: String) = """
        {"user":{"id":"u1","username":"alice","role":"user"},
         "device":{"id":"d1","revoked":false},
         "tokens":{"accessToken":"$access","accessTokenExpiresAt":"2030-01-01T00:00:00Z",
                   "refreshToken":"$refresh","refreshTokenExpiresAt":"2030-01-01T00:00:00Z","tokenType":"Bearer"},
         "somethingNew":42}
    """.trimIndent()

    private val me = """{"user":{"id":"u1","username":"alice","role":"user"},
        "storage":{"usedBytes":1500,"quotaBytes":null},"settings":{"segmentIntervalSec":6,"qualityModes":{}}}"""

    private fun repo(server: FakeServer, kv: MapKeyValue = MapKeyValue()) =
        AuthRepository(SessionStore(kv, XorCipher()), DeviceIdentity(MapKeyValue())) { t -> ApiClient({ server.baseUrl }, t, "test") }

    @Test
    fun loginStoresSessionAndSendsBearer() = runTest {
        FakeServer { r ->
            when (r.path) {
                "/api/v1/auth/login" -> 200 to login("A1", "R1-refresh-token-xxxx")
                "/api/v1/me" -> 200 to me
                else -> 404 to "{}"
            }
        }.use { server ->
            val kv = MapKeyValue()
            val auth = repo(server, kv)
            auth.login(" alice ", "pass")
            assertEquals("alice", auth.session.value?.user?.username)
            val loginReq = server.requests.first()
            assertNull("login must not send a bearer token", loginReq.authorization)
            assertTrue(loginReq.body.contains("\"username\":\"alice\""))
            assertTrue(loginReq.body.contains("\"deviceId\""))

            val res = auth.api.me()
            assertEquals(1500L, res.storage?.usedBytes)
            assertNull(res.storage?.quotaBytes)
            assertEquals("Bearer A1", server.requests.last().authorization)

            // Persisted encrypted (no plain token in storage) and reloadable.
            assertFalse(kv.map.values.joinToString().contains("A1"))
            assertEquals("A1", SessionStore(kv, XorCipher()).load()?.tokens?.accessToken)
        }
    }

    @Test
    fun refreshesOnceOn401AndRetries() = runTest {
        FakeServer { r ->
            when {
                r.path == "/api/v1/auth/login" -> 200 to login("OLD", "R1-refresh-token-xxxx")
                r.path == "/api/v1/auth/refresh" -> 200 to """{"tokens":{"accessToken":"NEW","accessTokenExpiresAt":"x","refreshToken":"R2-refresh-token-yyyy","refreshTokenExpiresAt":"x"}}"""
                r.path == "/api/v1/me" && r.authorization == "Bearer OLD" -> 401 to """{"error":"expired","code":"UNAUTHENTICATED"}"""
                r.path == "/api/v1/me" -> 200 to me
                else -> 404 to "{}"
            }
        }.use { server ->
            val auth = repo(server)
            auth.login("alice", "pass")
            auth.api.me()
            assertEquals(listOf("/api/v1/auth/login", "/api/v1/me", "/api/v1/auth/refresh", "/api/v1/me"), server.requests.map { it.path })
            assertTrue(server.requests[2].body.contains("R1-refresh-token-xxxx"))
            assertEquals("NEW", auth.session.value?.tokens?.accessToken)
            assertEquals("R2-refresh-token-yyyy", auth.session.value?.tokens?.refreshToken)
        }
    }

    @Test
    fun refusedRefreshSignsOut() = runTest {
        FakeServer { r ->
            when (r.path) {
                "/api/v1/auth/login" -> 200 to login("OLD", "R1-refresh-token-xxxx")
                "/api/v1/auth/refresh" -> 401 to """{"error":"revoked","code":"REFRESH_REVOKED"}"""
                else -> 401 to "{}"
            }
        }.use { server ->
            val auth = repo(server)
            auth.login("alice", "pass")
            try {
                auth.api.me()
                fail("expected Unauthenticated")
            } catch (e: ApiException.Unauthenticated) {
                // expected
            }
            assertNull(auth.session.value)
        }
    }

    @Test
    fun httpErrorsCarryServerCode() = runTest {
        FakeServer { 409 to """{"error":"Username taken","code":"USERNAME_TAKEN"}""" }.use { server ->
            try {
                repo(server).register("alice", "pass")
                fail("expected error")
            } catch (e: ApiException.Http) {
                assertEquals(409, e.status)
                assertEquals("USERNAME_TAKEN", e.code)
                assertEquals("Username taken", e.message)
            }
        }
    }

    @Test
    fun nonJsonErrorStillMapsToStatusCode() {
        val e = ApiClient.httpError(502, "<html>Bad gateway</html>")
        assertEquals("HTTP_502", e.code)
    }

    @Test
    fun networkFailureIsNetworkError() = runTest {
        val auth = AuthRepository(SessionStore(MapKeyValue(), XorCipher()), DeviceIdentity(MapKeyValue())) { t ->
            ApiClient({ "http://127.0.0.1:1" }, t, "test", connectTimeoutMs = 2000)
        }
        try {
            auth.login("alice", "pass")
            fail("expected network error")
        } catch (e: ApiException) {
            assertEquals("NETWORK", e.code)
        }
    }

    @Test
    fun bearerOnlyForTheApiHost() {
        val client = ApiClient({ "https://cloud-camera.duckdns.org" }, object : TokenProvider {
            override fun currentAccessToken() = "t"
            override suspend fun refreshAccessToken() = null
        }, "test")
        assertTrue(client.isApiHost(client.resolve("/api/v1/recordings/x/segments/1/blob")))
        assertEquals("https://cloud-camera.duckdns.org/api/v1/me", client.resolve("/api/v1/me").toString())
        assertFalse(client.isApiHost(URL("https://bucket.s3.amazonaws.com/seg?X-Amz-Signature=abc")))
        assertFalse(client.isApiHost(URL("http://cloud-camera.duckdns.org/api")))
    }

    @Test
    fun downloadDropsBearerOnRedirectToStorageHost() = runTest {
        FakeServer { 200 to "video-bytes" }.use { storage ->
            FakeServer(headers = { mapOf("Location" to "${storage.baseUrl}/bucket/key?sig=1") }) { 302 to "" }.use { api ->
                val client = ApiClient({ api.baseUrl }, object : TokenProvider {
                    override fun currentAccessToken() = "secret-token"
                    override suspend fun refreshAccessToken() = null
                }, "test")
                val body = client.download("/api/recordings/r1/download") { input, _, _ -> input.readBytes().toString(Charsets.UTF_8) }
                assertEquals("video-bytes", body)
                assertEquals("Bearer secret-token", api.requests.single().authorization)
                assertEquals(null, storage.requests.single().authorization)
                val resolved = client.resolvePlayable("/api/recordings/r1/download?redirect=1")
                assertEquals(false, resolved.needsAuth)
                assertTrue(resolved.url.startsWith(storage.baseUrl))
                assertTrue(storage.requests.all { it.authorization == null })
            }
        }
    }
}
