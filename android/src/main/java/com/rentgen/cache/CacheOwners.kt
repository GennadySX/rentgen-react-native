package com.rentgen.cache

object CacheOwners {
  private val markers = listOf(
    "image_manager_disk_cache" to "Glide",
    "image_cache" to "Fresco",
    "fresco" to "Fresco",
    "coil" to "Coil",
    "expo-image" to "expo-image",
    "fastimage" to "FastImage",
    "picasso-cache" to "Picasso",
    "http-cache" to "OkHttp",
    "okhttp" to "OkHttp",
    "webview" to "WebView",
    "org.chromium" to "WebView",
    "expo-file-system" to "expo-file-system",
    "imagepicker" to "Image picker",
    "react-native-image" to "Image picker",
    "camera" to "Camera",
    "lottie" to "Lottie",
  )

  fun of(relativePath: String): String {
    val lower = relativePath.lowercase()
    for ((marker, owner) in markers) {
      if (lower.contains(marker)) return owner
    }
    val first = relativePath.substringBefore('/')
    return if (first == relativePath) "Files" else first
  }
}
