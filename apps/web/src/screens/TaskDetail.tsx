// Placeholder task panel. Built from design/designs/TaskDetail.html and PhoneTaskSheet.html.
import { useUI } from "../app/ui.tsx";
import { useRecord } from "../data/store.ts";

export function TaskPanel() {
  const { taskId, openTask } = useUI();
  const task = useRecord("task", taskId);
  if (!taskId || !task) return null;
  return (
    <>
      <div className="scrim" onClick={() => openTask(null)} />
      <aside className="panel" aria-label="Task">
        <h2 className="serif">{task.title}</h2>
      </aside>
    </>
  );
}
