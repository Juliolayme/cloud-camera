package com.ronganminh.cameracloud.ui.library

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.api.ApiClient
import com.ronganminh.cameracloud.api.RecordingDto
import com.ronganminh.cameracloud.store.LocalStore
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.Format
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Recordings on this phone (upload progress) and on the server, like the iOS Library. Tap → details. */
@Composable
fun LibraryScreen(app: CloudCameraApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by app.auth.session.collectAsStateWithLifecycle()
    val userId = session?.user?.id
    var local by remember { mutableStateOf(emptyList<LocalStore.Recording>()) }
    var server by remember { mutableStateOf(emptyList<RecordingDto>()) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var openServer by rememberSaveable { mutableStateOf<String?>(null) }
    var openLocal by rememberSaveable { mutableStateOf<String?>(null) }

    fun refreshLocal() { local = userId?.let { app.store.recordings(it).filter { r -> r.kind == "recording" } }.orEmpty() }
    suspend fun loadServer() {
        loading = true
        try {
            server = app.auth.api.recordings().recordings.filter { it.mode != "file" }
            error = null
        } catch (e: Exception) {
            error = ErrorText.of(context, e)
        } finally { loading = false }
    }

    if (openServer != null || openLocal != null) {
        BackHandler { openServer = null; openLocal = null; scope.launch { loadServer() } }
        RecordingDetail(app, serverId = openServer ?: local.firstOrNull { it.localId == openLocal }?.serverId, localId = openLocal) {
            openServer = null; openLocal = null; refreshLocal(); scope.launch { loadServer() }
        }
        return
    }

    LaunchedEffect(Unit) {
        launch { loadServer() }
        while (true) { refreshLocal(); delay(2000) }
    }

    LazyColumn(Modifier.fillMaxSize().testTag("library")) {
        item {
            Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.tab_library), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                IconButton(onClick = { scope.launch { loadServer() } }, enabled = !loading) { Icon(Icons.Outlined.Refresh, stringResource(R.string.refresh)) }
            }
        }
        item { SectionTitle(stringResource(R.string.lib_on_phone, local.size)) }
        if (local.isEmpty()) item { Muted(stringResource(R.string.lib_none)) }
        items(local, key = { "l" + it.localId }) { r ->
            LocalRow(app, r, Modifier.clickable { openLocal = r.localId })
        }
        item { SectionTitle(stringResource(R.string.lib_on_server)) }
        error?.let { item { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp, 4.dp)) } }
        if (server.isEmpty() && error == null && !loading) item { Muted(stringResource(R.string.lib_none)) }
        items(server, key = { "s" + it.id }) { r ->
            ServerRow(app.auth.api, r, Modifier.clickable { openServer = r.id }.testTag("server-row"))
        }
    }
}

@Composable
internal fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.secondary, modifier = Modifier.padding(16.dp, 16.dp, 16.dp, 6.dp))
}

@Composable
internal fun Muted(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp, 4.dp))
}

@Composable
internal fun localStatus(status: String): String = stringResource(
    when (status) {
        "recording" -> R.string.st_recording
        "finishing" -> R.string.st_uploading
        "uploaded" -> R.string.st_uploaded
        else -> R.string.st_failed
    },
)

@Composable
private fun LocalRow(app: CloudCameraApp, r: LocalStore.Recording, modifier: Modifier) {
    val segs = remember(r) { app.store.segments(r.localId) }
    val done = segs.count { it.state == "verified" }
    Column(modifier.fillMaxWidth().padding(16.dp, 8.dp)) {
        Row {
            Text(Format.dateTime(r.createdAt), modifier = Modifier.weight(1f))
            Text(localStatus(r.status), style = MaterialTheme.typography.labelMedium,
                color = if (r.status == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.secondary)
        }
        Text("${r.width}×${r.height}@${r.fps} · ${Format.duration(r.durationMs ?: 0)} · segment $done/${segs.size}",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (r.status == "finishing" && segs.isNotEmpty()) LinearProgressIndicator(progress = { done.toFloat() / segs.size }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
    }
    HorizontalDivider()
}

@Composable
internal fun verdictText(v: String?): String? = when (v) {
    "PASS_1080P_60" -> "1080p60 ✓"
    "PASS_1080P_30" -> "1080p30 ✓"
    "BELOW_TARGET" -> stringResource(R.string.verdict_below)
    "VALIDATION_FAILED" -> stringResource(R.string.verdict_failed)
    else -> null
}

@Composable
private fun ServerRow(api: ApiClient, r: RecordingDto, modifier: Modifier) {
    Row(modifier.fillMaxWidth().padding(16.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Thumbnail(api, r.id, Modifier.size(96.dp, 54.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(Format.isoDateTime(r.createdAt))
            Text(
                listOfNotNull(
                    "${r.width ?: 0}×${r.height ?: 0}@${(r.targetFps ?: 0.0).toInt()}",
                    r.duration?.let { Format.duration((it * 1000).toLong()) },
                    r.fileSize?.let { Format.bytes(it) },
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(verdictText(r.validationStatus) ?: serverStatus(r.status), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
        }
    }
    HorizontalDivider()
}

@Composable
internal fun serverStatus(s: String): String = stringResource(
    when (s) {
        "recording", "created" -> R.string.st_recording
        "finishing", "uploading", "completing" -> R.string.st_uploading
        "assembling", "validating", "completed" -> R.string.st_processing
        "validated" -> R.string.st_ready
        "aborted" -> R.string.st_aborted
        else -> R.string.st_failed
    },
)

/** Server thumbnail (JPEG from ffmpeg), cached in memory for the session. */
@Composable
internal fun Thumbnail(api: ApiClient, id: String, modifier: Modifier) {
    val bmp by produceState<Bitmap?>(ThumbCache.get(id), id) {
        if (value == null) value = runCatching {
            api.download("/api/recordings/$id/thumbnail") { input, _, _ -> BitmapFactory.decodeStream(input) }
        }.getOrNull()?.also { ThumbCache.put(id, it) }
    }
    Box(modifier.clip(RoundedCornerShape(4.dp)).background(MaterialTheme.colorScheme.surfaceVariant), contentAlignment = Alignment.Center) {
        bmp?.let { Image(it.asImageBitmap(), null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
    }
}

internal object ThumbCache {
    private val cache = android.util.LruCache<String, Bitmap>(60)
    fun get(id: String): Bitmap? = cache.get(id)
    fun put(id: String, b: Bitmap) { cache.put(id, b) }
}

@Composable
internal fun InfoRow(k: String, v: String) {
    Row(Modifier.fillMaxWidth().padding(16.dp, 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(k, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.width(12.dp))
        Text(v, style = MaterialTheme.typography.bodySmall)
    }
}
