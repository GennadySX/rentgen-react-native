package com.rentgen.crash

import java.io.PrintWriter
import java.io.StringWriter

internal object CrashRecord {
    private const val MAX_THREADS = 96
    private const val CRASHED_FRAMES = 200
    private const val OTHER_FRAMES = 48
    private val system = listOf(
        "java.", "javax.", "jdk.", "sun.", "kotlin.", "kotlinx.", "android.", "androidx.", "com.android.", "dalvik.", "libcore.",
        "com.google.android.", "com.facebook.react.", "com.facebook.jni.", "io.flutter.", "okhttp3.", "okio.",
    )

    fun isApp(className: String): Boolean = system.none { className.startsWith(it) }

    fun of(thread: Thread, error: Throwable, platform: String, details: Map<String, Any?> = emptyMap()): Map<String, Any?> {
        val trace = StringWriter().also { error.printStackTrace(PrintWriter(it)) }.toString()
        val others = try {
            Thread.getAllStackTraces().filterKeys { it !== thread && !it.name.startsWith("rentgen") }
        } catch (_: Throwable) {
            emptyMap()
        }
        val threads = ArrayList<Map<String, Any?>>()
        threads += thread(threadId(thread), thread.name, true, frames(root(error).stackTrace, CRASHED_FRAMES))
        others.entries.sortedBy { if (it.key.name == "main") -1L else threadId(it.key) }.take(MAX_THREADS).forEach { (other, stack) ->
            threads += thread(threadId(other), other.name, false, frames(stack, OTHER_FRAMES))
        }
        return report(
            kind = "crash", date = System.currentTimeMillis(), name = error.javaClass.name, message = error.message ?: "", stack = trace,
            crash = details + mapOf("type" to "exception", "platform" to platform, "thread" to thread.name, "threads" to threads, "causes" to causes(error)),
        )
    }

    fun report(kind: String, date: Long, name: String, message: String, stack: String, crash: Map<String, Any?>): Map<String, Any?> = mapOf(
        "t" to "error", "kind" to kind, "ts" to date, "name" to name, "msg" to message, "stack" to stack, "previous" to true, "crash" to crash,
    )

    fun thread(id: Long, name: String, crashed: Boolean, frames: List<Map<String, Any?>>): Map<String, Any?> =
        mapOf("id" to id, "name" to name, "crashed" to crashed, "frames" to frames)

    private fun threadId(thread: Thread): Long {
        @Suppress("DEPRECATION")
        return thread.id
    }

    private fun root(error: Throwable): Throwable {
        var current = error
        repeat(20) { current = current.cause?.takeIf { it !== current } ?: return current }
        return current
    }

    private fun causes(error: Throwable): List<Map<String, Any?>> {
        val out = ArrayList<Map<String, Any?>>()
        var current = error.cause
        while (current != null && out.size < 10) {
            out += mapOf("name" to current.javaClass.name, "msg" to (current.message ?: ""))
            current = current.cause
        }
        return out
    }

    private fun frames(stack: Array<StackTraceElement>, max: Int): List<Map<String, Any?>> = stack.take(max).map {
        mapOf("symbol" to "${it.className}.${it.methodName}", "file" to (it.fileName ?: ""), "line" to maxOf(it.lineNumber, 0), "app" to isApp(it.className))
    }
}
