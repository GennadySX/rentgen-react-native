package com.rentgen.metrics

import android.view.Choreographer

class FrameMonitor(private val refreshRate: () -> Double) : Choreographer.FrameCallback {
  data class Window(val fps: Double, val jankyPercent: Double)

  private var running = false
  private var frames = 0
  private var janky = 0
  private var lastFrameNanos = 0L
  private var windowStartNanos = 0L

  fun start() {
    if (running) return
    running = true
    frames = 0
    janky = 0
    lastFrameNanos = 0
    windowStartNanos = System.nanoTime()
    Choreographer.getInstance().postFrameCallback(this)
  }

  fun stop() {
    running = false
    Choreographer.getInstance().removeFrameCallback(this)
  }

  fun drain(): Window? {
    val now = System.nanoTime()
    val seconds = maxOf((now - windowStartNanos) / NANOS_PER_SECOND, 0.001)
    val window = if (running) Window(frames / seconds, if (frames > 0) janky * 100.0 / frames else 0.0) else null
    frames = 0
    janky = 0
    windowStartNanos = now
    return window
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!running) return
    val interval = NANOS_PER_SECOND / refreshRate()
    if (lastFrameNanos > 0 && frameTimeNanos - lastFrameNanos > interval * JANK_FACTOR) janky++
    lastFrameNanos = frameTimeNanos
    frames++
    Choreographer.getInstance().postFrameCallback(this)
  }

  private companion object {
    const val NANOS_PER_SECOND = 1_000_000_000.0
    const val JANK_FACTOR = 1.5
  }
}
