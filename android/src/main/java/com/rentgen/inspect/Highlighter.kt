package com.rentgen.inspect

import android.app.Activity
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout

class Highlighter {
  private var overlay: View? = null

  fun show(activity: Activity, x: Double, y: Double, width: Double, height: Double) {
    val root = activity.window?.decorView as? ViewGroup ?: return
    val density = activity.resources.displayMetrics.density
    val view = overlay ?: createOverlay(activity).also { overlay = it }
    if (view.parent !== root) {
      (view.parent as? ViewGroup)?.removeView(view)
      root.addView(view)
    }
    val params = FrameLayout.LayoutParams((width * density).toInt(), (height * density).toInt())
    val visible = Rect()
    root.getWindowVisibleDisplayFrame(visible)
    val origin = IntArray(2)
    root.getLocationOnScreen(origin)
    params.leftMargin = (x * density).toInt() + visible.left - origin[0]
    params.topMargin = (y * density).toInt() + visible.top - origin[1]
    view.layoutParams = params
    view.visibility = View.VISIBLE
    view.bringToFront()
  }

  fun hide() {
    val view = overlay ?: return
    (view.parent as? ViewGroup)?.removeView(view)
  }

  private fun createOverlay(activity: Activity): View {
    val density = activity.resources.displayMetrics.density
    val shape = GradientDrawable()
    shape.setColor(Color.argb(46, 41, 184, 204))
    shape.setStroke((2 * density).toInt(), Color.rgb(41, 184, 204))
    val view = View(activity)
    view.background = shape
    view.isClickable = false
    view.isFocusable = false
    view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    return view
  }
}
