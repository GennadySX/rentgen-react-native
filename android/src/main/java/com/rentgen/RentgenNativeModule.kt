package com.rentgen

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.rentgen.cache.CacheInspector
import com.rentgen.crash.CrashReporter
import com.rentgen.inspect.Highlighter
import com.rentgen.logs.NativeLogs
import com.rentgen.metrics.DisplayInfo
import com.rentgen.metrics.FrameMonitor
import com.rentgen.metrics.ProcessStats
import com.rentgen.metrics.ViewCounter
import com.rentgen.push.FirebaseTopics
import com.rentgen.push.PushDelivery
import com.rentgen.push.TopicStore

class RentgenNativeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val frames = FrameMonitor { DisplayInfo.refreshRate(reactApplicationContext.currentActivity) }
  private val process = ProcessStats()
  private val cache = CacheInspector(context)
  private val highlighter = Highlighter()
  private val crashes = CrashReporter(context.applicationContext, "rentgen-rn")

  override fun getName(): String = NAME

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun randomBytes(count: Double): String {
    val bytes = ByteArray(count.toInt().coerceIn(0, 1024))
    java.security.SecureRandom().nextBytes(bytes)
    return android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
  }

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
    UiThreadUtil.runOnUiThread { highlighter.hide() }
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

  @ReactMethod
  fun highlight(x: Double, y: Double, width: Double, height: Double) {
    UiThreadUtil.runOnUiThread {
      val activity = reactApplicationContext.currentActivity
      if (activity == null || width <= 0 || height <= 0) highlighter.hide()
      else highlighter.show(activity, x, y, width, height)
    }
  }

  @ReactMethod
  fun crashInstall() {
    crashes.install()
  }

  @ReactMethod
  fun crashTake(promise: Promise) {
    Thread {
      try {
        promise.resolve(crashes.take())
      } catch (e: Exception) {
        promise.reject("rentgen", e)
      }
    }.start()
  }

  @ReactMethod
  fun nativeLogs(since: Double, limit: Double, promise: Promise) {
    Thread {
      try {
        promise.resolve(NativeLogs.read(since, limit.toInt()))
      } catch (e: Exception) {
        promise.reject("rentgen", e)
      }
    }.start()
  }

  @ReactMethod
  fun deliverPush(json: String, promise: Promise) {
    Thread {
      try {
        promise.resolve(PushDelivery.deliver(reactApplicationContext, json))
      } catch (e: Throwable) {
        promise.reject("rentgen", e.message ?: e.toString(), e)
      }
    }.start()
  }

  @ReactMethod
  fun loadTopics(promise: Promise) {
    try {
      val out = Arguments.createArray()
      TopicStore(reactApplicationContext).load().forEach { out.pushString(it) }
      promise.resolve(out)
    } catch (e: Exception) {
      promise.reject("rentgen", e)
    }
  }

  @ReactMethod
  fun saveTopics(topics: ReadableArray) {
    TopicStore(reactApplicationContext).save((0 until topics.size()).mapNotNull { topics.getString(it) }.toSet())
  }

  @ReactMethod
  fun firebaseTopic(subscribe: Boolean, topic: String, promise: Promise) {
    val called = FirebaseTopics { Class.forName(it, true, reactApplicationContext.classLoader) }.call(subscribe, topic) { error ->
      if (error == null) promise.resolve(true) else promise.reject("rentgen", error)
    }
    if (!called) promise.resolve(false)
  }

  companion object {
    const val NAME = "RentgenNative"
  }
}
