// The assistant button: a round button at the bottom right of every screen that opens the chat.
// Shown only while the assistant is on and its setting (Settings › Assistant › Assistant button)
// is not switched off. Hidden on the chat itself, the ambient screen and onboarding.

import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAll } from "../data/store.ts";
import { settings } from "../data/actions.ts";
import { IconChat } from "./icons.tsx";

const HIDDEN = ["/chat", "/ambient", "/onboarding"];

export function AssistantBubble() {
  const [loc, navigate] = useLocation();
  useAll("settings");
  const s = settings();
  const shown = s.ai_enabled && s.ai_bubble !== false && !HIDDEN.some((p) => loc.startsWith(p));
  useEffect(() => {
    document.body.classList.toggle("has-bubble", shown);
    return () => document.body.classList.remove("has-bubble");
  }, [shown]);
  if (!shown) return null;
  return (
    <button type="button" className="assistant-bubble" aria-label="Talk to the assistant" title="Talk to the assistant" onClick={() => navigate("/chat")}>
      <IconChat size={22} />
    </button>
  );
}
