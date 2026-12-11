package com.rentgen.metrics

import android.os.Debug
import android.os.Process
import android.os.SystemClock
import java.io.File

class ProcessStats {
  private var lastCpuMs = -1L
  private var lastWallMs = 0L

  fun cpuPercent(): Double? {
    val cpuMs = Process.getElapsedCpuTime()
    val wallMs = SystemClock.elapsedRealtime()
    val result = if (lastCpuMs >= 0 && wallMs > lastWallMs) (cpuMs - lastCpuMs) * 100.0 / (wallMs - lastWallMs) else null
    lastCpuMs = cpuMs
    lastWallMs = wallMs
    return result
  }

  fun memoryMB(): Double {
    val memory = Debug.MemoryInfo()
    Debug.getMemoryInfo(memory)
    return memory.totalPss / 1024.0
  }

  fun threadCount(): Int? =
    try {
      File("/proc/self/status").useLines { lines ->
        lines.firstOrNull { it.startsWith("Threads:") }?.substring(8)?.trim()?.toIntOrNull()
      }
    } catch (e: Exception) {
      null
    }
}
