package com.ronganminh.cameracloud

import com.ronganminh.cameracloud.auth.KeyValue
import com.ronganminh.cameracloud.auth.SecretCipher
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList

class MapKeyValue : KeyValue {
    val map = HashMap<String, String>()
    override fun getString(key: String): String? = map[key]
    override fun putString(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

/** Reversible stand-in for the Keystore cipher (Android Keystore is not available on the JVM). */
class XorCipher : SecretCipher {
    override fun encrypt(plain: ByteArray) = byteArrayOf(1) + plain.map { (it.toInt() xor 0x5A).toByte() }
    override fun decrypt(sealed: ByteArray): ByteArray {
        require(sealed.isNotEmpty() && sealed[0] == 1.toByte()) { "bad" }
        return sealed.drop(1).map { (it.toInt() xor 0x5A).toByte() }.toByteArray()
    }
}

data class Recorded(val method: String, val path: String, val authorization: String?, val body: String)

/** Tiny local HTTP server: route → (status, body). Records every request. */
class FakeServer(
    private val headers: (Recorded) -> Map<String, String> = { emptyMap() },
    private val handler: (Recorded) -> Pair<Int, String>,
) : AutoCloseable {
    val requests = CopyOnWriteArrayList<Recorded>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex: HttpExchange ->
            val rec = Recorded(
                ex.requestMethod,
                ex.requestURI.path,
                ex.requestHeaders.getFirst("Authorization"),
                ex.requestBody.readBytes().toString(Charsets.UTF_8),
            )
            requests.add(rec)
            val (status, body) = handler(rec)
            val bytes = body.toByteArray()
            ex.responseHeaders.add("Content-Type", "application/json")
            headers(rec).forEach { (k, v) -> ex.responseHeaders.add(k, v) }
            ex.sendResponseHeaders(status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
            if (bytes.isNotEmpty()) ex.responseBody.use { it.write(bytes) } else ex.close()
        }
        start()
    }
    val baseUrl = "http://127.0.0.1:${server.address.port}"
    override fun close() = server.stop(0)
}
