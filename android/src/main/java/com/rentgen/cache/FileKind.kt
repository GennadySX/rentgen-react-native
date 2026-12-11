package com.rentgen.cache

import java.io.File

object FileKind {
  private val byExtension = mapOf(
    "png" to "image", "jpg" to "image", "jpeg" to "image", "gif" to "image", "webp" to "image",
    "heic" to "image", "heif" to "image", "bmp" to "image", "svg" to "image", "ico" to "image", "avif" to "image",
    "mp4" to "video", "mov" to "video", "m4v" to "video", "webm" to "video", "m3u8" to "video", "ts" to "video",
    "mp3" to "audio", "m4a" to "audio", "aac" to "audio", "wav" to "audio", "ogg" to "audio",
    "json" to "data", "xml" to "data", "txt" to "data", "html" to "data", "js" to "code", "bundle" to "code", "hbc" to "code",
    "ttf" to "font", "otf" to "font", "woff" to "font", "woff2" to "font",
    "db" to "database", "sqlite" to "database", "realm" to "database",
    "zip" to "archive", "gz" to "archive", "tar" to "archive",
    "pdf" to "document",
  )

  fun of(file: File, sniff: Boolean): String {
    byExtension[file.extension.lowercase()]?.let { return it }
    if (!sniff) return "other"
    return sniffImage(file) ?: "other"
  }

  fun mime(file: File): String {
    val header = readHeader(file) ?: return "application/octet-stream"
    return imageMime(header) ?: "application/octet-stream"
  }

  private fun sniffImage(file: File): String? {
    val header = readHeader(file) ?: return null
    return if (imageMime(header) != null) "image" else null
  }

  private fun readHeader(file: File): ByteArray? =
    try {
      file.inputStream().use { input ->
        val buffer = ByteArray(12)
        val read = input.read(buffer)
        if (read < 4) null else buffer
      }
    } catch (e: Exception) {
      null
    }

  private fun imageMime(b: ByteArray): String? {
    fun at(i: Int) = b[i].toInt() and 0xFF
    return when {
      at(0) == 0x89 && at(1) == 0x50 && at(2) == 0x4E && at(3) == 0x47 -> "image/png"
      at(0) == 0xFF && at(1) == 0xD8 && at(2) == 0xFF -> "image/jpeg"
      at(0) == 0x47 && at(1) == 0x49 && at(2) == 0x46 -> "image/gif"
      at(0) == 0x52 && at(1) == 0x49 && at(2) == 0x46 && at(3) == 0x46 && b.size >= 12 && at(8) == 0x57 && at(9) == 0x45 && at(10) == 0x42 && at(11) == 0x50 -> "image/webp"
      b.size >= 12 && at(4) == 0x66 && at(5) == 0x74 && at(6) == 0x79 && at(7) == 0x70 && at(8) == 0x68 && at(9) == 0x65 && at(10) == 0x69 -> "image/heic"
      b.size >= 12 && at(4) == 0x66 && at(5) == 0x74 && at(6) == 0x79 && at(7) == 0x70 && at(8) == 0x61 && at(9) == 0x76 && at(10) == 0x69 -> "image/avif"
      at(0) == 0x42 && at(1) == 0x4D -> "image/bmp"
      else -> null
    }
  }
}
