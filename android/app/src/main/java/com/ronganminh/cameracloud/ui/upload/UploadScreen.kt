package com.ronganminh.cameracloud.ui.upload

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.library.DeviceMedia
import com.ronganminh.cameracloud.upload.AutoBackupWorker
import com.ronganminh.cameracloud.api.RecordingDto
import com.ronganminh.cameracloud.store.LocalStore
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.Format
import com.ronganminh.cameracloud.ui.library.Muted
import com.ronganminh.cameracloud.ui.library.SaveShare
import com.ronganminh.cameracloud.ui.library.SectionTitle
import com.ronganminh.cameracloud.ui.library.localStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

/**
 * "Upload": asks for photo/video access, then opens the system Photo Picker; picked items upload in chunks.
 */
@Composable
fun UploadScreen(app: CloudCameraApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by app.auth.session.collectAsStateWithLifecycle()
    val userId = session?.user?.id
    val up by app.uploader.state.collectAsStateWithLifecycle()
    var items by remember { mutableStateOf(emptyList<LocalStore.Recording>()) }
    var adding by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf<String?>(null) }
    var fetching by remember { mutableStateOf<RecordingDto?>(null) }
    // Admin › accounts can switch manual upload off for this account (the server refuses it too).
    var manualAllowed by remember { mutableStateOf(true) }
    LaunchedEffect(userId) { try { manualAllowed = app.auth.api.me().backup.manual } catch (_: Exception) { } }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(50)) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        adding += uris.size
        scope.launch {
            for (u in uris) {
                try { app.files.add(u); error = null } catch (e: Exception) { error = ErrorText.of(context, e) }
                adding--
            }
        }
    }

    val mediaPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (DeviceMedia.access(context) != DeviceMedia.Access.None && app.autoBackup.enabled) AutoBackupWorker.schedule(context, app.autoBackup)
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
    }

    fetching?.let { d ->
        BackHandler { fetching = null }
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.padding(16.dp)) {
                Text(d.originalName ?: stringResource(R.string.file), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = { fetching = null }) { Text(stringResource(R.string.done)) }
            }
            SaveShare(app, d)
        }
        return
    }

    LaunchedEffect(userId) {
        while (true) {
            items = userId?.let { app.store.recordings(it).filter { r -> r.kind == "file" } }.orEmpty()
            delay(1000)
        }
    }

    LazyColumn(Modifier.fillMaxSize().testTag("upload")) {
        item {
            Text(stringResource(R.string.tab_upload), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.padding(16.dp, 12.dp))
            Text(stringResource(R.string.upload_intro), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp, 0.dp))
            if (manualAllowed) {
                Button(
                    onClick = {
                        // Ask for photo/video access first (it also powers Settings › Auto backup), then open the picker.
                        if (DeviceMedia.access(context) == DeviceMedia.Access.None) mediaPermission.launch(DeviceMedia.permissions())
                        else picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                    },
                    modifier = Modifier.padding(16.dp).testTag("pick"),
                ) { Text(stringResource(R.string.upload_pick)) }
            } else {
                Text(stringResource(R.string.manual_backup_disabled), color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp))
            }
            if (adding > 0) Muted(stringResource(R.string.upload_adding, adding))
            if (items.any { it.status == "finishing" }) Muted(stringResource(R.string.upload_background_note))
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp, 4.dp)) }
            SectionTitle(stringResource(R.string.upload_files, items.size))
            if (items.isEmpty()) Muted(stringResource(R.string.upload_none))
        }
        items(items, key = { it.localId }) { r ->
            val segs = remember(r, items) { app.store.segments(r.localId) }
            val done = segs.count { it.state == "verified" }
            val remaining = segs.filter { it.state == "pending" }.sumOf { it.size }
            Column(
                Modifier.fillMaxWidth().clickable(enabled = r.status == "uploaded" && r.serverId != null) {
                    scope.launch {
                        try { fetching = app.auth.api.recording(r.serverId!!).recording } catch (e: Exception) { error = ErrorText.of(context, e) }
                    }
                }.padding(16.dp, 8.dp),
            ) {
                Row {
                    Text(r.displayName ?: stringResource(R.string.file), modifier = Modifier.weight(1f), maxLines = 1)
                    Text(localStatus(r.status), style = MaterialTheme.typography.labelMedium,
                        color = if (r.status == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.secondary)
                }
                Text(
                    listOfNotNull(
                        r.size?.let { Format.bytes(it) },
                        if (r.status == "finishing") stringResource(R.string.upload_left, Format.bytes(remaining)) else null,
                        if (r.status == "finishing") up.mbps?.let { String.format(Locale.ROOT, "%.1f Mb/s", it) } else null,
                    ).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                r.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
                if (r.status == "finishing" && segs.isNotEmpty()) LinearProgressIndicator(progress = { done.toFloat() / segs.size }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (r.status == "failed") TextButton(onClick = { app.store.retry(r.localId); app.uploader.kick() }) { Text(stringResource(R.string.retry_upload)) }
                    if (r.status == "finishing" || r.status == "failed") TextButton(onClick = { scope.launch { app.files.cancel(r) } }) {
                        Text(stringResource(if (r.status == "failed") R.string.remove else R.string.cancel), color = MaterialTheme.colorScheme.error)
                    }
                    if (r.status == "uploaded") TextButton(onClick = { app.store.deleteRecording(r.localId) }) { Text(stringResource(R.string.remove)) }
                }
            }
            HorizontalDivider()
        }
    }
}
