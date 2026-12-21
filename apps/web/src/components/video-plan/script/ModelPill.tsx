/**
 * The model, in the Plan box's toolbar next to the style pill: the same choice as the editor chat's Model menu
 * (usePanel's model, kept on this device), so a pick here holds there too. Codex picks its own model.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { AGENT_MODELS } from "@openreel/agent-bridge";
import type { AgentModelId } from "@openreel/agent-bridge/protocol";
import { useT } from "@openreel/i18n/react";
import { usePanel } from "../../../agent-bridge/agent-panel";
import { MODEL_NOTES } from "../../editor/AgentPanel";

export function ModelPill() {
  const t = useT();
  const model = usePanel((s) => s.model);
  const codex = usePanel((s) => s.cli?.kind === "codex");
  const running = usePanel((s) => Boolean(s.running()));
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) (menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector<HTMLButtonElement>("button"))?.focus();
  }, [open]);

  const label = codex ? "Codex" : AGENT_MODELS.find((m) => m.id === model)?.label ?? model;
  const close = () => { setOpen(false); button.current?.focus(); };
  const pick = (id: AgentModelId) => { usePanel.getState().setModel(id); close(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <span className="cb-pb-plus">
      <button ref={button} type="button" className="cb-pb-pill" data-testid="model-pill" aria-haspopup="menu" aria-expanded={open}
        aria-label={t("Model: {name}", { name: label })} disabled={codex || running} title={codex ? t("Codex picks its own model") : t("Model")}
        onClick={() => setOpen((on) => !on)}>
        {label}{!codex && <ChevronDown aria-hidden />}
      </button>
      {open && (
        <>
          <span className="cb-pb-scrim" onMouseDown={() => setOpen(false)} />
          <div ref={menu} className="cb-pb-menu cb-pb-stylemenu" role="menu" aria-label={t("Model")} data-testid="model-pill-menu" onKeyDown={keys}>
            {AGENT_MODELS.map((item) => (
              <button key={item.id} type="button" role="menuitemradio" aria-checked={model === item.id} data-testid={`model-pill-${item.id}`} onClick={() => pick(item.id)}>
                <span><b>{item.label}</b>{MODEL_NOTES[item.id] && <small>{t(MODEL_NOTES[item.id]!)}</small>}</span>
                {model === item.id && <Check aria-hidden className="cb-pb-tick" />}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}
