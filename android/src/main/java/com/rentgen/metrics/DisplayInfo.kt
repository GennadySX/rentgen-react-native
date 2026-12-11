package com.rentgen.metrics

import android.app.Activity

object DisplayInfo {
  private const val FALLBACK_RATE = 60.0

  fun refreshRate(activity: Activity?): Double {
    try {
      @Suppress("DEPRECATION")
      val rate = activity?.windowManager?.defaultDisplay?.refreshRate ?: 0f
      if (rate > 0) return rate.toDouble()
    } catch (e: Exception) {
    }
    return FALLBACK_RATE
  }
}
