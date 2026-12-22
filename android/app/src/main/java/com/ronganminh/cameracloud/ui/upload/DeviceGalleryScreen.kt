package com.ronganminh.cameracloud.ui.upload

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.library.DeviceMedia
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.library.Muted
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * In-app browser of the phone's photo library (MediaStore). Asks for the media permission only here, when the
 * user chose to browse; items already queued/uploaded from this phone are marked and cannot be picked twice.
 */
@Composable
fun DeviceGalleryScreen(app: CloudCameraApp, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val session by app.auth.session.collectAsStateWithLifecycle()
    val userId = session?.user?.id

    var access by remember { mutableStateOf(DeviceMedia.access(context)) }
    var asked by remember { mutableStateOf(false) }
    var media by remember { mutableStateOf<List<DeviceMedia.Item>?>(null) }
    var selected by remember { mutableStateOf(emptySet<Uri>()) }
    var adding by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        asked = true
        access = DeviceMedia.access(context)
        reload++
    }

    BackHandler(enabled = adding == 0) { onClose() }

    // Re-check after the user comes back from system Settings or changes the selection.
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            access = DeviceMedia.access(context)
            reload++
        }
    }
    LaunchedEffect(access, reload) {
        media = if (access == DeviceMedia.Access.None) null else withContext(Dispatchers.IO) { DeviceMedia.query(context) }
    }
    val queued: Set<String> = remember(userId, media, adding) {
        userId?.let { u -> app.store.recordings(u).filter { it.kind == "file" }.mapNotNull { it.sourceUri }.toSet() }.orEmpty()
    }

    fun upload(uris: List<Uri>) {
        if (uris.isEmpty()) return
        adding += uris.size
        scope.launch {
            for (u in uris) {
                try { app.files.add(u); error = null } catch (e: Exception) { error = ErrorText.of(context, e) }
                adding--
            }
            selected = emptySet()
            if (error == null) onClose()
        }
    }

    Column(Modifier.fillMaxSize().testTag("device-gallery")) {
        Row(Modifier.fillMaxWidth().padding(8.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.gallery_title), style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f).padding(start = 8.dp))
            TextButton(onClick = onClose, enabled = adding == 0) { Text(stringResource(R.string.done)) }
        }

        if (access == DeviceMedia.Access.None) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.gallery_permission_why), style = MaterialTheme.typography.bodyMedium)
                Button(onClick = { launcher.launch(DeviceMedia.permissions()) }, modifier = Modifier.testTag("gallery-allow")) {
                    Text(stringResource(R.string.gallery_allow))
                }
                if (asked) {
                    // Android stops showing the prompt after repeated denials: send the user to Settings.
                    Muted(stringResource(R.string.gallery_denied))
                    OutlinedButton(onClick = {
                        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
                    }) { Text(stringResource(R.string.gallery_open_settings)) }
                }
            }
            return@Column
        }

        if (access == DeviceMedia.Access.Partial) {
            Row(Modifier.fillMaxWidth().padding(16.dp, 0.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.gallery_partial), style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                TextButton(onClick = { launcher.launch(DeviceMedia.permissions()) }) { Text(stringResource(R.string.gallery_pick_more)) }
            }
        }

        val list = media
        val notQueued = list?.filter { it.uri.toString() !in queued }.orEmpty()
        Row(Modifier.fillMaxWidth().padding(16.dp, 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (list == null) stringResource(R.string.gallery_loading) else stringResource(R.string.gallery_count, list.size, notQueued.size),
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f),
            )
            if (notQueued.isNotEmpty()) TextButton(onClick = {
                selected = if (selected.size == notQueued.size) emptySet() else notQueued.map { it.uri }.toSet()
            }) { Text(stringResource(if (selected.size == notQueued.size) R.string.gallery_select_none else R.string.gallery_select_all)) }
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(16.dp, 4.dp)) }
        if (list != null && list.isEmpty()) Muted(stringResource(R.string.gallery_empty))

        LazyVerticalGrid(GridCells.Adaptive(104.dp), Modifier.weight(1f).padding(horizontal = 2.dp)) {
            items(list.orEmpty(), key = { it.uri.toString() }) { item ->
                val done = item.uri.toString() in queued
                val on = item.uri in selected
                Tile(item, done, on) {
                    if (!done && adding == 0) selected = if (on) selected - item.uri else selected + item.uri
                }
            }
        }

        Button(
            onClick = { upload(list.orEmpty().filter { it.uri in selected }.map { it.uri }) },
            enabled = selected.isNotEmpty() && adding == 0,
            modifier = Modifier.fillMaxWidth().padding(16.dp, 8.dp).testTag("gallery-upload"),
        ) {
            Text(if (adding > 0) stringResource(R.string.upload_adding, adding) else stringResource(R.string.gallery_upload, selected.size))
        }
    }
}

@Composable
private fun Tile(item: DeviceMedia.Item, done: Boolean, on: Boolean, onTap: () -> Unit) {
    val context = LocalContext.current
    val bmp by produceState<Bitmap?>(null, item.uri) {
        value = withContext(Dispatchers.IO) { DeviceMedia.thumbnail(context, item) }
    }
    Box(
        Modifier.padding(2.dp).aspectRatio(1f).background(MaterialTheme.colorScheme.surfaceVariant)
            .then(if (on) Modifier.border(3.dp, MaterialTheme.colorScheme.primary) else Modifier)
            .clickable(onClick = onTap),
    ) {
        bmp?.let {
            Image(it.asImageBitmap(), contentDescription = item.name, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(), alpha = if (done) 0.45f else 1f)
        }
        if (item.isVideo) Icon(Icons.Filled.Videocam, contentDescription = null, tint = Color.White,
            modifier = Modifier.align(Alignment.BottomStart).padding(4.dp).size(18.dp))
        if (done) Icon(Icons.Filled.CloudDone, contentDescription = stringResource(R.string.gallery_already), tint = Color.White,
            modifier = Modifier.align(Alignment.TopEnd).padding(4.dp).size(20.dp))
        if (on) Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.align(Alignment.TopEnd).padding(4.dp).size(22.dp).background(Color.White, MaterialTheme.shapes.extraLarge))
    }
}
