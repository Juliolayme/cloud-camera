package com.ronganminh.cameracloud.api

import kotlinx.serialization.Serializable

@Serializable
data class ClientInfoDto(
    val model: String? = null,
    val osVersion: String? = null,
    val appVersion: String? = null,
    val qualityMode: String? = null,
    val formatDescription: String? = null,
    val codec: String? = null,
)

@Serializable
data class CreateRecordingRequest(
    val width: Int,
    val height: Int,
    val targetFps: Double,
    val videoBitrate: Int,
    val audio: Boolean,
    val segmentIntervalSec: Int? = null,
    val clientInfo: ClientInfoDto? = null,
)

@Serializable
data class ValidationVideoDto(val codec: String? = null, val width: Int? = null, val height: Int? = null, val measuredFps: Double? = null, val avgFrameRate: Double? = null)

@Serializable
data class ValidationReportDto(val verdict: String? = null, val reasons: List<String>? = null, val video: ValidationVideoDto? = null, val rawError: String? = null)

@Serializable
data class RecordingDto(
    val id: String,
    val status: String,
    val mode: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val targetFps: Double? = null,
    val actualTrackFps: Double? = null,
    val verifiedAvgFps: Double? = null,
    val bitrate: Int? = null,
    val duration: Double? = null,
    val fileSize: Long? = null,
    val createdAt: String,
    val completedAt: String? = null,
    val validationStatus: String? = null,
    val validationReport: ValidationReportDto? = null,
    val uploadedBytes: Long? = null,
    val errorMessage: String? = null,
    val segmentIntervalSec: Int? = null,
    val originalName: String? = null,
    /** Files: "manual" or "auto" (Auto backup). */
    val backupSource: String? = null,
    val mimeType: String? = null,
    val segmentCount: Int? = null,
    val segmentsVerified: Int? = null,
    val partial: Boolean? = null,
)

@Serializable
data class CreateRecordingResponse(val recording: RecordingDto, val segmentIntervalSec: Int? = null, val heartbeatIntervalSec: Int? = null)

@Serializable
data class RecordingsListResponse(val recordings: List<RecordingDto>)

@Serializable
data class RegisterSegmentRequest(
    val seq: Int,
    val kind: String,
    val size: Long,
    val durationMs: Long? = null,
    val ptsStartMs: Long? = null,
    val ptsEndMs: Long? = null,
    val sha256: String? = null,
)

@Serializable
data class SegmentDto(val seq: Int, val status: String, val size: Long? = null)

@Serializable
data class UploadTargetDto(val url: String, val method: String = "PUT", val headers: Map<String, String> = emptyMap(), val expiresAt: String? = null)

@Serializable
data class RegisterSegmentResponse(val segment: SegmentDto? = null, val upload: UploadTargetDto? = null, val alreadyVerified: Boolean? = null)

@Serializable
data class ConfirmSegmentRequest(val etag: String? = null)

@Serializable
data class ConfirmSegmentResponse(val segment: SegmentDto? = null)

@Serializable
data class LiveStatsDto(
    val elapsedMs: Long,
    val measuredFps: Double? = null,
    val droppedFrames: Int? = null,
    val pendingBytes: Long,
    val pendingSegments: Int,
    val uploadedBytes: Long,
    val uploadMbps: Double? = null,
    val batteryLevel: Double? = null,
    val lowPowerMode: Boolean? = null,
    val thermalState: String? = null,
    val freeDiskBytes: Long? = null,
    val network: String? = null,
    val lastSegmentSeq: Int? = null,
)

@Serializable
data class FinishRequest(val segmentCount: Int, val durationMs: Long? = null, val partial: Boolean? = null)

@Serializable
data class FinishResponse(val recording: RecordingDto, val assembling: Boolean? = null)

@Serializable
data class RecordingEnvelope(val recording: RecordingDto)

@Serializable
data class PlaybackResponse(val type: String, val url: String? = null, val live: Boolean? = null)

@Serializable
data class CreateFileRequest(
    val name: String,
    val contentType: String,
    val size: Long,
    val mediaType: String,
    val takenAt: String? = null,
    val clientInfo: Map<String, String>? = null,
    /** "manual" (picked by the user) or "auto" (Settings › Auto backup); the admin filters and switches by it. */
    val source: String = "manual",
)

@Serializable
data class CreateFileResponse(val recording: RecordingDto, val chunkSize: Int)
