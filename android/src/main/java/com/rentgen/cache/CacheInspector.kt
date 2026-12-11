package com.rentgen.cache

import android.content.Context
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.File

class CacheInspector(private val context: Context) {
  private data class Root(val id: String, val name: String, val dir: File)
  private data class Entry(val root: Root, val file: File, val relative: String, val size: Long)

  private fun roots(): List<Root> =
    listOfNotNull(
      Root("cache", "cacheDir", context.cacheDir),
      context.externalCacheDir?.let { Root("external", "externalCacheDir", it) },
    ).filter { it.dir.exists() }

  fun list(limit: Int): WritableMap {
    val entries = mutableListOf<Entry>()
    val rootsOut = Arguments.createArray()
    for (root in roots()) {
      var size = 0L
      var count = 0
      root.dir.walkTopDown().onFail { _, _ -> }.filter { it.isFile }.forEach { file ->
        val length = file.length()
        size += length
        count++
        entries.add(Entry(root, file, file.relativeTo(root.dir).path, length))
      }
      rootsOut.pushMap(Arguments.createMap().apply {
        putString("id", root.id)
        putString("name", root.name)
        putString("path", root.dir.absolutePath)
        putDouble("size", size.toDouble())
        putInt("count", count)
      })
    }
    entries.sortByDescending { it.size }
    val filesOut = Arguments.createArray()
    entries.take(limit).forEachIndexed { index, entry ->
      filesOut.pushMap(Arguments.createMap().apply {
        putString("root", entry.root.id)
        putString("path", entry.relative)
        putDouble("size", entry.size.toDouble())
        putDouble("mtime", entry.file.lastModified().toDouble())
        putString("kind", FileKind.of(entry.file, index < SNIFF_LIMIT))
        putString("owner", CacheOwners.of(entry.relative))
      })
    }
    return Arguments.createMap().apply {
      putArray("roots", rootsOut)
      putArray("files", filesOut)
      putInt("total", entries.size)
    }
  }

  fun read(rootId: String, path: String, maxBytes: Int): WritableMap {
    val file = resolve(rootId, path) ?: throw IllegalArgumentException("File is outside the cache")
    if (!file.isFile) throw IllegalArgumentException("Not a file")
    val out = Arguments.createMap()
    out.putString("root", rootId)
    out.putString("path", path)
    out.putDouble("size", file.length().toDouble())
    out.putString("mime", FileKind.mime(file))
    if (file.length() <= maxBytes) out.putString("data", Base64.encodeToString(file.readBytes(), Base64.NO_WRAP))
    return out
  }

  fun delete(rootId: String, path: String): Boolean {
    val root = roots().firstOrNull { it.id == rootId } ?: return false
    if (path.isEmpty()) {
      root.dir.listFiles()?.forEach { it.deleteRecursively() }
      return true
    }
    val file = resolve(rootId, path) ?: return false
    return file.deleteRecursively()
  }

  private fun resolve(rootId: String, path: String): File? {
    val root = roots().firstOrNull { it.id == rootId } ?: return null
    val base = root.dir.canonicalFile
    val file = File(base, path).canonicalFile
    return if (file.path.startsWith(base.path + File.separator)) file else null
  }

  private companion object {
    const val SNIFF_LIMIT = 3000
  }
}
