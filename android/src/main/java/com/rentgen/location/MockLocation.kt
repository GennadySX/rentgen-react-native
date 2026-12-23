package com.rentgen.location

import android.content.Context
import android.location.Criteria
import android.location.Location
import android.location.LocationManager
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock

data class LocationFix(
    val lat: Double,
    val lon: Double,
    val alt: Double,
    val accuracy: Double,
    val speed: Double,
    val course: Double,
)

class MockLocation(private val context: Context) {
    private val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val handler by lazy {
        val worker = HandlerThread("rentgen-location")
        worker.isDaemon = true
        worker.start()
        Handler(worker.looper)
    }
    private var fix: LocationFix? = null
    private val providers = mutableListOf<String>()

    private val repeat = object : Runnable {
        override fun run() {
            synchronized(this@MockLocation) {
                val current = fix ?: return
                try {
                    push(current)
                } catch (_: Exception) {
                }
            }
            handler.postDelayed(this, 1000)
        }
    }

    @Synchronized
    fun recover() {
        if (fix == null && prefs.getBoolean(ACTIVE, false)) removeAll()
    }

    @Synchronized
    fun set(next: LocationFix): String? {
        val manager = manager ?: return "Location is not available on this device"
        return try {
            if (providers.isEmpty()) {
                prefs.edit().putBoolean(ACTIVE, true).apply()
                for (provider in PROVIDERS) add(manager, provider)
            }
            push(next)
            fix = next
            handler.removeCallbacks(repeat)
            handler.postDelayed(repeat, 1000)
            null
        } catch (e: SecurityException) {
            fix = null
            removeAll()
            "Allow mock locations for this app once: adb shell appops set ${context.packageName} android:mock_location allow"
        } catch (e: Exception) {
            fix = null
            removeAll()
            e.message ?: e.toString()
        }
    }

    @Synchronized
    fun clear() {
        if (fix != null) handler.removeCallbacks(repeat)
        fix = null
        removeAll()
    }

    @Suppress("DEPRECATION")
    private fun add(manager: LocationManager, provider: String) {
        try {
            manager.removeTestProvider(provider)
        } catch (_: IllegalArgumentException) {
        }
        try {
            manager.addTestProvider(provider, false, false, false, false, true, true, true, Criteria.POWER_LOW, Criteria.ACCURACY_FINE)
            manager.setTestProviderEnabled(provider, true)
            providers.add(provider)
        } catch (e: IllegalArgumentException) {
            if (provider == LocationManager.GPS_PROVIDER) throw e
        }
    }

    private fun push(next: LocationFix) {
        val manager = manager ?: return
        for (provider in providers) {
            val location = Location(provider)
            location.latitude = next.lat
            location.longitude = next.lon
            location.altitude = next.alt
            location.accuracy = next.accuracy.toFloat()
            location.time = System.currentTimeMillis()
            location.elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos()
            if (next.speed >= 0) location.speed = next.speed.toFloat()
            if (next.course >= 0) location.bearing = next.course.toFloat()
            manager.setTestProviderLocation(provider, location)
        }
    }

    private fun removeAll() {
        for (provider in PROVIDERS) {
            try {
                manager?.removeTestProvider(provider)
            } catch (_: Exception) {
            }
        }
        providers.clear()
        prefs.edit().remove(ACTIVE).apply()
    }

    private companion object {
        const val PREFS = "rentgen-location"
        const val ACTIVE = "active"
        val PROVIDERS = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
    }
}
