package com.ronganminh.cameracloud.api

/** Every failure of an API call. `code` is the server's machine code (e.g. QUOTA_EXCEEDED) or a local one. */
sealed class ApiException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    abstract val code: String

    /** Non-2xx answer. `message` is the server's text; UIs map `code` to localized text. */
    class Http(val status: Int, override val code: String, serverMessage: String) : ApiException(serverMessage)

    class Network(cause: Throwable) : ApiException(cause.message ?: cause.javaClass.simpleName, cause) {
        override val code get() = "NETWORK"
    }

    class Decoding(cause: Throwable) : ApiException(cause.message ?: "Invalid response", cause) {
        override val code get() = "BAD_RESPONSE"
    }

    /** No session, or the refresh token was refused: the user must sign in again. */
    class Unauthenticated : ApiException("Session expired") {
        override val code get() = "UNAUTHENTICATED"
    }
}
