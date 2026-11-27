package com.hours.app.widget

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.ColorFilter
import androidx.glance.GlanceModifier
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.Action
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.ContentScale
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontFamily
import androidx.glance.text.FontStyle
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.hours.app.MainActivity
import com.hours.app.R
import androidx.glance.color.ColorProvider as dayNight

/**
 * Shared pieces for the Hours widgets. Colours come from res/values (Paper parchment) and
 * res/values-night (Study), so the widgets follow the system light or dark mode by themselves.
 */
object W {
    val ground = ColorProvider(R.color.widget_ground)
    val text = ColorProvider(R.color.widget_text)
    val quiet = ColorProvider(R.color.widget_quiet)
    val quieter = ColorProvider(R.color.widget_then)
    val rule = ColorProvider(R.color.widget_rule)
    val ruleStrong = ColorProvider(R.color.widget_rule_strong)
    val ring = ColorProvider(R.color.widget_ring)
    val buttonFg = ColorProvider(R.color.widget_button_fg)

    fun serif(size: TextUnit, color: ColorProvider = text, italic: Boolean = false) = TextStyle(
        color = color, fontSize = size, fontFamily = FontFamily.Serif,
        fontStyle = if (italic) FontStyle.Italic else FontStyle.Normal, fontWeight = FontWeight.Normal,
    )

    fun sans(size: TextUnit, color: ColorProvider = quiet, medium: Boolean = false) = TextStyle(
        color = color, fontSize = size, fontWeight = if (medium) FontWeight.Medium else FontWeight.Normal,
    )

    /** Category colour for a name, dot or block. Explicit colours win over the category key. */
    fun tint(t: Tint): ColorProvider {
        val light = parse(t.colour)
        if (light != null) return dayNight(day = Color(light), night = Color(parse(t.colourDark) ?: light))
        return when (t.category) {
            "work" -> ColorProvider(R.color.widget_work)
            "personal" -> ColorProvider(R.color.widget_personal)
            else -> text
        }
    }

    fun tintInt(context: Context, t: Tint, night: Boolean): Int {
        val explicit = if (night) parse(t.colourDark) ?: parse(t.colour) else parse(t.colour)
        if (explicit != null) return explicit
        val res = when (t.category) {
            "work" -> R.color.widget_work
            "personal" -> R.color.widget_personal
            else -> R.color.widget_text
        }
        return context.getColor(res)
    }

    private fun parse(hex: String?): Int? =
        try { hex?.let { android.graphics.Color.parseColor(it) } } catch (e: IllegalArgumentException) { null }

    fun openApp(): Action = actionStartActivity<MainActivity>()

    fun openAdd(context: Context, voice: Boolean = false): Action = actionStartActivity(
        Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse(if (voice) "hours://add?voice=1" else "hours://add"))
    )

    fun completeTask(id: String): Action = actionRunCallback<CompleteTaskAction>(actionParametersOf(CompleteTaskAction.TASK_ID to id))
    fun logHabit(id: String): Action = actionRunCallback<LogHabitAction>(actionParametersOf(LogHabitAction.HABIT_ID to id))

    /** "in 1 h 16 m", "now", or null when the time is unknown. */
    fun relative(startsAt: Long?, now: Long = System.currentTimeMillis()): String? {
        if (startsAt == null) return null
        val mins = ((startsAt - now) / 60_000L).toInt()
        if (mins <= 0) return "now"
        val h = mins / 60
        val m = mins % 60
        return buildString {
            append("in ")
            if (h > 0) append("$h h ")
            append("$m m")
        }.trim()
    }

    fun isNight(context: Context) =
        (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
}

@Composable
fun Rule(strong: Boolean = false) {
    Spacer(GlanceModifier.fillMaxWidth().height(1.dp).background(if (strong) W.ruleStrong else W.rule))
}

@Composable
fun RoundButton(action: Action, icon: Int, label: String, filled: Boolean = true) {
    Box(
        modifier = GlanceModifier.size(48.dp)
            .background(ImageProvider(if (filled) R.drawable.widget_circle else R.drawable.widget_circle_outline))
            .clickable(action),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            provider = ImageProvider(icon),
            contentDescription = label,
            modifier = GlanceModifier.size(if (filled) 20.dp else 18.dp),
            colorFilter = ColorFilter.tint(if (filled) W.buttonFg else W.text),
        )
    }
}

@Composable
fun Placeholder(context: Context, text: String) {
    Text(
        text = text,
        style = W.serif(15.sp, W.quiet, italic = true),
        modifier = GlanceModifier.clickable(W.openApp()),
    )
}

/** Uppercase small label, used for "Next · 3:30" and "Habits". */
@Composable
fun Label(text: String) {
    Text(text = text.uppercase(), style = W.sans(11.sp))
}

@Composable
fun DayLineImage(context: Context, line: DayLine?) {
    if (line == null) return
    Image(
        provider = ImageProvider(dayLineBitmap(context, line)),
        contentDescription = "Day so far",
        modifier = GlanceModifier.fillMaxWidth().height(10.dp),
        contentScale = ContentScale.FillBounds,
    )
}

/** Draws the day line (track, past, blocks, now dot) as a small bitmap; Glance has no free drawing. */
fun dayLineBitmap(context: Context, line: DayLine): Bitmap {
    val night = W.isNight(context)
    val w = 720f
    val h = 30f
    val bmp = Bitmap.createBitmap(w.toInt(), h.toInt(), Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val p = Paint(Paint.ANTI_ALIAS_FLAG)
    val mid = h / 2f
    val textColour = context.getColor(R.color.widget_text)
    p.color = context.getColor(R.color.widget_dayline_track)
    c.drawRect(0f, mid - 1.5f, w, mid + 1.5f, p)
    val now = line.now.coerceIn(0f, 1f)
    p.color = textColour
    p.alpha = 102
    c.drawRect(0f, mid - 1.5f, w * now, mid + 1.5f, p)
    p.alpha = 255
    for (b in line.blocks) {
        p.color = W.tintInt(context, b.tint, night)
        c.drawRoundRect(RectF(w * b.start.coerceIn(0f, 1f), mid - 10f, w * b.end.coerceIn(0f, 1f), mid + 10f), 10f, 10f, p)
    }
    p.color = textColour
    c.drawCircle((w * now).coerceIn(13f, w - 13f), mid, 13f, p)
    return bmp
}

/** One agenda row: time, title, done circle. The next item is larger and in its category colour. */
@Composable
fun AgendaRow(context: Context, item: AgendaItem, first: Boolean) {
    Column(GlanceModifier.fillMaxWidth()) {
        Rule(strong = item.next && first)
        Row(
            modifier = GlanceModifier.fillMaxWidth().padding(vertical = if (item.next) 6.dp else 0.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = item.time,
                style = W.sans(12.sp, if (item.next) W.text else W.quiet, medium = item.next),
                modifier = GlanceModifier.width(46.dp),
            )
            Column(GlanceModifier.defaultWeight().clickable(W.openApp())) {
                if (item.next && !item.done) {
                    Text(item.title, style = W.serif(21.sp, W.tint(item.tint), italic = true), maxLines = 1)
                    val sub = listOfNotNull(W.relative(item.startsAt), item.subtitle.ifEmpty { null }).joinToString("  ·  ")
                    if (sub.isNotEmpty()) Text(sub, style = W.sans(11.sp), maxLines = 1)
                } else {
                    Text(item.title, style = W.serif(18.sp, if (item.done) W.quiet else W.text), maxLines = 1)
                }
            }
            val ring = when {
                item.done -> R.drawable.widget_dot
                item.next -> R.drawable.widget_ring_strong
                else -> R.drawable.widget_ring
            }
            Box(
                modifier = GlanceModifier.size(44.dp).let { if (item.done) it else it.clickable(W.completeTask(item.id)) },
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    provider = ImageProvider(ring),
                    contentDescription = if (item.done) "${item.title} done" else "Mark ${item.title} done",
                    modifier = GlanceModifier.size(if (item.next) 16.dp else 14.dp),
                    colorFilter = if (item.done) ColorFilter.tint(W.ring) else null,
                )
            }
        }
    }
}

/** A habit row: name and progress dots, or the streak for habits without a daily count. */
@Composable
fun HabitRow(habit: Habit, first: Boolean) {
    Column(GlanceModifier.fillMaxWidth()) {
        if (!first) Rule()
        Row(
            modifier = GlanceModifier.fillMaxWidth().height(44.dp).let {
                if (habit.target > 0 && habit.done < habit.target) it.clickable(W.logHabit(habit.id)) else it.clickable(W.openApp())
            },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(habit.name, style = W.serif(17.sp), maxLines = 1, modifier = GlanceModifier.defaultWeight())
            when {
                habit.target in 1..8 -> Row(GlanceModifier.padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val fill = if (habit.kind == "slots") W.text else W.tint(habit.tint)
                    for (i in 0 until habit.target) {
                        if (i > 0) Spacer(GlanceModifier.width(3.dp))
                        val done = i < habit.done
                        Image(
                            provider = ImageProvider(if (done) R.drawable.widget_dot else R.drawable.widget_dot_ring),
                            contentDescription = null,
                            modifier = GlanceModifier.size(7.dp),
                            colorFilter = if (done) ColorFilter.tint(fill) else null,
                        )
                    }
                }
                else -> Text(
                    habit.label.ifEmpty { if (habit.target > 0) "${habit.done} of ${habit.target}" else "" },
                    style = W.sans(11.sp),
                    modifier = GlanceModifier.padding(end = 8.dp),
                )
            }
        }
    }
}

/** The "Next" panel: label, large italic title, what follows, and the day line. */
@Composable
fun NextPanel(context: Context, snap: Snapshot, titleSize: TextUnit = 34.sp) {
    val next = snap.next
    Column(GlanceModifier.fillMaxWidth().clickable(W.openApp())) {
        if (next == null) {
            Label("Next")
            Spacer(GlanceModifier.height(8.dp))
            Text("Nothing else today", style = W.serif(22.sp, W.quiet, italic = true))
        } else {
            Label(if (next.time.isNotEmpty()) "Next  ·  ${next.time}" else "Next")
            Spacer(GlanceModifier.height(8.dp))
            Text(next.title, style = W.serif(titleSize, W.tint(next.tint), italic = true), maxLines = 2)
            if (next.then.isNotEmpty()) {
                Spacer(GlanceModifier.height(6.dp))
                Text(next.then, style = W.serif(15.sp, W.quieter), maxLines = 1)
            }
        }
    }
}
