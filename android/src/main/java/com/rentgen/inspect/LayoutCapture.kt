package com.rentgen.inspect

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.view.PixelCopy
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import android.webkit.WebView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sqrt

class LayoutCapture {
  private class Item(view: View, val tag: Int, val x: Double, val y: Double, val width: Double, val height: Double, val visible: Boolean) {
    val view = WeakReference(view)
    @Volatile var image: String? = null
  }

  private val main = Handler(Looper.getMainLooper())
  private val worker by lazy { Handler(HandlerThread("rentgen-layout").apply { start() }.looper) }
  private val known = HashSet<String>()
  private var busy = false
  private var tags: Set<Int> = emptySet()

  fun capture(activity: Activity?, tags: Set<Int>, layers: Boolean, reset: Boolean, limit: Float, done: (WritableMap) -> Unit) {
    val decor = activity?.window?.decorView
    if (busy || decor == null || decor.width == 0) {
      done(Arguments.createMap().apply { putString("error", if (busy) "busy" else "no activity") })
      return
    }
    busy = true
    this.tags = tags
    val density = activity.resources.displayMetrics.density
    val scale = min(max(0.5f, limit), density) / density
    val roots = roots(decor)
    screenBitmap(activity, decor, roots, scale) { bitmap ->
      proceed(decor, roots, bitmap, layers, reset, density, scale, done)
    }
  }

  private fun proceed(decor: View, roots: List<View>, bitmap: Bitmap?, layers: Boolean, reset: Boolean, density: Float, scale: Float, done: (WritableMap) -> Unit) {
    val visible = Rect()
    decor.getWindowVisibleDisplayFrame(visible)
    val origin = IntArray(2)
    decor.getLocationOnScreen(origin)
    val items = ArrayList<Item>()
    val screen = Rect(origin[0], origin[1], origin[0] + decor.width, origin[1] + decor.height)
    roots.forEach { collect(it, visible, screen, density, items) }

    val images = HashMap<String, String>()
    var screenImage: String? = null
    worker.post {
      if (reset || known.size > MAX_KNOWN) known.clear()
      screenImage = bitmap?.let { store(it, true, images) }
    }

    val finish = {
      worker.post {
        val out = Arguments.createMap()
        out.putMap("screen", Arguments.createMap().apply {
          putDouble("width", (visible.width() / density).toDouble())
          putDouble("height", (visible.height() / density).toDouble())
          putDouble("scale", density.toDouble())
        })
        out.putArray("rect", Arguments.createArray().apply {
          pushDouble(((origin[0] - visible.left) / density).toDouble())
          pushDouble(((origin[1] - visible.top) / density).toDouble())
          pushDouble((decor.width / density).toDouble())
          pushDouble((decor.height / density).toDouble())
        })
        out.putString("image", screenImage ?: "")
        out.putArray("nodes", Arguments.createArray().apply {
          for (item in items) {
            val node = Arguments.createArray()
            node.pushInt(item.tag)
            node.pushDouble(item.x)
            node.pushDouble(item.y)
            node.pushDouble(item.width)
            node.pushDouble(item.height)
            item.image?.let { node.pushString(it) }
            pushArray(node)
          }
        })
        out.putMap("images", Arguments.createMap().apply { images.forEach { (hash, data) -> putString(hash, data) } })
        out.putString("dir", "")
        main.post {
          busy = false
          done(out)
        }
      }
      Unit
    }
    if (layers) render(items, 0, scale, images, finish) else finish()
  }

  private fun roots(decor: View): List<View> {
    if (Build.VERSION.SDK_INT < 29) return listOf(decor)
    return try {
      val all = WindowInspector.getGlobalWindowViews().filter { it.isShown && it.width > 0 && it.context.packageName == decor.context.packageName }
      if (decor in all) all.subList(all.indexOf(decor), all.size) else listOf(decor)
    } catch (e: Throwable) {
      listOf(decor)
    }
  }

  private fun tagged(view: View) = view.id in tags

  private fun collect(view: View, visible: Rect, screen: Rect, density: Float, items: MutableList<Item>) {
    if (view.visibility != View.VISIBLE || view.alpha < 0.01f) return
    if (tagged(view)) {
      val at = IntArray(2)
      view.getLocationOnScreen(at)
      val inside = Rect(at[0], at[1], at[0] + view.width, at[1] + view.height).intersect(screen)
      items.add(Item(view, view.id, dp(at[0] - visible.left, density), dp(at[1] - visible.top, density), dp(view.width, density), dp(view.height, density), inside))
    }
    if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i), visible, screen, density, items)
  }

  private fun dp(value: Int, density: Float) = round(value / density * 10.0) / 10

  private fun screenBitmap(activity: Activity, decor: View, roots: List<View>, scale: Float, done: (Bitmap?) -> Unit) {
    val origin = IntArray(2)
    decor.getLocationOnScreen(origin)
    val bitmap = try {
      create(decor.width, decor.height, scale)
    } catch (e: Throwable) {
      done(null)
      return
    }
    val overlays = { from: Int ->
      val canvas = Canvas(bitmap)
      canvas.scale(scale, scale)
      for (root in roots.drop(from)) {
        val at = IntArray(2)
        root.getLocationOnScreen(at)
        canvas.save()
        canvas.translate((at[0] - origin[0]).toFloat(), (at[1] - origin[1]).toFloat())
        try {
          root.draw(canvas)
        } catch (e: Throwable) {
        }
        canvas.restore()
      }
      done(bitmap)
    }
    if (Build.VERSION.SDK_INT < 26) {
      overlays(0)
      return
    }
    try {
      PixelCopy.request(activity.window, bitmap, { result -> overlays(if (result == PixelCopy.SUCCESS) 1 else 0) }, main)
    } catch (e: Throwable) {
      overlays(0)
    }
  }

  private fun create(width: Int, height: Int, scale: Float) =
    Bitmap.createBitmap(max(1, ceil(width * scale).toInt()), max(1, ceil(height * scale).toInt()), Bitmap.Config.ARGB_8888)

  private fun render(items: List<Item>, start: Int, scale: Float, images: MutableMap<String, String>, done: () -> Unit) {
    val deadline = SystemClock.uptimeMillis() + SLICE_MS
    var index = start
    while (index < items.size) {
      val item = items[index++]
      val view = item.view.get()
      if (view != null && item.visible && view.isAttachedToWindow) {
        if (needsScreenCrop(view)) item.image = CROP
        else draw(view, scale, item)?.let { bitmap -> worker.post { item.image = store(bitmap, false, images) } }
      }
      if (SystemClock.uptimeMillis() > deadline) break
    }
    if (index >= items.size) done() else main.postDelayed({ render(items, index, scale, images, done) }, SLICE_MS)
  }

  private fun children(view: View, out: MutableList<View>) {
    if (view !is ViewGroup) return
    for (i in 0 until view.childCount) {
      val child = view.getChildAt(i)
      if (tagged(child)) out.add(child) else children(child, out)
    }
  }

  private fun needsScreenCrop(view: View): Boolean {
    if (view is SurfaceView || view is TextureView || view is WebView) return true
    if (view !is ViewGroup) return false
    for (i in 0 until view.childCount) {
      val child = view.getChildAt(i)
      if (child.visibility == View.VISIBLE && !tagged(child) && needsScreenCrop(child)) return true
    }
    return false
  }

  private fun draw(view: View, limit: Float, item: Item): Bitmap? {
    if (view.width <= 0 || view.height <= 0) return null
    if (view is ViewGroup && view.background == null && !hasForeground(view) && view.willNotDraw() && allTagged(view)) return null
    val nested = ArrayList<View>().also { children(view, it) }.filter { it.visibility == View.VISIBLE }
    if (nested.isNotEmpty() && Build.VERSION.SDK_INT < 29) {
      item.image = CROP
      return null
    }
    val scale = min(limit, sqrt(MAX_PIXELS / (view.width.toFloat() * view.height)))
    return try {
      val bitmap = create(view.width, view.height, scale)
      val canvas = Canvas(bitmap)
      canvas.scale(scale, scale)
      canvas.translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
      if (Build.VERSION.SDK_INT >= 29) nested.forEach { it.setTransitionVisibility(View.INVISIBLE) }
      view.draw(canvas)
      bitmap
    } catch (e: Throwable) {
      item.image = CROP
      null
    } finally {
      if (Build.VERSION.SDK_INT >= 29) nested.forEach { it.setTransitionVisibility(View.VISIBLE) }
    }
  }

  private fun allTagged(view: ViewGroup): Boolean {
    for (i in 0 until view.childCount) if (!tagged(view.getChildAt(i))) return false
    return true
  }

  private fun hasForeground(view: View) = Build.VERSION.SDK_INT >= 23 && view.foreground != null

  private fun store(bitmap: Bitmap, photo: Boolean, images: MutableMap<String, String>): String? {
    val pixels = IntArray(bitmap.width * bitmap.height)
    bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    var hash = -3750763034362895579L xor (bitmap.width.toLong() shl 32 or bitmap.height.toLong())
    var any = 0
    var all = -1
    for (pixel in pixels) {
      any = any or pixel
      all = all and pixel
      hash = (hash xor (pixel.toLong() and 0xFFFFFFFFL)) * 1099511628211L
    }
    if (any ushr 24 == 0) {
      bitmap.recycle()
      return null
    }
    val key = java.lang.Long.toHexString(hash).padStart(16, '0')
    if (key !in known) {
      val opaque = all ushr 24 == 255
      val stream = ByteArrayOutputStream()
      if (photo || opaque) bitmap.compress(Bitmap.CompressFormat.JPEG, if (photo) 70 else 80, stream)
      else bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
      images[key] = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
      known.add(key)
    }
    bitmap.recycle()
    return key
  }

  private companion object {
    const val CROP = "crop"
    const val SLICE_MS = 8L
    const val MAX_PIXELS = 1600000f
    const val MAX_KNOWN = 4000
  }
}
