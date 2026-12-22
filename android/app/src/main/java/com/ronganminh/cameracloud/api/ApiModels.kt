package com.ronganminh.cameracloud.api

import kotlinx.serialization.Serializable

// Mirrors the server's /api/v1 contract (lib/server/v1.ts, app/api/v1/**) and the iOS APIModels.swift.
// Unknown fields are ignored (ApiJson.ignoreUnknownKeys), so the server can add fields without breaking us.

@Serializable
data class DeviceInfoDto(
    val deviceId: String,
    val model: String? = null,
    val osVersion: String? = null,
    val appVersion: String? = null,
    val name: String? = null,
)

@Serializable
data class LoginRequest(val username: String, val password: String, val device: DeviceInfoDto)

@Serializable
data class TokensDto(
    val accessToken: String,
    val accessTokenExpiresAt: String,
    val refreshToken: String,
    val refreshTokenExpiresAt: String,
    val tokenType: String = "Bearer",
)

@Serializable
data class UserDto(val id: String, val username: String, val role: String)

@Serializable
data class DeviceDto(
    val id: String,
    val userId: String? = null,
    val username: String? = null,
    val model: String? = null,
    val osVersion: String? = null,
    val appVersion: String? = null,
    val name: String? = null,
    val registeredAt: String? = null,
    val lastSeenAt: String? = null,
    val revoked: Boolean = false,
)

@Serializable
data class LoginResponse(val user: UserDto, val device: DeviceDto, val tokens: TokensDto)

@Serializable
data class RefreshRequest(val refreshToken: String)

@Serializable
data class RefreshResponse(val tokens: TokensDto)

@Serializable
data class OkResponse(val ok: Boolean? = null, val deleted: Boolean? = null)

@Serializable
data class QualityModeDto(val width: Int, val height: Int, val frameRate: Int, val videoBitsPerSecond: Int)

@Serializable
data class MeResponse(
    val user: UserDto,
    val device: DeviceDto? = null,
    val storage: Storage? = null,
    val settings: Settings,
    /** Admin switches for this account; older servers omit it (= both allowed). */
    val backup: Backup = Backup(),
) {
    @Serializable
    data class Backup(val manual: Boolean = true, val auto: Boolean = true)

    @Serializable
    data class Settings(
        val segmentIntervalSec: Int,
        val qualityModes: Map<String, QualityModeDto> = emptyMap(),
        val storageBackend: String? = null,
    )

    /** quotaBytes null = unlimited. */
    @Serializable
    data class Storage(val usedBytes: Long, val quotaBytes: Long? = null)
}

/** Admin › accounts: one row of GET /api/admin/users (only the fields the app shows). */
@Serializable
data class AdminUserDto(
    val id: String,
    val username: String,
    val role: String,
    val disabled: Boolean = false,
    val manualBackup: Boolean = true,
    val autoBackup: Boolean = true,
)

@Serializable
data class AdminUsersResponse(val users: List<AdminUserDto>)

@Serializable
data class AdminUserResponse(val user: AdminUserDto? = null)

@Serializable
data class BackupSwitchRequest(val manualBackup: Boolean? = null, val autoBackup: Boolean? = null)

/** Error body of every non-2xx response: { error, code, details? }. */
@Serializable
data class ApiErrorBody(val error: String? = null, val code: String? = null)
