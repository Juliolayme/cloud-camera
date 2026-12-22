package com.ronganminh.cameracloud.ui.library

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.api.PlaybackResponse
import com.ronganminh.cameracloud.api.RecordingDto
import com.ronganminh.cameracloud.library.MediaExport
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.Format
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.Locale

/** Details of one recording (server and/or local): player, upload state, save/share, abort, delete local copy. */
@Composable
fun RecordingDetail(app: CloudCameraApp, serverId: String?, localId: String?, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var detail by remember { mutableStateOf<RecordingDto?>(null) }
    var playback by remember { mutableStateOf<PlaybackResponse?>(null) }
    var playUrl by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var local by remember { mutableStateOf(localId?.let { app.store.recording(it) }) }
    var confirmAbort by remember { mutableStateOf(false) }
    var confirmDeleteLocal by remember { mutableStateOf(false) }

    suspend fun load() {
        local = localId?.let { app.store.recording(it) }
        val id = serverId ?: local?.serverId ?: return
        try {
            detail = app.auth.api.recording(id).recording
            val p = app.auth.api.playback(id)
            playback = p
            val u = p.url
            if (u != null && p.type == "hls") playUrl = app.auth.api.resolve(u).toString() to true
            else if (u != null && p.type == "mp4") playUrl = app.auth.api.resolvePlayable(u).url to false
            error = null
        } catch (e: Exception) {
            error = ErrorText.of(context, e)
        }
    }
    LaunchedEffect(serverId, localId) { load() }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag("detail")) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose, modifier = Modifier.testTag("back")) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.back)) }
            Text(stringResource(R.string.lib_detail), style = MaterialTheme.typography.titleLarge)
        }
        playUrl?.let { (url, hls) ->
            VideoPlayer(app.auth.api, url, hls, Modifier.fillMaxWidth().aspectRatio(16f / 9f))
        }
        if (playback?.type == "none") SectionTitle(stringResource(R.string.lib_not_playable))
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp)) }

        local?.let { l ->
            val segs = app.store.segments(l.localId)
            SectionTitle(stringResource(R.string.lib_on_phone_one))
            InfoRow(stringResource(R.string.lib_state), localStatus(l.status))
            InfoRow(stringResource(R.string.lib_created), Format.dateTime(l.createdAt))
            InfoRow(stringResource(R.string.lib_format), "${l.width}×${l.height}@${l.fps} · ${l.camera ?: ""} · ${l.rotation ?: 0}°")
            InfoRow("Segment", stringResource(R.string.lib_segments_done, segs.count { it.state == "verified" }, segs.size,
                Format.bytes(segs.filter { it.state == "pending" }.sumOf { it.size })))
            l.error?.let { InfoRow(stringResource(R.string.lib_error), it) }
            Row(Modifier.padding(16.dp, 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (l.status == "failed") Button(onClick = { app.store.retry(l.localId); app.uploader.kick(); local = app.store.recording(l.localId) }) {
                    Text(stringResource(R.string.retry_upload))
                }
                if (l.status == "uploaded" || l.status == "failed") OutlinedButton(onClick = { confirmDeleteLocal = true }) {
                    Text(stringResource(R.string.lib_delete_local))
                }
            }
        }

        detail?.let { d ->
            SectionTitle(stringResource(R.string.lib_on_server))
            InfoRow(stringResource(R.string.lib_state), serverStatus(d.status))
            InfoRow(stringResource(R.string.lib_created), Format.isoDateTime(d.createdAt))
            d.duration?.let { InfoRow(stringResource(R.string.lib_duration), Format.duration((it * 1000).toLong())) }
            d.fileSize?.let { InfoRow(stringResource(R.string.lib_size), Format.bytes(it)) }
            verdictText(d.validationStatus)?.let { InfoRow(stringResource(R.string.lib_check), it) }
            d.validationReport?.video?.let { v ->
                InfoRow(stringResource(R.string.lib_result), String.format(Locale.ROOT, "%d×%d %s · %.2f fps", v.width ?: 0, v.height ?: 0, v.codec ?: "", v.measuredFps ?: 0.0))
            }
            if (d.partial == true) InfoRow(stringResource(R.string.lib_partial), "✓")
            d.errorMessage?.let { InfoRow(stringResource(R.string.lib_error), it) }
            if (d.status in setOf("validated", "completed", "validating")) SaveShare(app, d)
            if (d.status in setOf("recording", "finishing", "created") && local?.status != "recording") {
                OutlinedButton(onClick = { confirmAbort = true }, modifier = Modifier.padding(16.dp, 8.dp)) { Text(stringResource(R.string.lib_abort)) }
            }
        }
    }

    if (confirmAbort) AlertDialog(
        onDismissRequest = { confirmAbort = false },
        title = { Text(stringResource(R.string.lib_abort)) },
        text = { Text(stringResource(R.string.lib_abort_text)) },
        confirmButton = {
            TextButton(onClick = {
                confirmAbort = false
                scope.launch {
                    val id = detail?.id ?: return@launch
                    try {
                        app.auth.api.abort(id)
                        local?.let { app.store.setStatus(it.localId, "failed", "ABORTED") }
                    } catch (e: Exception) { error = ErrorText.of(context, e) }
                    load()
                }
            }) { Text(stringResource(R.string.lib_abort_confirm), color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = { confirmAbort = false }) { Text(stringResource(R.string.cancel)) } },
    )
    if (confirmDeleteLocal) AlertDialog(
        onDismissRequest = { confirmDeleteLocal = false },
        title = { Text(stringResource(R.string.lib_delete_local)) },
        text = { Text(stringResource(R.string.lib_delete_local_text)) },
        confirmButton = {
            TextButton(onClick = { confirmDeleteLocal = false; local?.let { app.store.deleteRecording(it.localId) }; onClose() }) {
                Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = { TextButton(onClick = { confirmDeleteLocal = false }) { Text(stringResource(R.string.cancel)) } },
    )
}

/** "Save to gallery" / "Share…" with download progress and cancel. */
@Composable
internal fun SaveShare(app: CloudCameraApp, d: RecordingDto) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var progress by remember { mutableStateOf<Float?>(null) }
    var job by remember { mutableStateOf<Job?>(null) }
    var message by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val name = MediaExport.fileName(d.originalName, d.createdAt, d.mimeType)
    val savedText = stringResource(R.string.saved_to_gallery)
    val noSpace = stringResource(R.string.no_space_phone, Format.bytes(d.fileSize ?: 0))
    val needPerm = stringResource(R.string.gallery_permission)

    fun enoughSpace(): Boolean = (d.fileSize ?: 0) + 200_000_000L < app.stats.freeDiskBytes()

    fun save() {
        if (!enoughSpace()) { message = noSpace to true; return }
        job = scope.launch {
            progress = 0f
            try {
                MediaExport.saveToGallery(context, app.auth.api, d.id, d.mimeType, name) { progress = it }
                message = savedText to false
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                message = ErrorText.of(context, e) to true
            } finally { progress = null; job = null }
        }
    }
    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) save() else message = needPerm to true }

    SectionTitle(stringResource(R.string.get_to_phone))
    Row(Modifier.padding(16.dp, 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val canGallery = d.mimeType == null || d.mimeType.startsWith("video/") || d.mimeType.startsWith("image/")
        if (canGallery) Button(enabled = job == null, onClick = {
            message = null
            if (MediaExport.needsLegacyPermission() &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
            ) permLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE) else save()
        }, modifier = Modifier.testTag("save-gallery")) { Text(stringResource(R.string.save_to_gallery)) }
        OutlinedButton(enabled = job == null, onClick = {
            message = null
            if (!enoughSpace()) { message = noSpace to true; return@OutlinedButton }
            job = scope.launch {
                progress = 0f
                try {
                    val intent = MediaExport.shareIntent(context, app.auth.api, d.id, d.mimeType, name) { progress = it }
                    context.startActivity(intent)
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    message = ErrorText.of(context, e) to true
                } finally { progress = null; job = null }
            }
        }) { Text(stringResource(R.string.share)) }
    }
    progress?.let { p ->
        Row(Modifier.padding(16.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
            LinearProgressIndicator(progress = { p }, modifier = Modifier.weight(1f))
            Text(" ${(p * 100).toInt()}%", style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = { job?.cancel() }) { Text(stringResource(R.string.cancel)) }
        }
    }
    message?.let { (m, isError) ->
        Text(m, color = if (isError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary, modifier = Modifier.padding(16.dp, 4.dp))
    }
    d.fileSize?.let { Text(stringResource(R.string.needs_space, Format.bytes(it)), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(16.dp, 0.dp)) }
}
