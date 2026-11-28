import { DEFAULT_AI_MODEL } from "@hours/shared";
// Settings › Assistant: on/off, provider and key, a model for each job, privacy level and usage.
// The key field is write-only: the server never sends a stored key back, only whether one exists.
// With the assistant off, only the switch and its one-line explanation render.

import { useEffect, useState } from "react";
import { useIsPhone } from "../../app/ui.tsx";
import {
  OPENROUTER_BASE, deleteKey, getKey, getUsage, saveKey, testConnection,
  type KeyInfo, type Provider, type Usage,
} from "../../data/assistant.ts";
import { Group, Notice, RadioPills, Row, SectionHead, Toggle, saveSettings, useSettings } from "./parts.tsx";

/** Suggestions only: model names change, so any name the provider accepts can be typed. */
const MODEL_HINTS = [
  "meta-llama/llama-3.3-70b-instruct:free",
  "google/gemma-3-27b-it:free",
  "mistralai/mistral-small-3.2-24b-instruct:free",
  "qwen/qwen3-235b-a22b:free",
];

export function AssistantSettings() {
  const s = useSettings();
  const phone = useIsPhone();
  const on = s.ai_enabled;
  return (
    <>
      <SectionHead
        title="Assistant"
        intro="Optional. Turned off, Hours keeps working with its plain rules and hides every AI control."
        aside={
          <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 15, minHeight: 44 }}>
            <span>{on ? "On" : "Off"}</span>
            <Toggle checked={on} onChange={(v) => saveSettings({ ai_enabled: v })} label="Assistant on" />
          </label>
        }
      />
      {on && <AssistantDetails phone={phone} />}
    </>
  );
}

function AssistantDetails({ phone }: { phone: boolean }) {
  const s = useSettings();
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [provider, setProvider] = useState<Provider>("openrouter");
  const [baseUrl, setBaseUrl] = useState(OPENROUTER_BASE);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [testing, setTesting] = useState(false);
  const [fallbacks, setFallbacks] = useState(s.ai_models.fallbacks.join("\n"));

  useEffect(() => {
    getKey()
      .then((k) => {
        setInfo(k);
        setProvider(k.provider);
        setBaseUrl(k.base_url || OPENROUTER_BASE);
      })
      .catch((e: Error) => setNote(e.message));
    getUsage().then(setUsage).catch(() => {});
  }, []);

  const dirty = !!info && (provider !== info.provider || baseUrl.trim().replace(/\/+$/, "") !== info.base_url || !!key.trim());

  const save = async () => {
    setSaving(true);
    setNote(null);
    try {
      const k = await saveKey({ provider, base_url: baseUrl.trim(), ...(key.trim() ? { key: key.trim() } : {}) });
      setInfo(k);
      setBaseUrl(k.base_url);
      setKey("");
      setNote("Saved.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn’t save.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setNote(null);
    try {
      setInfo(await deleteKey());
      setNote("Key removed from the server.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn’t remove the key.");
    }
  };

  const test = async () => {
    setTesting(true);
    setNote(null);
    try {
      // A key typed but not saved yet: save it first so the test uses it.
      if (key.trim()) {
        const k = await saveKey({ provider, base_url: baseUrl.trim(), key: key.trim() });
        setInfo(k);
        setKey("");
      }
      const r = await testConnection();
      setUsage(r.usage);
      setNote(`Connected. ${r.model} answered.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Couldn’t reach the provider.");
    } finally {
      setTesting(false);
    }
  };

  const setModels = (fields: Partial<typeof s.ai_models>) => saveSettings({ ai_models: { ...s.ai_models, ...fields } });
  const pickProvider = (p: Provider) => {
    setProvider(p);
    if (p === "openrouter" && !baseUrl.trim()) setBaseUrl(OPENROUTER_BASE);
    if (p === "openai_compatible" && baseUrl === OPENROUTER_BASE) setBaseUrl("");
  };

  const pct = usage?.limit ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0;

  return (
    <>
      <Group label="Provider" gap={14}>
        <RadioPills<Provider>
          label="Provider"
          value={provider}
          onChange={pickProvider}
          options={[
            { value: "openrouter", label: "OpenRouter" },
            { value: "openai_compatible", label: "Other OpenAI-compatible endpoint" },
          ]}
        />
        <div style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap: 16 }}>
          <label className="field">
            <span>Base URL</span>
            <input className="input" type="url" value={baseUrl} placeholder="https://…/v1" onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
          <label className="field">
            <span>API key</span>
            {/* A text box drawn as dots: browsers don't autofill account passwords into it. */}
            <input
              className="input"
              type="text"
              name="hours-ai-provider-key"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-lpignore="true"
              data-1p-ignore="true"
              style={{ WebkitTextSecurity: key ? "disc" : "none" } as React.CSSProperties}
              value={key}
              placeholder={info?.has_key ? "Saved. Type a new key to replace it" : "Paste your key"}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
        </div>
        <span className="quiet" style={{ fontSize: 13 }}>Your key is stored encrypted on your Hours server and never included in exports.</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn primary" disabled={!dirty || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
          {info?.has_key && (
            <button type="button" className="btn" onClick={() => void remove()}>Remove key</button>
          )}
        </div>
        {!dirty && !info?.has_key && (
          <span className="quiet" style={{ fontSize: 13 }}>Paste your OpenRouter key to enable Save. Get one at openrouter.ai/keys.</span>
        )}
      </Group>

      <Group label="Model for each job">
        <datalist id="ai-model-hints">
          {MODEL_HINTS.map((m) => <option key={m} value={m} />)}
        </datalist>
        <Row title="Understanding quick add" hint="Only when the plain parser can’t">
          <ModelInput label="Model for quick add" value={s.ai_models.quick} placeholder={`Same as planning (${DEFAULT_AI_MODEL})`} onSave={(v) => setModels({ quick: v })} />
        </Row>
        <Row title="Planning and chat" hint="Needs reliable tool calling">
          <ModelInput label="Model for planning and chat" value={s.ai_models.planning} placeholder={DEFAULT_AI_MODEL} onSave={(v) => setModels({ planning: v })} />
        </Row>
        <Row title="Reviews and summaries" hint="Runs on a schedule from the server">
          <span className="quiet" style={{ fontSize: 14 }}>Same as planning</span>
        </Row>
        <Row
          title="Fallbacks"
          hint="Tried in order if a model is busy. One per line"
          last
        >
          <textarea
            className="input"
            aria-label="Fallback models, one per line"
            value={fallbacks}
            rows={3}
            style={{ minHeight: 88, width: "100%" }}
            onChange={(e) => setFallbacks(e.target.value)}
            onBlur={() => setModels({ fallbacks: fallbacks.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 5) })}
          />
        </Row>
      </Group>

      <Group label="What the assistant may see" gap={4}>
        <div role="radiogroup" aria-label="What the assistant may see" style={{ display: "flex", flexDirection: "column" }}>
          {([
            ["totals", "Totals only, like hours per project and habit counts"],
            ["titles", "Task titles too"],
            ["titles_notes", "Titles and notes"],
          ] as const).map(([v, label]) => (
            <label key={v} style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 44, fontSize: 16, cursor: "pointer" }}>
              <input
                type="radio"
                name="ai-privacy"
                checked={s.ai_privacy === v}
                onChange={() => saveSettings({ ai_privacy: v })}
                style={{ width: 18, height: 18, accentColor: "var(--text)" }}
              />
              {label}
            </label>
          ))}
        </div>
        <span className="quiet" style={{ fontSize: 13, lineHeight: 1.45 }}>
          Some providers behind free models may keep prompts. Planning with totals only gives vaguer suggestions.
        </span>
      </Group>

      <Group>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "1rem" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: phone ? 0 : 280 }}>
            <span style={{ fontSize: 15 }}>
              {usage
                ? usage.limit != null
                  ? `${usage.used} of ${usage.limit} free requests used today`
                  : `${usage.used} ${usage.used === 1 ? "request" : "requests"} today`
                : "Usage today"}
            </span>
            {usage?.limit != null && (
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={usage.limit}
                aria-valuenow={usage.used}
                aria-label="Free requests used today"
                style={{ height: 4, width: phone ? "100%" : 280, borderRadius: 2, background: "var(--rule)", overflow: "hidden" }}
              >
                <div style={{ width: `${pct}%`, height: "100%", background: "var(--text)" }} />
              </div>
            )}
          </div>
          <button type="button" className="btn" disabled={testing || (!info?.has_key && !key.trim())} onClick={() => void test()}>
            {testing ? "Testing…" : key.trim() ? "Save and test" : "Test connection"}
          </button>
        </div>
      </Group>

      {note && <Notice>{note}</Notice>}
    </>
  );
}

/** A free-text model name with suggestions, saved when the field loses focus. */
function ModelInput({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className="input"
      aria-label={label}
      list="ai-model-hints"
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onSave(v.trim())}
      style={{ height: 44 }}
    />
  );
}
