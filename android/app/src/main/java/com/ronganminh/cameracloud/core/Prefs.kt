package com.ronganminh.cameracloud.core

import android.content.Context
import androidx.core.content.edit
import com.ronganminh.cameracloud.auth.KeyValue

class PrefsKeyValue(context: Context, name: String) : KeyValue {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    override fun getString(key: String): String? = prefs.getString(key, null)
    override fun putString(key: String, value: String?) {
        prefs.edit { if (value == null) remove(key) else putString(key, value) }
    }
}
