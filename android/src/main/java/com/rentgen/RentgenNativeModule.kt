package com.rentgen

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.rentgen.cache.CacheInspector
import com.rentgen.metrics.DisplayInfo
import com.rentgen.metrics.FrameMonitor
import com.rentgen.metrics.ProcessStats
import com.rentgen.metrics.ViewCounter

class RentgenNativeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val frames = FrameMonitor { DisplayInfo.refreshRate(reactApplicationContext.currentActivity) }
  private val process = ProcessStats()
  private val cache = CacheInspector(context)

  override fun getName(): String = NAME

  @ReactMethod
  fun start() {
    UiThreadUtil.runOnUiThread { frames.start() }
  }

  @ReactMethod
  fun stop() {
    UiThreadUtil.runOnUiThread { frames.stop() }
  }

  override fun invalidate() {
    stop()
    super.invalidate()
  }

  @ReactMethod
  fun sample(promise: Promise) {
    val out = Arguments.createMap()
    process.cpuPercent()?.let { out.putDouble("cpu", it) }
    out.putDouble("ramMB", process.memoryMB())
    process.threadCount()?.let { out.putInt("threads", it) }

    UiThreadUtil.runOnUiThread {
      try {
        frames.drain()?.let {
          out.putDouble("uiFps", it.fps)
          out.putDouble("janky", it.jankyPercent)
        }
        val activity = reactApplicationContext.currentActivity
        out.putDouble("maxFps", DisplayInfo.refreshRate(activity))
        activity?.window?.let { out.putInt("views", ViewCounter.count(it.decorView)) }
        promise.resolve(out)
      } catch (e: Exception) {
        promise.reject("rentgen", e)
      }
    }
  }

  @ReactMethod
  fun cacheList(limit: Double, promise: Promise) {
    try {
      promise.resolve(cache.list(limit.toInt()))
    } catch (e: Exception) {
      promise.reject("rentgen", e)
    }
  }

  @ReactMethod
  fun cacheRead(root: String, path: String, maxBytes: Double, promise: Promise) {
    try {
      promise.resolve(cache.read(root, path, maxBytes.toInt()))
    } catch (e: Exception) {
      promise.reject("rentgen", e)
    }
  }

  @ReactMethod
  fun cacheDelete(root: String, path: String, promise: Promise) {
    try {
      promise.resolve(cache.delete(root, path))
    } catch (e: Exception) {
      promise.reject("rentgen", e)
    }
  }

  companion object {
    const val NAME = "RentgenNative"
  }
}
