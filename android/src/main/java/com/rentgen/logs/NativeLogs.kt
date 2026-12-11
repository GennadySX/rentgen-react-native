package com.rentgen.logs

import android.os.Process
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableArray
import java.util.ArrayDeque
import java.util.Locale

object NativeLogs {
  private val line = Regex("""^\s*(\d+)\.(\d{3})\s+\d+\s+\d+\s+([VDIWEFA])\s+(.*?)\s*:\s(.*)$""")

  fun read(sinceMs: Double, limit: Int): WritableArray {
    val since = String.format(Locale.US, "%.3f", sinceMs / 1000.0)
    val command = arrayOf("logcat", "-d", "-v", "epoch", "--pid=" + Process.myPid(), "-T", since)
    val process = Runtime.getRuntime().exec(command)
    val entries = ArrayDeque<Entry>()
    try {
      process.inputStream.bufferedReader().useLines { lines ->
        for (text in lines) {
          val entry = parse(text) ?: continue
          if (entry.ts < sinceMs) continue
          entries.addLast(entry)
          if (entries.size > limit) entries.removeFirst()
        }
      }
    } finally {
      process.destroy()
    }
    val out = Arguments.createArray()
    for (e in entries) {
      val map = Arguments.createMap()
      map.putDouble("ts", e.ts)
      map.putString("level", e.level)
      map.putString("tag", e.tag)
      map.putString("msg", e.msg)
      out.pushMap(map)
    }
    return out
  }

  fun parse(text: String): Entry? {
    val m = line.find(text) ?: return null
    val (sec, ms, level, tag, msg) = m.destructured
    val ts = sec.toDouble() * 1000.0 + ms.toDouble()
    return Entry(ts, levelName(level), tag, msg)
  }

  private fun levelName(level: String): String = when (level) {
    "V" -> "verbose"
    "D" -> "debug"
    "I" -> "info"
    "W" -> "warn"
    "E" -> "error"
    "F", "A" -> "fault"
    else -> "log"
  }

  data class Entry(val ts: Double, val level: String, val tag: String, val msg: String)
}
