// Finishing a project: asks only what matters. Open tasks can be marked done, moved to the Inbox,
// deleted or left (hidden with the project). Each repeating meeting with meetings still to come can be
// moved to another project, unlinked, or hidden from Hours. Google is never changed.

import { useEffect, useState } from "react";
import { toDateStr, type Project } from "@hours/shared";
import { useIsPhone, useUI } from "../app/ui.tsx";
import {
  cadenceLabel, finishProject, finishingLinks, plural, projectsIn, sortedCategories, spell,
  type FinishPlan, type LinkDecision,
} from "../data/projects.ts";
import { store } from "../data/store.ts";
import { Segmented } from "../screens/settings/parts.tsx";
import { IconClose } from "./icons.tsx";

type TaskChoice = FinishPlan["tasks"];
type LinkAction = LinkDecision["action"];

const TASK_OPTIONS: { value: TaskChoice; label: string }[] = [
  { value: "done", label: "Mark done" },
  { value: "inbox", label: "Move to Inbox" },
  { value: "delete", label: "Delete" },
  { value: "leave", label: "Leave them" },
];

const TASK_NOTE: Record<TaskChoice, string> = {
  done: "They are marked done today and stay in the project’s history.",
  inbox: "They leave the project and wait in the Inbox for a new home.",
  delete: "They are deleted.",
  leave: "They stay in the project, hidden with it, and come back if you reopen it.",
};

const LINK_OPTIONS: { value: LinkAction; label: string }[] = [
  { value: "move", label: "Move" },
  { value: "unlink", label: "Unlink" },
  { value: "hide", label: "Hide from Hours" },
];

const LINK_NOTE: Record<LinkAction, string> = {
  move: "Meetings from today on count to the project you pick. Earlier ones stay here.",
  unlink: "They stay on your calendar and on Today, and count to no project.",
  hide: "They stop showing anywhere in Hours. The meetings still exist in Google.",
};

/** Live projects other than this one, grouped by category order, for the Move picker. */
function otherProjects(except: string): Project[] {
  return [...sortedCategories().map((c) => c.id), null].flatMap((c) => projectsIn(c)).filter((p) => p.id !== except);
}

export function FinishProjectDialog({ project, onClose, onFinished }: { project: Project; onClose: () => void; onFinished?: () => void }) {
  const { now } = useUI();
  const phone = useIsPhone();
  const day = toDateStr(now);
  const open = store.all("task").filter((t) => t.project === project.id && !t.completed_at);
  const links = finishingLinks(project.id, day);
  const others = otherProjects(project.id);
  const [tasks, setTasks] = useState<TaskChoice>("leave");
  const [choices, setChoices] = useState<Record<string, { action: LinkAction; project: string }>>({});

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [onClose]);

  const choiceFor = (id: string) => choices[id] ?? { action: "unlink" as LinkAction, project: others[0]?.id ?? "" };
  const setChoice = (id: string, c: Partial<{ action: LinkAction; project: string }>) => setChoices((m) => ({ ...m, [id]: { ...choiceFor(id), ...c } }));

  const finish = () => {
    const plan: FinishPlan = { tasks, links: {} };
    for (const l of links) {
      const c = choiceFor(l.linkId);
      // A move with nowhere to go falls back to unlinking.
      plan.links[l.linkId] = c.action === "move" ? (c.project ? { action: "move", project: c.project } : { action: "unlink" }) : { action: c.action } as LinkDecision;
    }
    finishProject(project.id, plan);
    onClose();
    onFinished?.();
  };

  const quiet = !open.length && !links.length;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <section
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Finish ${project.name}`}
        style={{ padding: phone ? "20px 20px 24px" : "28px 32px", display: "flex", flexDirection: "column", gap: 20 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
            <h2 className="serif" style={{ margin: 0, fontSize: phone ? 26 : 30, fontWeight: 300, letterSpacing: "-0.02em", overflowWrap: "anywhere" }}>
              Finish {project.name}?
            </h2>
            <span className="quiet" style={{ fontSize: 14, lineHeight: 1.45 }}>
              It moves to Finished, with its hours kept in Review. You can reopen it any time.
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <IconClose size={18} />
          </button>
        </div>

        {open.length > 0 && (
          <div role="group" aria-label="Open tasks" style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 16, borderTop: "1px solid var(--rule)" }}>
            <span style={{ fontSize: 16 }}>
              {open.length === 1 ? "One task is still open." : `${spell(open.length).replace(/^./, (c) => c.toUpperCase())} tasks are still open.`}
            </span>
            <Segmented<TaskChoice> label="What happens to the open tasks" value={tasks} options={TASK_OPTIONS} onChange={setTasks} />
            <span className="quiet" style={{ fontSize: 13 }}>{TASK_NOTE[tasks]}</span>
          </div>
        )}

        {links.map((l) => {
          const c = choiceFor(l.linkId);
          const title = l.title || "A repeating meeting";
          const reach = l.kind === "series" ? cadenceLabel(l.events) : "every meeting with this name";
          const coming = l.events.filter((e) => e.date >= day).length;
          return (
            <div key={l.linkId} role="group" aria-label={title} style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 16, borderTop: "1px solid var(--rule)" }}>
              <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className="serif" style={{ fontSize: 18, overflowWrap: "anywhere" }}>{title}</span>
                <span className="quiet" style={{ fontSize: 13 }}>
                  {reach}  ·  {coming} {plural(coming, "meeting")} still to come
                </span>
              </span>
              <Segmented<LinkAction>
                label={`What happens to ${title}`}
                value={c.action}
                options={others.length ? LINK_OPTIONS : LINK_OPTIONS.filter((o) => o.value !== "move")}
                onChange={(action) => setChoice(l.linkId, { action })}
              />
              {c.action === "move" && (
                <select className="input" aria-label={`Move ${title} to`} value={c.project} onChange={(e) => setChoice(l.linkId, { project: e.target.value })} style={{ maxWidth: 320 }}>
                  {others.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              )}
              <span className="quiet" style={{ fontSize: 13 }}>{LINK_NOTE[c.action]}</span>
            </div>
          );
        })}

        {links.length > 0 && (
          <span className="quiet" style={{ fontSize: 13 }}>Hours never changes or declines meetings in Google. These choices only change Hours.</span>
        )}

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: quiet ? 0 : 4 }}>
          <button type="button" className="btn primary" onClick={finish}>Finish project</button>
          <button type="button" className="btn" onClick={onClose}>Not yet</button>
        </div>
      </section>
    </>
  );
}
