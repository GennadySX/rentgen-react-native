package com.rentgen.crash

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.annotation.TargetApi
import java.io.File
import java.io.InputStream

internal object ExitReports {
    private const val DAY = 24 * 60 * 60 * 1000L
    private const val MAX_TRACE = 4 * 1024 * 1024
    private const val MAX_FRAMES = 200

    fun take(context: Context, marker: File): List<Map<String, Any?>> {
        if (Build.VERSION.SDK_INT < 30) return emptyList()
        return try {
            read(context, marker)
        } catch (_: Throwable) {
            emptyList()
        }
    }

    @TargetApi(30)
    @Synchronized
    private fun read(context: Context, marker: File): List<Map<String, Any?>> {
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return emptyList()
        val seen = try { marker.readText().trim().toLong() } catch (_: Throwable) { System.currentTimeMillis() - DAY }
        val exits = manager.getHistoricalProcessExitReasons(null, 0, 10).filter { it.timestamp > seen }
        if (exits.isEmpty()) return emptyList()
        marker.writeText(exits.maxOf { it.timestamp }.toString())
        return exits.sortedBy { it.timestamp }.mapNotNull { exit ->
            when (exit.reason) {
                ApplicationExitInfo.REASON_ANR -> anr(trace(exit)?.toString(Charsets.UTF_8) ?: "", exit.description ?: "", exit.timestamp)
                ApplicationExitInfo.REASON_CRASH_NATIVE -> native(trace(exit), exit.description ?: "", exit.timestamp)
                else -> null
            }
        }
    }

    @TargetApi(30)
    private fun trace(exit: ApplicationExitInfo): ByteArray? = try {
        exit.traceInputStream?.use { limited(it) }
    } catch (_: Throwable) {
        null
    }

    private fun limited(input: InputStream): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(64 * 1024)
        while (out.size() < MAX_TRACE) {
            val n = input.read(chunk)
            if (n < 0) break
            out.write(chunk, 0, n)
        }
        return out.toByteArray()
    }

    private val threadLine = Regex("""^"(.*)"\s.*?\btid=(\d+)\s*(.*)$""")
    private val javaLine = Regex("""^\s+at (.+?)\((.*)\)$""")
    private val nativeLine = Regex("""^\s+native: #\d+ pc ([0-9a-f]+)\s+(\S+)(?:\s+\((.*?)(?:\+(\d+))?\))?(?:\s+\(BuildId: .*\))?$""")

    fun anr(text: String, reason: String, date: Long): Map<String, Any?> {
        val threads = ArrayList<Map<String, Any?>>()
        val stack = StringBuilder()
        var frames = ArrayList<Map<String, Any?>>()
        var main = false
        for (line in text.lineSequence()) {
            val header = threadLine.find(line)
            if (header != null) {
                val (name, tid, state) = header.destructured
                main = name == "main" && threads.none { it["crashed"] == true }
                frames = ArrayList()
                threads += CrashRecord.thread(tid.toLong(), name, main, frames) + ("state" to state.trim())
                continue
            }
            if (line.isBlank()) {
                main = false
                frames = ArrayList()
                continue
            }
            val frame = frame(line) ?: continue
            if (frames.size < MAX_FRAMES) frames.add(frame)
            if (main) stack.append(line.trim()).append('\n')
        }
        return CrashRecord.report(
            kind = "anr", date = date, name = "ANR", message = reason.ifEmpty { "The app did not respond" }, stack = stack.toString(),
            crash = mapOf("type" to "anr", "platform" to "android", "thread" to "main", "threads" to threads),
        )
    }

    private fun frame(line: String): Map<String, Any?>? {
        javaLine.find(line)?.let {
            val (symbol, place) = it.destructured
            val file = place.substringBeforeLast(':')
            return mapOf("symbol" to symbol, "file" to file, "line" to (place.substringAfterLast(':', "").toIntOrNull() ?: 0), "app" to CrashRecord.isApp(symbol))
        }
        nativeLine.find(line)?.let {
            val (pc, path, symbol, offset) = it.destructured
            return nativeFrame(path, pc.trimStart('0').ifEmpty { "0" }, symbol, offset.toLongOrNull() ?: 0)
        }
        val note = line.trim()
        return if (note.startsWith("- ")) mapOf("symbol" to note.removePrefix("- "), "note" to true, "app" to false) else null
    }

    private fun nativeFrame(path: String, pc: String, symbol: String, offset: Long): Map<String, Any?> {
        val out = linkedMapOf<String, Any?>("image" to path.substringAfterLast('/'), "address" to "0x$pc", "app" to path.contains("/data/"))
        if (symbol.isNotEmpty()) {
            out["symbol"] = symbol
            out["offset"] = offset
        }
        return out
    }

    fun native(trace: ByteArray?, reason: String, date: Long): Map<String, Any?> {
        val tombstone = try { trace?.takeIf { it.isNotEmpty() }?.let(Tombstone::parse) } catch (_: Throwable) { null }
        val signal = tombstone?.signal.orEmpty().ifEmpty { "Native crash" }
        val crashed = tombstone?.threads?.firstOrNull { it.id == tombstone.tid }
        val address = tombstone?.address?.let { "0x" + java.lang.Long.toHexString(it) }
        val message = listOf(
            tombstone?.abort.orEmpty(), tombstone?.cause.orEmpty(),
            if (address != null) "Invalid memory access at $address" else "", reason,
        ).firstOrNull { it.isNotBlank() } ?: "The app crashed in native code"
        val threads = tombstone?.threads.orEmpty().sortedBy { if (it === crashed) 0 else 1 }.map { thread ->
            CrashRecord.thread(thread.id, thread.name, thread === crashed, thread.frames.take(MAX_FRAMES).map {
                nativeFrame(it.file, java.lang.Long.toHexString(it.pc), it.function, it.offset)
            })
        }
        val stack = crashed?.frames.orEmpty().withIndex().joinToString("\n") { (i, f) ->
            "#%02d pc %016x  %s%s".format(i, f.pc, f.file, if (f.function.isEmpty()) "" else " (${f.function}+${f.offset})")
        }
        val crash = linkedMapOf<String, Any?>("type" to "signal", "platform" to "android", "thread" to crashed?.name.orEmpty(), "threads" to threads)
        if (tombstone != null) {
            crash["signal"] = tombstone.signal
            crash["codeName"] = tombstone.code
            if (address != null) crash["address"] = address
            crash["log"] = tombstone.log.takeLast(100)
        }
        return CrashRecord.report("crash", date, signal, message, stack, crash)
    }
}
