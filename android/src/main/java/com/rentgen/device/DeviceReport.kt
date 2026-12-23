package com.rentgen.device

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.WindowManager
import java.util.Locale
import java.util.TimeZone

object DeviceReport {
  fun read(context: Context, emulator: Boolean): Map<String, Any?> {
    val out = linkedMapOf<String, Any?>(
      "manufacturer" to Build.MANUFACTURER,
      "model" to Build.MODEL,
      "simulator" to emulator,
      "os" to Build.VERSION.RELEASE,
      "api" to Build.VERSION.SDK_INT,
      "arch" to Build.SUPPORTED_ABIS.firstOrNull(),
      "cores" to Runtime.getRuntime().availableProcessors(),
      "locale" to Locale.getDefault().toLanguageTag(),
      "timezone" to TimeZone.getDefault().id,
      "uptime" to SystemClock.elapsedRealtime() / 1000.0,
    )
    if (Build.VERSION.SDK_INT >= 23) out["patch"] = Build.VERSION.SECURITY_PATCH
    part { battery(context) }?.let { out["battery"] = it }
    part { thermal(context) }?.let { out["thermal"] = it }
    part { memory(context) }?.let { out["memory"] = it }
    part { storage() }?.let { out["storage"] = it }
    part { screen(context) }?.let { out["screen"] = it }
    part { network(context) }?.let { out["network"] = it }
    part { traffic() }?.let { out["traffic"] = it }
    part { app(context) }?.let { out["bundle"] = it }
    return out
  }

  private fun <T> part(read: () -> T?): T? = try {
    read()
  } catch (_: Throwable) {
    null
  }

  private fun battery(context: Context): Map<String, Any?>? {
    val status = context.applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
    val level = status.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = status.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
    if (level < 0 || scale <= 0) return null
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val out = linkedMapOf<String, Any?>(
      "level" to level * 100 / scale,
      "state" to when (status.getIntExtra(BatteryManager.EXTRA_STATUS, 0)) {
        BatteryManager.BATTERY_STATUS_CHARGING -> "charging"
        BatteryManager.BATTERY_STATUS_FULL -> "full"
        BatteryManager.BATTERY_STATUS_DISCHARGING, BatteryManager.BATTERY_STATUS_NOT_CHARGING -> "unplugged"
        else -> "unknown"
      },
      "lowPower" to (power?.isPowerSaveMode == true),
    )
    val temperature = status.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0)
    if (temperature > 0) out["temperature"] = temperature / 10.0
    return out
  }

  private fun thermal(context: Context): String? {
    if (Build.VERSION.SDK_INT < 29) return null
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return null
    return when (power.currentThermalStatus) {
      PowerManager.THERMAL_STATUS_NONE -> "nominal"
      PowerManager.THERMAL_STATUS_LIGHT, PowerManager.THERMAL_STATUS_MODERATE -> "fair"
      PowerManager.THERMAL_STATUS_SEVERE -> "serious"
      else -> "critical"
    }
  }

  private fun memory(context: Context): Map<String, Any?>? {
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return null
    val info = ActivityManager.MemoryInfo().also(manager::getMemoryInfo)
    return mapOf("total" to info.totalMem.toDouble(), "free" to info.availMem.toDouble())
  }

  private fun storage(): Map<String, Any?> {
    val stat = StatFs(Environment.getDataDirectory().path)
    return mapOf("total" to stat.totalBytes.toDouble(), "free" to stat.availableBytes.toDouble())
  }

  @Suppress("DEPRECATION")
  private fun screen(context: Context): Map<String, Any?>? {
    val display = (context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)?.defaultDisplay ?: return null
    val metrics = DisplayMetrics().also(display::getRealMetrics)
    return mapOf("width" to metrics.widthPixels, "height" to metrics.heightPixels, "scale" to metrics.density.toDouble(),
      "refresh" to display.refreshRate.toDouble())
  }

  private fun network(context: Context): Map<String, Any?>? {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
    if (Build.VERSION.SDK_INT < 23) return legacyNetwork(manager)
    val active = manager.activeNetwork ?: return mapOf("type" to "none")
    val caps = manager.getNetworkCapabilities(active) ?: return mapOf("type" to "none")
    val out = linkedMapOf<String, Any?>(
      "type" to when {
        caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
        else -> "other"
      },
      "vpn" to caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
      "expensive" to !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
    )
    if (caps.linkDownstreamBandwidthKbps > 0) out["down"] = caps.linkDownstreamBandwidthKbps / 1000.0
    if (caps.linkUpstreamBandwidthKbps > 0) out["up"] = caps.linkUpstreamBandwidthKbps / 1000.0
    if (Build.VERSION.SDK_INT >= 29 && caps.signalStrength in -200..-1) out["signal"] = caps.signalStrength
    val addresses = manager.getLinkProperties(active)?.linkAddresses?.map { it.address }.orEmpty().filter { !it.isLoopbackAddress && !it.isLinkLocalAddress }
    (addresses.firstOrNull { it is java.net.Inet4Address } ?: addresses.firstOrNull())?.let { out["ip"] = it.hostAddress }
    return out
  }

  @Suppress("DEPRECATION")
  private fun legacyNetwork(manager: ConnectivityManager): Map<String, Any?> {
    val info = manager.activeNetworkInfo?.takeIf { it.isConnected } ?: return mapOf("type" to "none")
    val type = when (info.type) {
      ConnectivityManager.TYPE_WIFI -> "wifi"
      ConnectivityManager.TYPE_MOBILE -> "cellular"
      ConnectivityManager.TYPE_ETHERNET -> "ethernet"
      else -> "other"
    }
    return mapOf("type" to type, "expensive" to manager.isActiveNetworkMetered)
  }

  private fun traffic(): Map<String, Any?>? {
    val received = TrafficStats.getTotalRxBytes()
    val sent = TrafficStats.getTotalTxBytes()
    if (received < 0 || sent < 0) return null
    return mapOf("rx" to received.toDouble(), "tx" to sent.toDouble())
  }

  @Suppress("DEPRECATION")
  private fun app(context: Context): Map<String, Any?> {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    return mapOf("id" to context.packageName, "version" to info.versionName, "build" to info.versionCode.toString())
  }
}
