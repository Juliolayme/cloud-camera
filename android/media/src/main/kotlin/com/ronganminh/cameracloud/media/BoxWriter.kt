package com.ronganminh.cameracloud.media

import java.io.ByteArrayOutputStream

/** Big-endian ISO-BMFF box builder. `box("moov") { … }` writes the size once the children are known. */
class BoxWriter {
    private val out = ByteArrayOutputStream()

    val size: Int get() = out.size()

    fun u8(v: Int) = apply { out.write(v and 0xFF) }
    fun u16(v: Int) = apply { u8(v ushr 8); u8(v) }
    fun u24(v: Int) = apply { u8(v ushr 16); u16(v) }
    fun u32(v: Long) = apply { u16((v ushr 16).toInt()); u16(v.toInt()) }
    fun u32(v: Int) = u32(v.toLong() and 0xFFFFFFFFL)
    fun u64(v: Long) = apply { u32(v ushr 32); u32(v and 0xFFFFFFFFL) }
    fun bytes(b: ByteArray) = apply { out.write(b) }
    fun zeros(n: Int) = apply { repeat(n) { u8(0) } }
    fun fourcc(s: String) = apply {
        require(s.length == 4) { "fourcc $s" }
        s.forEach { u8(it.code) }
    }

    fun box(type: String, body: BoxWriter.() -> Unit) = apply {
        val inner = BoxWriter().apply(body).toByteArray()
        u32(8 + inner.size)
        fourcc(type)
        bytes(inner)
    }

    /** Full box: version + 24-bit flags. */
    fun fullBox(type: String, version: Int, flags: Int, body: BoxWriter.() -> Unit) =
        box(type) { u8(version); u24(flags); body() }

    fun toByteArray(): ByteArray = out.toByteArray()
}
