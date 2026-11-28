// Routing one typed line: is it a new task, or a command for the assistant?
//
// Only used when the assistant is on. With it off every line is a quick add.
// - "command": the line asks Hours to do something to what is already there (delete the 1 pm meeting,
//   move standup to 4, mark the slides done, I spent an hour on email), asks a question, or the rule
//   parser could not read it.
// - "add": an ordinary new task ("call the bank tomorrow at 4").
// - "ambiguous": it could be either ("move couch", "finish slides"); the add bar offers both choices
//   and Enter still adds a task, so nothing surprising happens.

export type LineIntent = "command" | "add" | "ambiguous";

export interface IntentContext {
  /** The rule parser found nothing structured and the line reads like a request (ParsedQuickAdd.looksUnparsed). */
  unparsed?: boolean;
}

/** Verbs that almost never start a task title. */
const STRONG_START = /^(delete|remove|reschedule|postpone|rename|unlink|undo|clear)\b/;

/** Verbs that start commands and tasks alike ("move the 1 pm meeting" vs "move couch"). */
const WEAK_START = /^(cancel|skip|move|push|shift|link|drop|bump)\b/;

/** "Finish" and "complete" start many task titles ("finish the report"), so they need a clearer pointer. */
const DONE_START = /^(finish|complete|close)\b/;
const DONE_REFERENT = /^(it|that|this|these|those|all|both)\b/;

/** Questions that come without a question mark. */
const QUESTION_START = /^(when|what|how|which|why|where|can i|could i|should i|do i|am i|is there|are there|have i|did i)\b/;

/** Words after a weak verb that point at something already in Hours. */
const REFERENT = /^(the|my|this|that|it|its|these|those|all|every|today'?s|tomorrow'?s|tonight'?s|yesterday'?s|next|last|both)\b/;
const TIME_REF = /\b(\d{1,2}(:\d{2})?\s*(am|pm)|\d{1,2}:\d{2}|noon|midday)\b/;
const THING_REF = /\b(meeting|meetings|call|standup|stand-up|sync|event|invite|task|tasks|appointment|1:1|one on one)\b/;

/** Phrases that mean a command wherever they appear in the line. */
const STRONG_ANYWHERE: RegExp[] = [
  /\b(didn'?t|did not|couldn'?t|could not|won'?t|will not|can'?t|cannot) (attend|go|make it|join|happen|do)\b/,
  /\b(i|we) (missed|skipped)\b/,
  /\b(i|we)('ve| have)? (spent|did|worked|attended|finished|completed|logged)\b/,
  /\bmark\b.*\b(done|complete|completed|finished|as done)\b/,
  /\b(delete|remove|cancel|reschedule|postpone|unlink) (it|that|this|them)\b/,
  /\b(move|push|shift) (it|that|this|them) (to|by|back|forward|out)\b/,
  /\bhide\b.*\b(meeting|meetings|series|event)\b/,
  /\blog \d+\s*(m|min|mins|minutes|h|hr|hrs|hour|hours)\b/,
  /^(add|create|make|put) (a |an )?(task|meeting|block|reminder|event)\b.*\b(called|named|titled)\b/,
  /^(please|can you|could you|would you|will you|help me|i need you to)\b/,
];

/** Weak verbs in the middle of the line make it ambiguous ("sort boxes for the move"). */
const WEAK_ANYWHERE = /\b(delete|remove|cancel|skip|move|reschedule|postpone|push|rename|link|unlink)\b/;

/** Tidy the line for matching: lower case, curly quotes straightened, spaces collapsed. */
function norm(line: string): string {
  return line.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

/** Decide where a typed line goes when the assistant is on. See the file comment for the three answers. */
export function commandIntent(line: string, ctx: IntentContext = {}): LineIntent {
  const t = norm(line);
  if (!t) return "add";
  if (t.endsWith("?") || QUESTION_START.test(t)) return "command";
  if (STRONG_START.test(t)) return "command";
  if (STRONG_ANYWHERE.some((re) => re.test(t))) return "command";
  const weak = WEAK_START.exec(t);
  if (weak) {
    const rest = t.slice(weak[0].length).trim();
    if (REFERENT.test(rest) || TIME_REF.test(rest) || THING_REF.test(rest)) return "command";
    return "ambiguous";
  }
  const done = DONE_START.exec(t);
  if (done) {
    const rest = t.slice(done[0].length).trim();
    if (DONE_REFERENT.test(rest) || TIME_REF.test(rest) || THING_REF.test(rest)) return "command";
    return "ambiguous";
  }
  if (ctx.unparsed) return "command";
  if (WEAK_ANYWHERE.test(t)) return "ambiguous";
  return "add";
}
