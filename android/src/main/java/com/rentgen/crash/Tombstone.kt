package com.rentgen.crash

internal class Tombstone {
    class Frame(val pc: Long, val function: String, val offset: Long, val file: String)
    class Thread(val id: Long, val name: String, val frames: List<Frame>)

    var tid = 0L
    var signal = ""
    var code = ""
    var address: Long? = null
    var abort = ""
    var cause = ""
    val threads = ArrayList<Thread>()
    val log = ArrayList<String>()

    companion object {
        fun parse(bytes: ByteArray): Tombstone {
            val out = Tombstone()
            Proto(bytes).each { field, value ->
                when (field) {
                    6 -> out.tid = value.number
                    10 -> out.signal(value.message)
                    14 -> out.abort = value.text
                    15 -> if (out.cause.isEmpty()) value.message.each { f, v -> if (f == 1) out.cause = v.text }
                    16 -> out.thread(value.message)
                    18 -> out.logs(value.message)
                }
            }
            return out
        }
    }

    private fun signal(proto: Proto) {
        var hasAddress = false
        var fault = 0L
        proto.each { field, value ->
            when (field) {
                2 -> signal = value.text
                4 -> code = value.text
                8 -> hasAddress = value.number != 0L
                9 -> fault = value.number
            }
        }
        if (hasAddress) address = fault
    }

    private fun thread(entry: Proto) {
        var id = 0L
        var name = ""
        val frames = ArrayList<Frame>()
        entry.each { key, value ->
            if (key == 1) id = value.number
            if (key == 2) value.message.each { field, item ->
                if (field == 2) name = item.text
                if (field == 4) frames += frame(item.message)
            }
        }
        threads += Thread(id, name, frames)
    }

    private fun frame(proto: Proto): Frame {
        var pc = 0L
        var function = ""
        var offset = 0L
        var file = ""
        proto.each { field, value ->
            when (field) {
                1 -> pc = value.number
                4 -> function = value.text
                5 -> offset = value.number
                6 -> file = value.text
            }
        }
        return Frame(pc, function, offset, file)
    }

    private fun logs(buffer: Proto) {
        var name = ""
        val lines = ArrayList<String>()
        buffer.each { field, value ->
            if (field == 1) name = value.text
            if (field == 2) {
                var time = ""
                var tag = ""
                var message = ""
                value.message.each { f, v ->
                    when (f) {
                        1 -> time = v.text
                        5 -> tag = v.text
                        6 -> message = v.text
                    }
                }
                lines += "$time $tag: $message"
            }
        }
        if (name == "main") log += lines
    }
}

internal class Proto(private val bytes: ByteArray, private val from: Int = 0, private val to: Int = bytes.size) {
    inner class Value(val number: Long, private val start: Int, private val end: Int) {
        val text: String get() = String(bytes, start, end - start, Charsets.UTF_8)
        val message: Proto get() = Proto(bytes, start, end)
    }

    private var at = from

    fun each(visit: (Int, Value) -> Unit) {
        at = from
        while (at < to) {
            val tag = varint()
            val field = (tag ushr 3).toInt()
            when ((tag and 7).toInt()) {
                0 -> visit(field, Value(varint(), at, at))
                1 -> visit(field, Value(fixed(8), at, at))
                2 -> {
                    val size = varint()
                    require(size >= 0 && size <= to - at)
                    val start = at
                    at += size.toInt()
                    visit(field, Value(0, start, at))
                }
                5 -> visit(field, Value(fixed(4), at, at))
                else -> error("wire type")
            }
        }
    }

    private fun varint(): Long {
        var result = 0L
        var shift = 0
        while (true) {
            require(at < to && shift < 64)
            val b = bytes[at++].toInt()
            result = result or ((b and 0x7f).toLong() shl shift)
            if (b and 0x80 == 0) return result
            shift += 7
        }
    }

    private fun fixed(size: Int): Long {
        require(size <= to - at)
        var result = 0L
        for (i in 0 until size) result = result or ((bytes[at + i].toLong() and 0xff) shl (8 * i))
        at += size
        return result
    }
}
