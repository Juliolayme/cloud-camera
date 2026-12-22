package com.ronganminh.cameracloud.api

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.serializer
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

/** Supplies the current access token and refreshes it (AuthRepository). */
interface TokenProvider {
    fun currentAccessToken(): String?

    /** Rotates the refresh token. Returns the new access token, or null when the user must sign in again. */
    suspend fun refreshAccessToken(): String?
}

/**
 * JSON client for /api/v1 on top of HttpURLConnection (no third-party HTTP library).
 * - Bearer token on every call unless `auth = false`; one refresh + retry on 401.
 * - Never logs tokens, passwords or signed URLs.
 */
class ApiClient(
    private val baseUrl: () -> String,
    private val tokens: TokenProvider,
    private val userAgent: String,
    private val connectTimeoutMs: Int = 15_000,
    private val readTimeoutMs: Int = 60_000,
) {
    suspend fun login(req: LoginRequest): LoginResponse = post("/api/v1/auth/login", req, auth = false)
    suspend fun register(req: LoginRequest): LoginResponse = post("/api/v1/auth/register", req, auth = false)
    suspend fun refresh(refreshToken: String): RefreshResponse =
        post("/api/v1/auth/refresh", RefreshRequest(refreshToken), auth = false)
    suspend fun logout(): OkResponse = post("/api/v1/auth/logout", EmptyBody)
    suspend fun me(): MeResponse = get("/api/v1/me")
    suspend fun deleteAccount(): OkResponse = send("DELETE", "/api/v1/me", EmptyBody, serializer<EmptyBody>(), serializer(), auth = true, timeoutMs = 300_000)

    // ---- generic ----

    suspend inline fun <reified R> get(path: String, auth: Boolean = true): R =
        send("GET", path, null, serializer<EmptyBody>(), serializer<R>(), auth)

    suspend inline fun <reified B, reified R> post(path: String, body: B, auth: Boolean = true): R =
        send("POST", path, body, serializer<B>(), serializer<R>(), auth)

    /** Absolute URL for a server path (relative URLs from the server, e.g. local-storage upload targets). */
    fun resolve(pathOrUrl: String): URL = URI(baseUrl().trimEnd('/') + "/").resolve(pathOrUrl).toURL()

    /** True when `url` points at the API server itself (only then may the bearer token be sent). */
    fun isApiHost(url: URL): Boolean {
        val api = URI(baseUrl()).toURL()
        return url.protocol.equals(api.protocol, true) && url.host.equals(api.host, true) && url.port == api.port
    }

    suspend fun <B, R> send(
        method: String,
        path: String,
        body: B?,
        bodySerializer: KSerializer<B>,
        responseSerializer: KSerializer<R>,
        auth: Boolean,
        timeoutMs: Int = readTimeoutMs,
        retryOn401: Boolean = true,
    ): R {
        val payload = body?.let { ApiJson.encodeToString(bodySerializer, it) }
        val token = if (auth) tokens.currentAccessToken() ?: throw ApiException.Unauthenticated() else null
        val (status, text) = withContext(Dispatchers.IO) { exchange(method, resolve(path), payload, token, timeoutMs) }
        if (status == 401 && auth && retryOn401) {
            tokens.refreshAccessToken() ?: throw ApiException.Unauthenticated()
            return send(method, path, body, bodySerializer, responseSerializer, auth, timeoutMs, retryOn401 = false)
        }
        if (status !in 200..299) throw httpError(status, text)
        return try {
            ApiJson.decodeFromString(responseSerializer, text.ifEmpty { "{}" })
        } catch (e: SerializationException) {
            throw ApiException.Decoding(e)
        } catch (e: IllegalArgumentException) {
            throw ApiException.Decoding(e)
        }
    }

    private fun exchange(method: String, url: URL, payload: String?, token: String?, timeoutMs: Int): Pair<Int, String> {
        val conn = try {
            url.openConnection() as HttpURLConnection
        } catch (e: IOException) {
            throw ApiException.Network(e)
        }
        try {
            conn.requestMethod = method
            conn.connectTimeout = connectTimeoutMs
            conn.readTimeout = timeoutMs
            conn.instanceFollowRedirects = false
            conn.useCaches = false
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("User-Agent", userAgent)
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            if (payload != null) {
                val bytes = payload.toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            val stream = if (status >= 400) conn.errorStream else conn.inputStream
            val text = stream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: ""
            return status to text
        } catch (e: IOException) {
            throw ApiException.Network(e)
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        fun httpError(status: Int, text: String): ApiException.Http {
            val body = runCatching { ApiJson.decodeFromString(ApiErrorBody.serializer(), text) }.getOrNull()
            return ApiException.Http(status, body?.code ?: "HTTP_$status", body?.error ?: "HTTP $status")
        }
    }
}

@kotlinx.serialization.Serializable
object EmptyBody
