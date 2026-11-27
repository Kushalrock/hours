package com.hours.app.widget

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.LocalSize
import androidx.glance.action.ActionParameters
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.Text
import com.hours.app.ActionQueue
import com.hours.app.R
import org.json.JSONObject

/** Base for every Hours widget: reads the latest snapshot and redraws when it changes. */
abstract class HoursWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val flow = WidgetStore.flow(context)
        provideContent {
            val published by flow.collectAsState()
            val snap = remember(published) { Snapshot.parse(published?.json ?: "{}") }
            Content(LocalContext.current, snap)
        }
    }

    @Composable
    abstract fun Content(context: Context, snap: Snapshot)
}

private val frame = GlanceModifier.fillMaxSize().background(ImageProvider(R.drawable.widget_bg)).cornerRadius(28.dp)

/** The header shared by Agenda and Today: day name, date and progress, and the round + button. */
@Composable
private fun DayHeader(context: Context, snap: Snapshot, showAdd: Boolean = true) {
    Row(GlanceModifier.fillMaxWidth().padding(end = 4.dp), verticalAlignment = Alignment.Top) {
        Column(GlanceModifier.defaultWeight().clickable(W.openApp())) {
            Text(snap.dayName, style = W.serif(28.sp), maxLines = 1)
            val meta = when {
                snap.empty || snap.stale -> "Open Hours to refresh"
                else -> listOf(snap.dateLabel, if (snap.total > 0) "${snap.done} of ${snap.total} done" else "")
                    .filter { it.isNotEmpty() }.joinToString("  ·  ")
            }
            if (meta.isNotEmpty()) Text(meta, style = W.sans(12.sp), maxLines = 1)
        }
        if (showAdd) RoundButton(W.openAdd(context), R.drawable.widget_ic_plus, "Add a task")
    }
}

// Agenda with + ----------------------------------------------------------------------------

class AgendaWidget : HoursWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(NARROW, WIDE))

    @Composable
    override fun Content(context: Context, snap: Snapshot) {
        val wide = LocalSize.current.width >= WIDE.width
        Row(frame.padding(start = 22.dp, top = 18.dp, end = 14.dp, bottom = 14.dp)) {
            Column(GlanceModifier.defaultWeight()) {
                DayHeader(context, snap)
                Spacer(GlanceModifier.height(6.dp))
                AgendaList(context, snap)
            }
            if (wide) {
                Spacer(GlanceModifier.width(20.dp))
                Column(GlanceModifier.defaultWeight().padding(top = 6.dp, end = 8.dp)) {
                    NextPanel(context, snap, titleSize = 30.sp)
                    Spacer(GlanceModifier.height(14.dp))
                    DayLineImage(context, snap.dayLine)
                    if (snap.habits.isNotEmpty()) {
                        Spacer(GlanceModifier.height(14.dp))
                        Label("Habits")
                        snap.habits.take(3).forEachIndexed { i, h -> HabitRow(h, i == 0) }
                    }
                }
            }
        }
    }

    companion object {
        val NARROW = DpSize(250.dp, 180.dp)
        val WIDE = DpSize(460.dp, 200.dp)
    }
}

@Composable
private fun AgendaList(context: Context, snap: Snapshot) {
    if (snap.agenda.isEmpty()) {
        Rule()
        Spacer(GlanceModifier.height(10.dp))
        Placeholder(context, if (snap.empty) "Open Hours to fill this widget." else "Nothing planned. A quiet day.")
        return
    }
    LazyColumn(GlanceModifier.fillMaxWidth()) {
        items(snap.agenda, itemId = { it.id.hashCode().toLong() }) { item ->
            AgendaRow(context, item, first = item === snap.agenda.first())
        }
        if (snap.agendaMore.isNotEmpty()) {
            item {
                Column(GlanceModifier.fillMaxWidth().clickable(W.openApp())) {
                    Rule()
                    Text(snap.agendaMore, style = W.sans(12.sp), modifier = GlanceModifier.padding(vertical = 10.dp))
                }
            }
        }
    }
}

// Next up -------------------------------------------------------------------------------------

class NextUpWidget : HoursWidget() {
    @Composable
    override fun Content(context: Context, snap: Snapshot) {
        Column(frame.padding(start = 20.dp, top = 20.dp, end = 20.dp, bottom = 18.dp).clickable(W.openApp())) {
            NextPanel(context, snap)
            Spacer(GlanceModifier.defaultWeight())
            DayLineImage(context, snap.dayLine)
        }
    }
}

// Habits --------------------------------------------------------------------------------------

class HabitsWidget : HoursWidget() {
    @Composable
    override fun Content(context: Context, snap: Snapshot) {
        Column(frame.padding(start = 20.dp, top = 20.dp, end = 12.dp, bottom = 12.dp)) {
            Label("Habits")
            Spacer(GlanceModifier.defaultWeight())
            if (snap.habits.isEmpty()) {
                Placeholder(context, if (snap.empty) "Open Hours to fill this widget." else "No habits yet.")
            } else {
                val rows = maxOf(1, ((LocalSize.current.height.value - 50f) / 45f).toInt())
                snap.habits.take(rows).forEachIndexed { i, h -> HabitRow(h, i == 0) }
            }
        }
    }
}

// Add bar -------------------------------------------------------------------------------------

class AddBarWidget : HoursWidget() {
    @Composable
    override fun Content(context: Context, snap: Snapshot) {
        Row(
            GlanceModifier.fillMaxSize().background(ImageProvider(R.drawable.widget_pill_bg)).padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RoundButton(W.openAdd(context), R.drawable.widget_ic_plus, "Add a task")
            Spacer(GlanceModifier.width(12.dp))
            Text(
                "Add a task, or ask…",
                style = W.serif(18.sp, W.quiet, italic = true),
                maxLines = 1,
                modifier = GlanceModifier.defaultWeight().clickable(W.openAdd(context)),
            )
            Spacer(GlanceModifier.width(12.dp))
            RoundButton(W.openAdd(context, voice = true), R.drawable.widget_ic_mic, "Speak", filled = false)
        }
    }
}

// Today (tablet) ------------------------------------------------------------------------------

/** A larger widget for tablets: the day sentence, what is next, the day line and habits. */
class TodayWidget : HoursWidget() {
    override val sizeMode = SizeMode.Responsive(setOf(SMALL, MEDIUM, LARGE))

    @Composable
    override fun Content(context: Context, snap: Snapshot) {
        val size = LocalSize.current
        val medium = size.height >= MEDIUM.height && size.width >= MEDIUM.width
        val large = size.height >= LARGE.height && size.width >= LARGE.width
        Column(frame.padding(start = 24.dp, top = 20.dp, end = 16.dp, bottom = 18.dp)) {
            DayHeader(context, snap, showAdd = medium)
            Spacer(GlanceModifier.height(10.dp))
            if (snap.sentence.isNotEmpty() && !snap.stale) {
                Text(
                    snap.sentence,
                    style = W.serif(if (large) 24.sp else 19.sp),
                    maxLines = if (large) 4 else 3,
                    modifier = GlanceModifier.clickable(W.openApp()),
                )
            }
            if (medium) {
                Spacer(GlanceModifier.height(14.dp))
                Rule()
                Spacer(GlanceModifier.height(12.dp))
                NextPanel(context, snap, titleSize = if (large) 34.sp else 26.sp)
                Spacer(GlanceModifier.height(12.dp))
                DayLineImage(context, snap.dayLine)
            }
            if (large && snap.habits.isNotEmpty()) {
                Spacer(GlanceModifier.height(16.dp))
                Label("Habits")
                snap.habits.take(4).forEachIndexed { i, h -> HabitRow(h, i == 0) }
            }
        }
    }

    companion object {
        val SMALL = DpSize(180.dp, 110.dp)
        val MEDIUM = DpSize(300.dp, 220.dp)
        val LARGE = DpSize(420.dp, 340.dp)
    }
}

// Receivers -----------------------------------------------------------------------------------

class AgendaWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = AgendaWidget() }
class NextUpWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = NextUpWidget() }
class HabitsWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = HabitsWidget() }
class AddBarWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = AddBarWidget() }
class TodayWidgetReceiver : GlanceAppWidgetReceiver() { override val glanceAppWidget: GlanceAppWidget = TodayWidget() }

// Widget taps ---------------------------------------------------------------------------------

/** Tapping a task's circle: queue "done" for the web layer and show it done right away. */
class CompleteTaskAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[TASK_ID] ?: return
        ActionQueue.add(context, JSONObject().put("type", "done").put("source", "widget").put("taskId", id))
        WidgetStore.markTaskDone(context, id)
        WidgetStore.refreshAll(context)
    }

    companion object {
        val TASK_ID = ActionParameters.Key<String>("taskId")
    }
}

/** Tapping a habit row: queue "plus_one" for the web layer and fill the next dot. */
class LogHabitAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[HABIT_ID] ?: return
        ActionQueue.add(context, JSONObject().put("type", "plus_one").put("source", "widget").put("habitId", id))
        WidgetStore.logHabit(context, id)
        WidgetStore.refreshAll(context)
    }

    companion object {
        val HABIT_ID = ActionParameters.Key<String>("habitId")
    }
}
