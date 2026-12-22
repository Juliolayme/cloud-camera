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
    val baseUrl: () -> String,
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

    suspend fun createRecording(req: CreateRecordingRequest): CreateRecordingResponse = post("/api/v1/recordings", req)
    suspend fun recordings(): RecordingsListResponse = get("/api/v1/recordings")
    suspend fun recording(id: String): RecordingEnvelope = get("/api/v1/recordings/$id")
    suspend fun registerSegment(id: String, req: RegisterSegmentRequest): RegisterSegmentResponse = post("/api/v1/recordings/$id/segments", req)
    suspend fun confirmSegment(id: String, seq: Int, etag: String?): ConfirmSegmentResponse =
        post("/api/v1/recordings/$id/segments/$seq/confirm", ConfirmSegmentRequest(etag))
    suspend fun heartbeat(id: String, stats: LiveStatsDto): OkResponse = post("/api/v1/recordings/$id/heartbeat", stats)
    suspend fun finish(id: String, req: FinishRequest): FinishResponse = post("/api/v1/recordings/$id/finish", req)
    suspend fun abort(id: String): RecordingEnvelope = post("/api/v1/recordings/$id/abort", EmptyBody)
    suspend fun playback(id: String): PlaybackResponse = get("/api/v1/recordings/$id/playback")
    suspend fun createFile(req: CreateFileRequest): CreateFileResponse = post("/api/v1/files", req)

    /** Admin only: accounts with their backup switches, and switching them (Settings › Admin). */
    suspend fun adminUsers(): AdminUsersResponse = get("/api/admin/users")
    suspend fun setBackupSwitches(userId: String, req: BackupSwitchRequest): AdminUserResponse =
        send("PATCH", "/api/admin/users/$userId", req, serializer<BackupSwitchRequest>(), serializer<AdminUserResponse>(), auth = true)
    suspend fun deleteRecording(id: String): OkResponse = send("DELETE", "/api/recordings/$id", null, serializer<EmptyBody>(), serializer(), auth = true)

    /**
     * PUT a file region to an upload target from registerSegment. The bearer token goes only to the API host
     * (local storage: relative URL); presigned storage URLs carry their own signature and must not see it.
     * Returns the ETag header, if any.
     */
    suspend fun putBytes(target: UploadTargetDto, length: Long, open: () -> java.io.InputStream, onProgress: (Long) -> Unit = {}): String? =
        withContext(Dispatchers.IO) { putOnce(target, length, open, onProgress, retryOn401 = true) }

    private suspend fun putOnce(target: UploadTargetDto, length: Long, open: () -> java.io.InputStream, onProgress: (Long) -> Unit, retryOn401: Boolean): String? {
        val url = resolve(target.url)
        val sendToken = isApiHost(url)
        val token = if (sendToken) tokens.currentAccessToken() ?: throw ApiException.Unauthenticated() else null
        val conn = try { url.openConnection() as HttpURLConnection } catch (e: IOException) { throw ApiException.Network(e) }
        try {
            conn.requestMethod = target.method
            conn.connectTimeout = connectTimeoutMs
            conn.readTimeout = 120_000
            conn.instanceFollowRedirects = false
            conn.doOutput = true
            conn.setFixedLengthStreamingMode(length)
            conn.setRequestProperty("User-Agent", userAgent)
            target.headers.forEach { (k, v) -> if (!k.equals("content-length", true) && !k.equals("host", true)) conn.setRequestProperty(k, v) }
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            open().use { input ->
                conn.outputStream.use { out ->
                    val buf = ByteArray(256 * 1024)
                    var left = length
                    var sent = 0L
                    while (left > 0) {
                        val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
                        if (n < 0) throw IOException("source shorter than expected")
                        out.write(buf, 0, n)
                        left -= n; sent += n
                        onProgress(sent)
                    }
                }
            }
            val status = conn.responseCode
            if (status == 401 && sendToken && retryOn401) {
                conn.errorStream?.close()
                tokens.refreshAccessToken() ?: throw ApiException.Unauthenticated()
                return putOnce(target, length, open, onProgress, retryOn401 = false)
            }
            if (status !in 200..299) {
                val text = conn.errorStream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: ""
                throw httpError(status, text)
            }
            conn.inputStream?.close()
            return conn.getHeaderField("ETag")
        } catch (e: IOException) {
            throw ApiException.Network(e)
        } finally {
            conn.disconnect()
        }
    }

    /** Result of following a download URL's redirects without reading the body. */
    data class Resolved(val url: String, val needsAuth: Boolean)

    /**
     * Opens a GET for a server path or absolute URL and follows redirects by hand: the bearer token is sent to
     * the API host only, never to the storage host a redirect points to (presigned URL). `block` reads the body.
     */
    suspend fun <T> download(pathOrUrl: String, range: String? = null, block: (input: java.io.InputStream, length: Long, contentType: String?) -> T): T =
        withContext(Dispatchers.IO) {
            var url = resolve(pathOrUrl)
            var refreshed = false
            var hops = 0
            while (true) {
                val auth = isApiHost(url)
                val token = if (auth) tokens.currentAccessToken() ?: throw ApiException.Unauthenticated() else null
                val conn = try { url.openConnection() as HttpURLConnection } catch (e: IOException) { throw ApiException.Network(e) }
                try {
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = connectTimeoutMs
                    conn.readTimeout = readTimeoutMs
                    conn.setRequestProperty("User-Agent", userAgent)
                    if (range != null) conn.setRequestProperty("Range", range)
                    if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
                    val status = conn.responseCode
                    when {
                        status in 300..399 -> {
                            val loc = conn.getHeaderField("Location") ?: throw httpError(status, "")
                            if (++hops > 5) throw httpError(status, "")
                            url = URL(url, loc)
                            continue
                        }
                        status == 401 && auth && !refreshed -> {
                            refreshed = true
                            tokens.refreshAccessToken() ?: throw ApiException.Unauthenticated()
                            continue
                        }
                        status !in 200..299 -> throw httpError(status, conn.errorStream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: "")
                    }
                    return@withContext conn.inputStream.use { block(it, conn.contentLengthLong, conn.contentType) }
                } catch (e: IOException) {
                    throw ApiException.Network(e)
                } finally {
                    conn.disconnect()
                }
            }
            @Suppress("UNREACHABLE_CODE") error("unreachable")
        }

    /** Final URL to stream (after redirects) and whether that URL is on the API host (needs the token). */
    suspend fun resolvePlayable(pathOrUrl: String): Resolved {
        var final: URL? = null
        withContext(Dispatchers.IO) {
            var url = resolve(pathOrUrl)
            var hops = 0
            while (true) {
                val auth = isApiHost(url)
                val conn = url.openConnection() as HttpURLConnection
                try {
                    conn.instanceFollowRedirects = false
                    conn.connectTimeout = connectTimeoutMs
                    conn.readTimeout = readTimeoutMs
                    conn.setRequestProperty("Range", "bytes=0-0")
                    conn.setRequestProperty("User-Agent", userAgent)
                    if (auth) tokens.currentAccessToken()?.let { conn.setRequestProperty("Authorization", "Bearer $it") }
                    val status = try { conn.responseCode } catch (e: IOException) { throw ApiException.Network(e) }
                    if (status in 300..399 && hops++ < 5) {
                        url = URL(url, conn.getHeaderField("Location") ?: break)
                        continue
                    }
                    if (status == 401 && auth && hops < 5) { hops++; tokens.refreshAccessToken() ?: throw ApiException.Unauthenticated(); continue }
                    if (status !in 200..299) throw httpError(status, conn.errorStream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: "")
                    break
                } finally {
                    conn.disconnect()
                }
            }
            final = url
        }
        val u = final!!
        return Resolved(u.toString(), isApiHost(u))
    }

    fun accessToken(): String? = tokens.currentAccessToken()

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
