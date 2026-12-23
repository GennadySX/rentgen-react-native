package com.rentgen.stores

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import java.io.File

class Stores(private val context: Context) {
  data class Store(val id: String, val name: String, val readOnly: Boolean)

  private fun prefsNames(): List<String> =
    File(context.applicationInfo.dataDir, "shared_prefs").listFiles()
      ?.filter { it.name.endsWith(".xml") }
      ?.map { it.name.removeSuffix(".xml") }
      ?.filter { it != "rentgen-location" }
      ?.sorted() ?: emptyList()

  private fun dataStoreFiles(): List<File> =
    File(context.filesDir, "datastore").listFiles()
      ?.filter { it.isFile && it.name.endsWith(".preferences_pb") }
      ?.sortedBy { it.name } ?: emptyList()

  fun list(): List<Store> =
    prefsNames().map { Store("prefs:$it", "prefs: $it", false) } +
      dataStoreFiles().map { Store("datastore:${it.name}", "DataStore: ${it.name.removeSuffix(".preferences_pb")}", true) }

  private fun prefs(id: String): SharedPreferences {
    require(id.startsWith("prefs:")) { "Unknown storage $id" }
    return context.getSharedPreferences(id.removePrefix("prefs:"), Context.MODE_PRIVATE)
  }

  fun read(id: String): Map<String, String> {
    if (id.startsWith("datastore:")) {
      val file = File(File(context.filesDir, "datastore"), id.removePrefix("datastore:"))
      require(file.isFile && file.parentFile?.canonicalPath == File(context.filesDir, "datastore").canonicalPath) { "Unknown storage $id" }
      return PreferencesProto.read(file.readBytes())
    }
    return prefs(id).all.mapValues { (_, v) ->
      when (v) {
        null -> "null"
        is String -> v
        is Set<*> -> JSONArray(v.map { it.toString() }).toString()
        else -> v.toString()
      }
    }
  }

  fun set(id: String, key: String, value: String) {
    readOnly(id)
    val prefs = prefs(id)
    val editor = prefs.edit()
    val text = value.trim()
    when (prefs.all[key]) {
      is Int -> editor.putInt(key, text.toInt())
      is Long -> editor.putLong(key, text.toLong())
      is Float -> editor.putFloat(key, text.toFloat())
      is Boolean -> editor.putBoolean(key, text.toBooleanStrict())
      is Set<*> -> editor.putStringSet(key, parseSet(value))
      else -> editor.putString(key, value)
    }
    editor.commit()
  }

  fun remove(id: String, key: String) {
    readOnly(id)
    prefs(id).edit().remove(key).commit()
  }

  private fun readOnly(id: String) {
    if (id.startsWith("datastore:")) {
      throw IllegalStateException("DataStore is read-only from React Native: the app's DataStore instance owns the file")
    }
  }

  private fun parseSet(value: String): Set<String> = try {
    val array = JSONArray(value)
    (0 until array.length()).map { array.get(it).toString() }.toSet()
  } catch (e: Exception) {
    setOf(value)
  }
}

object PreferencesProto {
  private class Reader(private val bytes: ByteArray, private var pos: Int = 0, private val end: Int = bytes.size) {
    val done get() = pos >= end

    fun varint(): Long {
      var shift = 0
      var result = 0L
      while (pos < end) {
        val b = bytes[pos++].toInt()
        result = result or ((b and 0x7f).toLong() shl shift)
        if (b and 0x80 == 0) return result
        shift += 7
      }
      return result
    }

    fun fixed32(): Int {
      var v = 0
      for (i in 0 until 4) v = v or ((bytes[pos++].toInt() and 0xff) shl (8 * i))
      return v
    }

    fun fixed64(): Long {
      var v = 0L
      for (i in 0 until 8) v = v or ((bytes[pos++].toLong() and 0xff) shl (8 * i))
      return v
    }

    fun sub(): Reader {
      val length = varint().toInt()
      val reader = Reader(bytes, pos, pos + length)
      pos += length
      return reader
    }

    fun string(): String {
      val length = varint().toInt()
      val text = String(bytes, pos, length, Charsets.UTF_8)
      pos += length
      return text
    }

    fun skipBytes(count: Int) {
      pos += count
    }

    fun skip(wire: Int) {
      when (wire) {
        0 -> varint()
        1 -> pos += 8
        2 -> pos += varint().toInt()
        5 -> pos += 4
        else -> pos = end
      }
    }
  }

  fun read(bytes: ByteArray): Map<String, String> {
    val out = sortedMapOf<String, String>()
    val root = Reader(bytes)
    while (!root.done) {
      val tag = root.varint().toInt()
      if (tag ushr 3 != 1 || tag and 7 != 2) { root.skip(tag and 7); continue }
      val entry = root.sub()
      var key = ""
      var value = ""
      while (!entry.done) {
        val t = entry.varint().toInt()
        when {
          t ushr 3 == 1 && t and 7 == 2 -> key = entry.string()
          t ushr 3 == 2 && t and 7 == 2 -> value = value(entry.sub())
          else -> entry.skip(t and 7)
        }
      }
      out[key] = value
    }
    return out
  }

  private fun value(r: Reader): String {
    var out = ""
    while (!r.done) {
      val t = r.varint().toInt()
      out = when (t ushr 3) {
        1 -> (r.varint() != 0L).toString()
        2 -> java.lang.Float.intBitsToFloat(r.fixed32()).toString()
        3 -> r.varint().toInt().toString()
        4 -> r.varint().toString()
        5 -> r.string()
        6 -> {
          val set = r.sub()
          val items = mutableListOf<String>()
          while (!set.done) {
            val s = set.varint().toInt()
            if (s ushr 3 == 1 && s and 7 == 2) items.add(set.string()) else set.skip(s and 7)
          }
          JSONArray(items).toString()
        }
        7 -> java.lang.Double.longBitsToDouble(r.fixed64()).toString()
        8 -> {
          val size = r.varint().toInt()
          r.skipBytes(size)
          "<$size bytes>"
        }
        else -> { r.skip(t and 7); out }
      }
    }
    return out
  }
}
