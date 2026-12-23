package com.rentgen.stores

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import java.io.File

class SQLiteFiles(private val context: Context) {
  private val reads = Regex("^\\s*(select|pragma|with|explain|values)\\b", RegexOption.IGNORE_CASE)

  private fun dir(): File? = context.getDatabasePath("rentgen").parentFile

  fun list(): List<Map<String, String>> {
    val files = dir()?.listFiles() ?: return emptyList()
    return files.filter { it.isFile && isSQLite(it) }.sortedBy { it.name }
      .map { mapOf("name" to it.name, "path" to it.canonicalPath) }
  }

  private fun isSQLite(file: File): Boolean {
    val name = file.name
    if (name.endsWith("-wal") || name.endsWith("-shm") || name.endsWith("-journal")) return false
    return try {
      file.inputStream().use { input ->
        val header = ByteArray(16)
        input.read(header) == 16 && String(header, Charsets.US_ASCII) == "SQLite format 3\u0000"
      }
    } catch (e: Exception) {
      false
    }
  }

  fun query(path: String, sql: String, limit: Int): Map<String, Any?> {
    val file = File(path).canonicalFile
    val root = dir()?.canonicalPath
    require(root != null && file.parent == root && file.isFile) { "No database file at $path" }
    val db = SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READWRITE)
    try {
      if (reads.containsMatchIn(sql)) return read(db.rawQuery(sql, null), limit)
      db.execSQL(sql)
      val changes = read(db.rawQuery("SELECT changes(), last_insert_rowid()", null), 1)["rows"] as List<*>
      return mapOf("columns" to listOf("changes", "lastInsertRowId"), "rows" to changes, "total" to 1)
    } finally {
      db.close()
    }
  }

  private fun read(cursor: Cursor, limit: Int): Map<String, Any?> = cursor.use {
    val columns = it.columnNames.toList()
    val rows = ArrayList<List<Any?>>()
    while (rows.size < limit && it.moveToNext()) {
      rows.add((0 until columns.size).map { i -> value(it, i) })
    }
    mapOf("columns" to columns, "rows" to rows, "total" to it.count)
  }

  private fun value(cursor: Cursor, i: Int): Any? = when (cursor.getType(i)) {
    Cursor.FIELD_TYPE_NULL -> null
    Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i).toDouble()
    Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(i)
    Cursor.FIELD_TYPE_BLOB -> cursor.getBlob(i).let { blob ->
      if (blob.size <= 64) "x'" + blob.joinToString("") { b -> "%02x".format(b) } + "'" else "<${blob.size} bytes>"
    }
    else -> cursor.getString(i)
  }
}
