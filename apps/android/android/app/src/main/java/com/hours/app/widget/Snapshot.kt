package com.hours.app.widget

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Parsed form of the widget snapshot. Every field is optional so an empty or old snapshot still draws. */
data class Snapshot(
    val date: String,
    val dayName: String,
    val dateLabel: String,
    val sentence: String,
    val done: Int,
    val total: Int,
    val agenda: List<AgendaItem>,
    val agendaMore: String,
    val next: NextUp?,
    val dayLine: DayLine?,
    val habits: List<Habit>,
) {
    /** True when the snapshot describes another day; widgets then ask the person to open Hours. */
    val stale: Boolean get() = date.isNotEmpty() && date != SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    val empty: Boolean get() = date.isEmpty()

    companion object {
        fun parse(json: String): Snapshot {
            val o = try { JSONObject(json) } catch (e: Exception) { JSONObject() }
            return Snapshot(
                date = o.optString("date"),
                dayName = o.optString("dayName", SimpleDateFormat("EEEE", Locale.getDefault()).format(Date())),
                dateLabel = o.optString("dateLabel"),
                sentence = o.optString("sentence"),
                done = o.optInt("done"),
                total = o.optInt("total"),
                agenda = o.optJSONArray("agenda").objects().map { AgendaItem.parse(it) },
                agendaMore = o.optString("agendaMore"),
                next = o.optJSONObject("next")?.let { NextUp.parse(it) },
                dayLine = o.optJSONObject("dayLine")?.let { DayLine.parse(it) },
                habits = o.optJSONArray("habits").objects().map { Habit.parse(it) },
            )
        }
    }
}

/** Category colour: a known category key, or explicit hex colours for light and dark. */
data class Tint(val category: String?, val colour: String?, val colourDark: String?) {
    companion object {
        fun parse(o: JSONObject) = Tint(o.str("category"), o.str("colour"), o.str("colourDark"))
    }
}

data class AgendaItem(
    val id: String,
    val title: String,
    val time: String,
    val startsAt: Long?,
    val subtitle: String,
    val tint: Tint,
    val done: Boolean,
    val next: Boolean,
) {
    companion object {
        fun parse(o: JSONObject) = AgendaItem(
            id = o.optString("id"),
            title = o.optString("title"),
            time = o.optString("time", "any"),
            startsAt = if (o.has("startsAt")) o.optLong("startsAt") else null,
            subtitle = o.optString("subtitle"),
            tint = Tint.parse(o),
            done = o.optBoolean("done"),
            next = o.optBoolean("next"),
        )
    }
}

data class NextUp(val title: String, val time: String, val startsAt: Long?, val then: String, val tint: Tint) {
    companion object {
        fun parse(o: JSONObject) = NextUp(
            title = o.optString("title"),
            time = o.optString("time"),
            startsAt = if (o.has("startsAt")) o.optLong("startsAt") else null,
            then = o.optString("then"),
            tint = Tint.parse(o),
        )
    }
}

data class DayLine(val now: Float, val blocks: List<Block>) {
    data class Block(val start: Float, val end: Float, val tint: Tint)

    companion object {
        fun parse(o: JSONObject) = DayLine(
            now = o.optDouble("now", 0.0).toFloat(),
            blocks = o.optJSONArray("blocks").objects().map {
                Block(it.optDouble("start", 0.0).toFloat(), it.optDouble("end", 0.0).toFloat(), Tint.parse(it))
            },
        )
    }
}

data class Habit(
    val id: String,
    val name: String,
    val kind: String,
    val done: Int,
    val target: Int,
    val label: String,
    val tint: Tint,
) {
    companion object {
        fun parse(o: JSONObject) = Habit(
            id = o.optString("id"),
            name = o.optString("name"),
            kind = o.optString("kind", "counter"),
            done = o.optInt("done"),
            target = o.optInt("target"),
            label = o.optString("label"),
            tint = Tint.parse(o),
        )
    }
}

private fun JSONArray?.objects(): List<JSONObject> {
    if (this == null) return emptyList()
    return (0 until length()).mapNotNull { optJSONObject(it) }
}

private fun JSONObject.str(name: String): String? = if (has(name) && !isNull(name)) optString(name).ifEmpty { null } else null
