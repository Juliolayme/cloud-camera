package com.ronganminh.cameracloud.ui.camera

import android.Manifest
import android.content.pm.PackageManager
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Cameraswitch
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.camera.CameraController
import com.ronganminh.cameracloud.camera.CameraInfo
import com.ronganminh.cameracloud.camera.Facing
import com.ronganminh.cameracloud.camera.OrientationTracker
import com.ronganminh.cameracloud.media.CapturePolicy
import com.ronganminh.cameracloud.media.FpsChoice
import com.ronganminh.cameracloud.recording.Phase
import com.ronganminh.cameracloud.recording.RecordingController
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.Format
import com.ronganminh.cameracloud.ui.theme.RecordRed
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

/**
 * Camera tab: portrait preview (16:9 sensor frames shown 9:16), record button, camera switch and the HUD.
 * Recording only while this screen is in the foreground: ON_STOP ends the recording and closes the camera.
 */
@Composable
fun CameraScreen(app: CloudCameraApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val perms = arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
    fun granted(p: String) = ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED
    var hasCamera by remember { mutableStateOf(granted(Manifest.permission.CAMERA)) }
    var hasMic by remember { mutableStateOf(granted(Manifest.permission.RECORD_AUDIO)) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        hasCamera = granted(Manifest.permission.CAMERA); hasMic = granted(Manifest.permission.RECORD_AUDIO)
    }

    if (!hasCamera) {
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(R.string.camera_permission), color = MaterialTheme.colorScheme.onBackground)
            Spacer(Modifier.size(16.dp))
            Button(onClick = { launcher.launch(perms) }, modifier = Modifier.testTag("grant-camera")) { Text(stringResource(R.string.camera_grant)) }
        }
        LaunchedEffect(Unit) { launcher.launch(perms) }
        return
    }

    val camera = remember { CameraController(context.applicationContext) }
    val orientation = remember { OrientationTracker(context.applicationContext) }
    val rec by app.recorder.state.collectAsStateWithLifecycle()
    val up by app.uploader.state.collectAsStateWithLifecycle()
    var facing by rememberSaveable { mutableStateOf(Facing.BACK) }
    var info by remember { mutableStateOf<CameraInfo?>(null) }
    var holder by remember { mutableStateOf<SurfaceHolder?>(null) }
    var started by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun openPreview() {
        val h = holder ?: return
        if (!started) return
        try {
            val i = withContext(Dispatchers.Default) { camera.open(facing) }
            info = i
            withContext(Dispatchers.Main) { h.setFixedSize(i.previewSize.width, i.previewSize.height) }
            // Preview at the frame rate recording will use, so the switch does not change exposure.
            val range = CapturePolicy.chooseFps(60, i.aeRanges, i.minFrameDurationNs, true).aeRange
            camera.stream(listOf(h.surface), range, recording = false)
            error = null
        } catch (e: Exception) {
            error = e.message ?: e.javaClass.simpleName
        }
    }

    DisposableEffect(lifecycle) {
        val obs = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_START -> { started = true; orientation.start(); scope.launch { openPreview() } }
                Lifecycle.Event.ON_STOP -> {
                    started = false
                    orientation.stop()
                    scope.launch {
                        app.recorder.stop(keepPreview = false)
                        withContext(Dispatchers.Default) { camera.close() }
                    }
                }
                else -> Unit
            }
        }
        lifecycle.addObserver(obs)
        onDispose {
            lifecycle.removeObserver(obs)
            orientation.stop()
            app.scope.launch { app.recorder.stop(keepPreview = false); camera.release() }
        }
    }

    LaunchedEffect(holder, facing) { if (rec.phase == Phase.IDLE) openPreview() }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            factory = { ctx ->
                SurfaceView(ctx).apply {
                    this.holder.addCallback(object : SurfaceHolder.Callback {
                        override fun surfaceCreated(h: SurfaceHolder) { holder = h }
                        override fun surfaceChanged(h: SurfaceHolder, f: Int, w: Int, hh: Int) = Unit
                        override fun surfaceDestroyed(h: SurfaceHolder) {
                            holder = null
                            app.scope.launch { app.recorder.stop(keepPreview = false); camera.close() }
                        }
                    })
                }
            },
            modifier = Modifier.align(Alignment.Center).fillMaxWidth().aspectRatio(9f / 16f).testTag("preview"),
        )

        Hud(rec, up, info, Modifier.align(Alignment.TopStart).padding(8.dp))

        val message = rec.message ?: error
        if (message != null && rec.phase == Phase.IDLE) {
            Text(
                messageText(message),
                color = Color.White,
                modifier = Modifier.align(Alignment.Center).padding(24.dp).background(Color(0xAA000000), RoundedCornerShape(8.dp)).padding(12.dp)
                    .clickable { app.recorder.clearMessage(); error = null }.testTag("camera-message"),
            )
        }

        Row(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(bottom = 24.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Spacer(Modifier.size(48.dp))
            val recording = rec.phase == Phase.RECORDING || rec.phase == Phase.STARTING
            Box(
                Modifier.size(76.dp).border(4.dp, Color.White, CircleShape).padding(8.dp)
                    .background(RecordRed, if (recording) RoundedCornerShape(8.dp) else CircleShape)
                    .clickable(enabled = rec.phase == Phase.IDLE || rec.phase == Phase.RECORDING) {
                        val h = holder ?: return@clickable
                        val i = info ?: return@clickable
                        scope.launch {
                            if (rec.phase == Phase.RECORDING) {
                                app.recorder.stop()
                            } else {
                                try {
                                    app.recorder.start(camera, i, h.surface, orientation.degrees, withAudio = hasMic, wantedFps = 60)
                                } catch (e: Exception) {
                                    Toast.makeText(context, ErrorText.of(context, e), Toast.LENGTH_LONG).show()
                                }
                            }
                        }
                    }
                    .testTag("record"),
            )
            IconButton(
                onClick = { facing = if (facing == Facing.BACK) Facing.FRONT else Facing.BACK },
                enabled = rec.phase == Phase.IDLE && camera.available().size > 1,
                modifier = Modifier.size(48.dp).testTag("switch-camera"),
            ) { Icon(Icons.Outlined.Cameraswitch, stringResource(R.string.camera_switch), tint = Color.White) }
        }
    }
}

@Composable
private fun messageText(code: String): String = when (code) {
    RecordingController.MSG_DISK_FULL -> stringResource(R.string.rec_disk_full)
    RecordingController.MSG_QUOTA -> stringResource(R.string.rec_quota)
    RecordingController.MSG_ENCODER -> stringResource(R.string.rec_encoder_failed)
    else -> code
}

/** Capture stats overlay, like the iOS HUD. */
@Composable
private fun Hud(rec: com.ronganminh.cameracloud.recording.RecorderState, up: com.ronganminh.cameracloud.upload.UploadState, info: CameraInfo?, modifier: Modifier) {
    val measured = stringResource(R.string.hud_measured)
    val lines = buildList {
        val choice = rec.choice
        if (rec.phase == Phase.RECORDING && choice != null) {
            val s = rec.elapsedMs / 1000
            add("● REC %02d:%02d".format(Locale.ROOT, s / 60, s % 60))
            add("${rec.width}×${rec.height} · ${choice.fps} fps ($measured %.1f)".format(Locale.ROOT, rec.measuredFps))
            add("rot ${rec.rotation}° · seg ${rec.segments}")
        } else if (info != null) {
            add("${info.recordSize.width}×${info.recordSize.height} · ${info.facing.name.lowercase()}")
        }
        add("↑ ${up.pendingSegments} · ${Format.bytes(up.pendingBytes)}" + (up.mbps?.let { " · %.1f Mb/s".format(Locale.ROOT, it) } ?: ""))
        rec.battery?.let { b -> add("🔋 ${(b * 100).toInt()}%" + (rec.thermal?.let { " · $it" } ?: "")) }
        rec.freeDiskBytes?.let { add("💾 ${Format.bytes(it)}") }
    }
    Column(modifier.background(Color(0x88000000), RoundedCornerShape(6.dp)).padding(6.dp).testTag("hud")) {
        lines.forEach { Text(it, color = Color.White, fontSize = 12.sp, fontFamily = FontFamily.Monospace) }
        val choice = rec.choice
        if (choice != null && !choice.is60) {
            Text(stringResource(fpsReason(choice.reason)), color = Color(0xFFFFC107), fontSize = 12.sp, modifier = Modifier.testTag("fps-warning"))
        }
        up.quotaMessage?.let { Text(stringResource(R.string.rec_quota), color = Color(0xFFFF8A80), fontSize = 12.sp) }
    }
}

private fun fpsReason(r: FpsChoice.Reason) = when (r) {
    FpsChoice.Reason.NO_60_RANGE -> R.string.fps_no60_range
    FpsChoice.Reason.SENSOR_TOO_SLOW -> R.string.fps_no60_sensor
    FpsChoice.Reason.ENCODER_TOO_SLOW -> R.string.fps_no60_encoder
    FpsChoice.Reason.OK -> R.string.fps_30
}
