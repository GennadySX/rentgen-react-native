package com.rentgen

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.rentgen.cache.CacheInspector
import com.rentgen.crash.CrashReporter
import com.rentgen.device.DeviceReport
import com.rentgen.device.Emulator
import com.rentgen.device.SpeedTest
import com.rentgen.inspect.Highlighter
import com.rentgen.location.LocationFix
import com.rentgen.location.MockLocation
import com.rentgen.inspect.LayoutCapture
import com.rentgen.logs.NativeLogs
import com.rentgen.metrics.DisplayInfo
import com.rentgen.metrics.FrameMonitor
import com.rentgen.metrics.ProcessStats
import com.rentgen.metrics.ViewCounter
import com.rentgen.push.FirebaseTopics
import com.rentgen.push.PushDelivery
import com.rentgen.push.TopicStore
import com.rentgen.stores.SQLiteFiles
import com.rentgen.stores.Stores

class RentgenNativeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val frames = FrameMonitor { DisplayInfo.refreshRate(reactApplicationContext.currentActivity) }
  private val process = ProcessStats()
  private val cache = CacheInspector(context)
  private val highlighter = Highlighter()
  private val stores = Stores(context)
  private val sqlite = SQLiteFiles(context)
  private val location by lazy { MockLocation(context.applicationContext) }
  private val crashes = CrashReporter(context.applicationContext, "rentgen-rn")
  private val layout = LayoutCapture()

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
  fun deviceInfo(promise: Promise) {
    try {
      promise.resolve(Arguments.makeNativeMap(DeviceReport.read(reactApplicationContext, Emulator.detected)))
    } catch (e: Exception) {
      promise.reject("rentgen", e)
    }
  }

  @ReactMethod
  fun speedMeasure(step: String, promise: Promise) {
    Thread {
      try {
        promise.resolve(SpeedTest.measure(step))
      } catch (e: Exception) {
        promise.reject("rentgen", e.message ?: e.toString())
      }
    }.start()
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
  fun captureLayout(options: ReadableMap, promise: Promise) {
    val layers = options.hasKey("layers") && options.getBoolean("layers")
    val reset = options.hasKey("reset") && options.getBoolean("reset")
    val scale = if (options.hasKey("scale")) options.getDouble("scale").toFloat() else 1f
    val tags = HashSet<Int>()
    if (options.hasKey("tags")) options.getArray("tags")?.let { list -> for (i in 0 until list.size()) tags.add(list.getInt(i)) }
    UiThreadUtil.runOnUiThread {
      layout.capture(reactApplicationContext.currentActivity, tags, layers, reset, scale) { promise.resolve(it) }
    }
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
  fun locationInstall() {
    Thread { location.recover() }.start()
  }

  @ReactMethod
  fun locationSet(fix: ReadableMap, promise: Promise) = background(promise) {
    location.set(LocationFix(fix.getDouble("lat"), fix.getDouble("lon"), fix.getDouble("alt"), fix.getDouble("acc"), fix.getDouble("speed"), fix.getDouble("course")))
  }

  @ReactMethod
  fun locationClear(promise: Promise) = background(promise) {
    location.clear()
    null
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

  private fun background(promise: Promise, work: () -> Any?) {
    Thread {
      try {
        promise.resolve(writable(work()))
      } catch (e: Exception) {
        promise.reject("rentgen", e.message ?: e.toString(), e)
      }
    }.start()
  }

  private fun writable(value: Any?): Any? = when (value) {
    is Map<*, *> -> writableMap(value)
    is List<*> -> writableArray(value)
    else -> value
  }

  private fun writableMap(map: Map<*, *>): WritableMap {
    val out = Arguments.createMap()
    for ((k, v) in map) {
      val key = k.toString()
      when (v) {
        null -> out.putNull(key)
        is String -> out.putString(key, v)
        is Boolean -> out.putBoolean(key, v)
        is Number -> out.putDouble(key, v.toDouble())
        is Map<*, *> -> out.putMap(key, writableMap(v))
        is List<*> -> out.putArray(key, writableArray(v))
        else -> out.putString(key, v.toString())
      }
    }
    return out
  }

  private fun writableArray(list: List<*>): WritableArray {
    val out = Arguments.createArray()
    for (v in list) {
      when (v) {
        null -> out.pushNull()
        is String -> out.pushString(v)
        is Boolean -> out.pushBoolean(v)
        is Number -> out.pushDouble(v.toDouble())
        is Map<*, *> -> out.pushMap(writableMap(v))
        is List<*> -> out.pushArray(writableArray(v))
        else -> out.pushString(v.toString())
      }
    }
    return out
  }

  @ReactMethod
  fun storeList(suites: ReadableArray?, promise: Promise) = background(promise) {
    stores.list().map { mapOf("id" to it.id, "name" to it.name, "readOnly" to it.readOnly) }
  }

  @ReactMethod
  fun storeRead(id: String, promise: Promise) = background(promise) { stores.read(id) }

  @ReactMethod
  fun storeSet(id: String, key: String, value: String, promise: Promise) = background(promise) {
    stores.set(id, key, value)
    true
  }

  @ReactMethod
  fun storeRemove(id: String, key: String, promise: Promise) = background(promise) {
    stores.remove(id, key)
    true
  }

  @ReactMethod
  fun dbFiles(promise: Promise) = background(promise) { sqlite.list() }

  @ReactMethod
  fun dbQuery(path: String, sql: String, limit: Double, promise: Promise) = background(promise) {
    sqlite.query(path, sql, limit.toInt().coerceAtLeast(1))
  }

  companion object {
    const val NAME = "RentgenNative"
  }
}
