package com.ronganminh.cameracloud.core

import kotlin.coroutines.cancellation.CancellationException

/** Best-effort cleanup or notification: failures are ignored on purpose (cancellation still propagates). */
inline fun ignoreErrors(block: () -> Unit) {
    try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
    }
}
