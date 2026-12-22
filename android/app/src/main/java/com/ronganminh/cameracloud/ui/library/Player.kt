package com.ronganminh.cameracloud.ui.library

import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.ronganminh.cameracloud.api.ApiClient
import java.net.URL

/**
 * Media3 player for a server recording. The token is added per request and only for the API host (local
 * storage, HLS playlists); presigned storage URLs are fetched without it. Redirects are not followed with the
 * token: mp4 URLs are resolved beforehand by [ApiClient.resolvePlayable].
 */
@OptIn(UnstableApi::class)
@Composable
fun VideoPlayer(api: ApiClient, url: String, hls: Boolean, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val player = remember(url) {
        val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(false).setUserAgent("CloudCamera-Android")
        val authed = ResolvingDataSource.Factory(http) { spec ->
            val token = api.accessToken()
            if (token != null && api.isApiHost(URL(spec.uri.toString()))) spec.withAdditionalHeaders(mapOf("Authorization" to "Bearer $token")) else spec
        }
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(authed)).build().apply {
            setMediaItem(MediaItem.Builder().setUri(url.toUri()).apply { if (hls) setMimeType(MimeTypes.APPLICATION_M3U8) }.build())
            prepare()
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    AndroidView(
        factory = { ctx ->
            PlayerView(ctx).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                this.player = player
            }
        },
        modifier = modifier,
    )
}
