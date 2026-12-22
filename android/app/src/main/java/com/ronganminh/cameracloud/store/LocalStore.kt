package com.ronganminh.cameracloud.store

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.io.File

/**
 * On-device state of recordings and library files waiting for upload, so uploads survive the app being killed
 * (recovery) and continue from WorkManager. One SQLite file, accessed through this class only.
 *
 * Recording states: recording → finishing (stopped; segments still uploading, finish not yet accepted)
 *   → uploaded (server accepted finish and every segment is verified; local files deleted) | failed.
 * Segment states: pending → verified (local file deleted). Library files use the same tables (kind = "file").
 */
class LocalStore(context: Context, name: String = "local.db") {
    private val helper = object : SQLiteOpenHelper(context, name, null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                """CREATE TABLE recordings (
                    local_id TEXT PRIMARY KEY, kind TEXT NOT NULL, server_id TEXT, user_id TEXT NOT NULL,
                    status TEXT NOT NULL, dir TEXT NOT NULL, created_at INTEGER NOT NULL,
                    width INTEGER, height INTEGER, fps INTEGER, rotation INTEGER, camera TEXT,
                    segment_count INTEGER, duration_ms INTEGER, partial INTEGER NOT NULL DEFAULT 0,
                    finish_sent INTEGER NOT NULL DEFAULT 0, display_name TEXT, mime_type TEXT, size INTEGER,
                    source_uri TEXT, error TEXT)""",
            )
            db.execSQL(
                """CREATE TABLE segments (
                    local_id TEXT NOT NULL, seq INTEGER NOT NULL, path TEXT, size INTEGER NOT NULL,
                    sha256 TEXT, duration_ms INTEGER, pts_start_ms INTEGER, pts_end_ms INTEGER,
                    offset_bytes INTEGER, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                    next_try_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (local_id, seq))""",
            )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }

    private val db: SQLiteDatabase get() = helper.writableDatabase

    data class Recording(
        val localId: String,
        val kind: String, // "recording" | "file"
        val serverId: String?,
        val userId: String,
        val status: String,
        val dir: File,
        val createdAt: Long,
        val width: Int?, val height: Int?, val fps: Int?, val rotation: Int?, val camera: String?,
        val segmentCount: Int?, val durationMs: Long?, val partial: Boolean, val finishSent: Boolean,
        val displayName: String?, val mimeType: String?, val size: Long?, val sourceUri: String?, val error: String?,
    )

    data class Segment(
        val localId: String, val seq: Int, val path: String?, val size: Long, val sha256: String?,
        val durationMs: Long?, val ptsStartMs: Long?, val ptsEndMs: Long?, val offset: Long?,
        val state: String, val attempts: Int, val nextTryAt: Long,
    ) {
        val isInit get() = seq == 0
    }

    @Synchronized
    fun insertRecording(r: Recording) {
        db.insertOrThrow("recordings", null, ContentValues().apply {
            put("local_id", r.localId); put("kind", r.kind); put("server_id", r.serverId); put("user_id", r.userId)
            put("status", r.status); put("dir", r.dir.absolutePath); put("created_at", r.createdAt)
            put("width", r.width); put("height", r.height); put("fps", r.fps); put("rotation", r.rotation); put("camera", r.camera)
            put("segment_count", r.segmentCount); put("duration_ms", r.durationMs); put("partial", if (r.partial) 1 else 0)
            put("finish_sent", if (r.finishSent) 1 else 0); put("display_name", r.displayName); put("mime_type", r.mimeType)
            put("size", r.size); put("source_uri", r.sourceUri); put("error", r.error)
        })
    }

    /**
     * A picked/auto-backed-up file and all its chunks in one transaction: the uploader must never see the file
     * (status "finishing", segment_count N) before its chunks exist, or it would finish it with nothing pending.
     */
    @Synchronized
    fun insertFile(r: Recording, chunks: List<Segment>) {
        db.beginTransaction()
        try {
            insertRecording(r)
            chunks.forEach { insertSegment(it) }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    @Synchronized
    fun updateRecording(localId: String, values: ContentValues) {
        db.update("recordings", values, "local_id = ?", arrayOf(localId))
    }

    fun markStopped(localId: String, segmentCount: Int, durationMs: Long, partial: Boolean) = updateRecording(localId, ContentValues().apply {
        put("status", "finishing"); put("segment_count", segmentCount); put("duration_ms", durationMs); put("partial", if (partial) 1 else 0)
    })

    fun markFinishSent(localId: String) = updateRecording(localId, ContentValues().apply { put("finish_sent", 1) })
    fun setStatus(localId: String, status: String, error: String? = null) =
        updateRecording(localId, ContentValues().apply { put("status", status); put("error", error) })

    @Synchronized
    fun recording(localId: String): Recording? =
        db.query("recordings", null, "local_id = ?", arrayOf(localId), null, null, null).use { c -> if (c.moveToFirst()) c.toRecording() else null }

    @Synchronized
    fun recordings(userId: String? = null): List<Recording> =
        db.query("recordings", null, if (userId != null) "user_id = ?" else null, userId?.let { arrayOf(it) }, null, null, "created_at DESC")
            .use { c -> buildList { while (c.moveToNext()) add(c.toRecording()) } }

    @Synchronized
    fun deleteRecording(localId: String) {
        recording(localId)?.dir?.deleteRecursively()
        db.delete("segments", "local_id = ?", arrayOf(localId))
        db.delete("recordings", "local_id = ?", arrayOf(localId))
    }

    @Synchronized
    fun insertSegment(s: Segment) {
        db.insertWithOnConflict("segments", null, ContentValues().apply {
            put("local_id", s.localId); put("seq", s.seq); put("path", s.path); put("size", s.size); put("sha256", s.sha256)
            put("duration_ms", s.durationMs); put("pts_start_ms", s.ptsStartMs); put("pts_end_ms", s.ptsEndMs)
            put("offset_bytes", s.offset); put("state", s.state); put("attempts", s.attempts); put("next_try_at", s.nextTryAt)
        }, SQLiteDatabase.CONFLICT_REPLACE)
    }

    @Synchronized
    fun segments(localId: String): List<Segment> =
        db.query("segments", null, "local_id = ?", arrayOf(localId), null, null, "seq").use { c -> buildList { while (c.moveToNext()) add(c.toSegment()) } }

    /** Segments waiting for upload whose retry time has come, oldest recording first, init before media. */
    @Synchronized
    fun dueSegments(userId: String, now: Long, limit: Int): List<Segment> = db.rawQuery(
        """SELECT s.* FROM segments s JOIN recordings r ON r.local_id = s.local_id
           WHERE s.state = 'pending' AND s.next_try_at <= ? AND r.user_id = ? AND r.server_id IS NOT NULL
             AND r.status IN ('recording','finishing')
           ORDER BY r.created_at, s.seq LIMIT ?""",
        arrayOf(now.toString(), userId, limit.toString()),
    ).use { c -> buildList { while (c.moveToNext()) add(c.toSegment()) } }

    @Synchronized
    fun pendingStats(): Pair<Int, Long> = db.rawQuery(
        "SELECT COUNT(*), COALESCE(SUM(size),0) FROM segments WHERE state = 'pending'", null,
    ).use { c -> c.moveToFirst(); c.getInt(0) to c.getLong(1) }

    @Synchronized
    fun pendingStats(localId: String): Pair<Int, Long> = db.rawQuery(
        "SELECT COUNT(*), COALESCE(SUM(size),0) FROM segments WHERE state = 'pending' AND local_id = ?", arrayOf(localId),
    ).use { c -> c.moveToFirst(); c.getInt(0) to c.getLong(1) }

    @Synchronized
    fun hasWork(userId: String): Boolean = db.rawQuery(
        """SELECT 1 FROM recordings WHERE user_id = ? AND status IN ('recording','finishing') LIMIT 1""", arrayOf(userId),
    ).use { it.moveToFirst() }

    /** Failed recording/file: try again from the segments still pending. */
    @Synchronized
    fun retry(localId: String) {
        db.update("segments", ContentValues().apply { put("attempts", 0); put("next_try_at", 0) }, "local_id = ? AND state = 'pending'", arrayOf(localId))
        db.update("recordings", ContentValues().apply { put("status", "finishing"); putNull("error") }, "local_id = ? AND status = 'failed'", arrayOf(localId))
    }

    /** Deletes every local row and file of one account (after the account was deleted). */
    @Synchronized
    fun deleteUser(userId: String) {
        recordings(userId).forEach { deleteRecording(it.localId) }
    }

    fun markSegmentVerified(localId: String, seq: Int) = updateSegment(localId, seq, ContentValues().apply {
        put("state", "verified"); putNull("path")
    })

    fun markSegmentRetry(localId: String, seq: Int, attempts: Int, nextTryAt: Long) = updateSegment(localId, seq, ContentValues().apply {
        put("attempts", attempts); put("next_try_at", nextTryAt)
    })

    @Synchronized
    private fun updateSegment(localId: String, seq: Int, v: ContentValues) {
        db.update("segments", v, "local_id = ? AND seq = ?", arrayOf(localId, seq.toString()))
    }

    private fun Cursor.str(n: String): String? = getColumnIndexOrThrow(n).let { if (isNull(it)) null else getString(it) }
    private fun Cursor.int(n: String): Int? = getColumnIndexOrThrow(n).let { if (isNull(it)) null else getInt(it) }
    private fun Cursor.long(n: String): Long? = getColumnIndexOrThrow(n).let { if (isNull(it)) null else getLong(it) }

    private fun Cursor.toRecording() = Recording(
        localId = str("local_id")!!, kind = str("kind")!!, serverId = str("server_id"), userId = str("user_id")!!,
        status = str("status")!!, dir = File(str("dir")!!), createdAt = long("created_at")!!,
        width = int("width"), height = int("height"), fps = int("fps"), rotation = int("rotation"), camera = str("camera"),
        segmentCount = int("segment_count"), durationMs = long("duration_ms"), partial = int("partial") == 1,
        finishSent = int("finish_sent") == 1, displayName = str("display_name"), mimeType = str("mime_type"), size = long("size"),
        sourceUri = str("source_uri"), error = str("error"),
    )

    private fun Cursor.toSegment() = Segment(
        localId = str("local_id")!!, seq = int("seq")!!, path = str("path"), size = long("size")!!, sha256 = str("sha256"),
        durationMs = long("duration_ms"), ptsStartMs = long("pts_start_ms"), ptsEndMs = long("pts_end_ms"), offset = long("offset_bytes"),
        state = str("state")!!, attempts = int("attempts")!!, nextTryAt = long("next_try_at")!!,
    )
}
