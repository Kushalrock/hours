// Placeholder command bar (Ctrl/Cmd K). Built from design/designs/CommandBar.html.
import { useUI } from "../app/ui.tsx";

export function CommandBar() {
  const { commandOpen, setCommandOpen } = useUI();
  if (!commandOpen) return null;
  return (
    <>
      <div className="scrim" onClick={() => setCommandOpen(false)} />
      <div className="dialog" role="dialog" aria-label="Command bar" />
    </>
  );
}
