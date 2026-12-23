package com.rentgen.device

import android.os.Build

object Emulator {
  val detected: Boolean
    get() = Build.FINGERPRINT.startsWith("generic") || Build.FINGERPRINT.contains("emulator") ||
      Build.MODEL.contains("Emulator") || Build.MODEL.contains("Android SDK built for") ||
      Build.PRODUCT.contains("sdk") || Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish")
}
