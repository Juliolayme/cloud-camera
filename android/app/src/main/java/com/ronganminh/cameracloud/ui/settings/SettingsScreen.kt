package com.ronganminh.cameracloud.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ronganminh.cameracloud.BuildConfig
import com.ronganminh.cameracloud.CloudCameraApp
import com.ronganminh.cameracloud.R
import com.ronganminh.cameracloud.api.MeResponse
import com.ronganminh.cameracloud.ui.ErrorText
import com.ronganminh.cameracloud.ui.Format
import com.ronganminh.cameracloud.ui.openServerPage
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(app: CloudCameraApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by app.auth.session.collectAsStateWithLifecycle()
    var me by remember { mutableStateOf<MeResponse?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val base = app.settings.apiBaseUrl

    LaunchedEffect(Unit) {
        try {
            me = app.auth.api.me()
        } catch (e: Exception) {
            error = ErrorText.of(context, e)
        }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Section(stringResource(R.string.settings_account)) {
            Row2(stringResource(R.string.settings_username), me?.user?.username ?: session?.user?.username.orEmpty())
            Row2(stringResource(R.string.settings_role), roleLabel(me?.user?.role ?: session?.user?.role))
            Text(stringResource(R.string.settings_storage), style = MaterialTheme.typography.bodyMedium)
            val storage = me?.storage
            when {
                storage == null && error == null -> Text(stringResource(R.string.settings_storage_loading), color = MaterialTheme.colorScheme.secondary)
                storage == null -> Text(error.orEmpty(), color = MaterialTheme.colorScheme.error)
                storage.quotaBytes == null -> Text(stringResource(R.string.settings_storage_unlimited, Format.bytes(storage.usedBytes)), modifier = Modifier.testTag("storage"))
                else -> {
                    val quota = storage.quotaBytes
                    LinearProgressIndicator(
                        progress = { (storage.usedBytes.toFloat() / quota.coerceAtLeast(1)).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth(),
                        color = if (storage.usedBytes >= quota) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                    )
                    Text(stringResource(R.string.settings_storage_used, Format.bytes(storage.usedBytes), Format.bytes(quota)), modifier = Modifier.testTag("storage"))
                }
            }
        }
        Section(stringResource(R.string.settings_about)) {
            Row2(stringResource(R.string.settings_server), base)
            Row2(stringResource(R.string.settings_device), app.device.info().model.orEmpty())
            Row2(stringResource(R.string.settings_version), "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
            TextButton(onClick = { openServerPage(context, base, "/privacy") }) { Text(stringResource(R.string.settings_privacy)) }
            TextButton(onClick = { openServerPage(context, base, "/terms") }) { Text(stringResource(R.string.settings_terms)) }
            TextButton(onClick = { openServerPage(context, base, "/support") }) { Text(stringResource(R.string.settings_support)) }
        }
        OutlinedButton(onClick = { confirmSignOut = true }, modifier = Modifier.fillMaxWidth().testTag("sign-out")) {
            Text(stringResource(R.string.settings_sign_out))
        }
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            text = { Text(stringResource(R.string.settings_sign_out_confirm)) },
            confirmButton = {
                TextButton(onClick = { confirmSignOut = false; scope.launch { app.auth.logout() } }) { Text(stringResource(R.string.settings_sign_out)) }
            },
            dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}

@Composable
private fun roleLabel(role: String?): String = stringResource(
    when (role) {
        "admin" -> R.string.role_admin
        "guest" -> R.string.role_guest
        else -> R.string.role_user
    },
)

@Composable
internal fun Section(title: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            content()
        }
    }
}

@Composable
internal fun Row2(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = MaterialTheme.colorScheme.secondary)
        Text(value)
    }
}
