package com.rentgen.device

import java.net.HttpURLConnection
import java.net.URL

object SpeedTest {
  val STEPS = listOf("ping", "down", "up")
  private const val DOWNLOAD_BYTES = 25_000_000
  private const val UPLOAD_BYTES = 10_000_000
  private const val LIMIT_NS = 6_000_000_000L

  @Volatile var base = "https://speed.cloudflare.com"

  fun measure(step: String): Double = when (step) {
    "ping" -> ping()
    "down" -> download()
    "up" -> upload()
    else -> throw IllegalArgumentException("unknown step $step")
  }

  private fun open(path: String): HttpURLConnection = (URL(base + path).openConnection() as HttpURLConnection).apply {
    connectTimeout = 8000
    readTimeout = 8000
    useCaches = false
  }

  private fun check(connection: HttpURLConnection) {
    val status = connection.responseCode
    if (status !in 200..299) throw java.io.IOException("HTTP $status")
  }

  private fun ping(): Double {
    val times = (0 until 5).map {
      val connection = open("/__down?bytes=0")
      val start = System.nanoTime()
      check(connection)
      val elapsed = System.nanoTime() - start
      connection.inputStream.use { it.readBytes() }
      elapsed / 1e6
    }
    return times.drop(1).min()
  }

  private fun download(): Double {
    val connection = open("/__down?bytes=$DOWNLOAD_BYTES")
    try {
      check(connection)
      val buffer = ByteArray(65536)
      val input = connection.inputStream
      val start = System.nanoTime()
      var total = 0L
      while (System.nanoTime() - start < LIMIT_NS) {
        val count = input.read(buffer)
        if (count < 0) break
        total += count
      }
      return mbps(total, System.nanoTime() - start)
    } finally {
      connection.disconnect()
    }
  }

  private fun upload(): Double {
    val connection = open("/__up")
    try {
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/octet-stream")
      connection.setFixedLengthStreamingMode(UPLOAD_BYTES)
      val output = connection.outputStream
      val chunk = ByteArray(65536)
      val start = System.nanoTime()
      var total = 0
      while (total < UPLOAD_BYTES && System.nanoTime() - start < LIMIT_NS) {
        val count = minOf(chunk.size, UPLOAD_BYTES - total)
        output.write(chunk, 0, count)
        total += count
      }
      if (total == UPLOAD_BYTES) {
        output.close()
        check(connection)
      }
      return mbps(total.toLong(), System.nanoTime() - start)
    } finally {
      connection.disconnect()
    }
  }

  private fun mbps(bytes: Long, nanos: Long): Double = bytes * 8 / 1e6 / (maxOf(nanos, 1L) / 1e9)
}
