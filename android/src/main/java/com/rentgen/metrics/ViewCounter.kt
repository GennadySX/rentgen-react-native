package com.rentgen.metrics

import android.view.View
import android.view.ViewGroup

object ViewCounter {
  fun count(view: View): Int {
    var total = 1
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) total += count(view.getChildAt(i))
    }
    return total
  }
}
