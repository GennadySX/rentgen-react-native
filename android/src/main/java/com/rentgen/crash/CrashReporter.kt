package com.rentgen.crash

import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

internal class CrashReporter(private val context: Context, private val prefix: String) {
    private val file = File(context.cacheDir, "$prefix-crash.json")

    fun install() {
        synchronized(lock) {
            if (installed) return
            installed = true
        }
        val details = details()
        val target = file
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                target.writeText(JSONObject(CrashRecord.of(thread, error, "android", details)).toString())
            } catch (_: Throwable) {
            }
            previous?.uncaughtException(thread, error)
        }
    }

    fun take(): String {
        val out = JSONArray()
        if (file.exists()) {
            try {
                out.put(JSONObject(file.readText()))
            } catch (_: Throwable) {
            }
            file.delete()
        }
        ExitReports.take(context, File(context.cacheDir, "$prefix-exits")).forEach { out.put(JSONObject(it)) }
        return out.toString()
    }

    private fun details(): Map<String, Any?> = try {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        @Suppress("DEPRECATION")
        mapOf(
            "bundle" to context.packageName, "version" to (info.versionName ?: ""), "build" to info.versionCode.toString(),
            "os" to (Build.VERSION.RELEASE ?: ""), "arch" to (Build.SUPPORTED_ABIS.firstOrNull() ?: ""),
        )
    } catch (_: Throwable) {
        emptyMap()
    }

    private companion object {
        val lock = Any()
        var installed = false
    }
}
