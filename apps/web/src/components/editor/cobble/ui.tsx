import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ChevronDown, Loader2, type LucideIcon } from "lucide-react";

/**
 * Small pieces shared by the Cobble panels. They use the tokens in src/cobble-ui.css:
 * 4/8 px spacing, 12/13/15/20 px type, 6 px controls, 10 px panels, Lucide icons only.
 */

/** A panel header: a title and at most two actions. */
export function PanelHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: readonly [ReactNode?, ReactNode?] }) {
  return (
    <header className="cb-panel-header">
      <div className="min-w-0 flex-1">
        <h2 className="cb-panel-title">{title}</h2>
        {subtitle ? <p className="cb-panel-subtitle truncate">{subtitle}</p> : null}
      </div>
      {actions}
    </header>
  );
}

/** What to show in place of content that is missing, still loading, or broken. Always says what to do. */
export function PanelState({ kind, icon: Icon, title, text, action }: { kind: "empty" | "loading" | "error"; icon?: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  const Glyph = kind === "loading" ? Loader2 : kind === "error" ? AlertCircle : Icon;
  return (
    <div className="cb-state" data-tone={kind} data-testid={`panel-${kind}`} role={kind === "error" ? "alert" : "status"}>
      {Glyph ? <Glyph aria-hidden className={kind === "loading" ? "cb-spin" : undefined} /> : null}
      <p className="cb-state-title">{title}</p>
      {text ? <p className="cb-state-text">{text}</p> : null}
      {action}
    </div>
  );
}

/** Folds the person opened or closed: they stay that way until the page is closed. */
const folds = new Map<string, boolean>();
/** A section of an inspector. Its heading folds it away and opens it again; `folded` ones start as only their heading. */
export function Group({ title, icon: Icon, children, testId, hint, folded = false }: { title: string; icon?: LucideIcon; children: ReactNode; testId?: string; hint?: string; folded?: boolean }) {
  const [open, setOpen] = useState(() => folds.get(testId ?? title) ?? !folded);
  return (
    <section className="cb-group" data-testid={testId} aria-label={title} data-open={open}>
      <h3 className="cb-group-title">
        <button type="button" className="cb-group-toggle" aria-expanded={open} onClick={() => { folds.set(testId ?? title, !open); setOpen(!open); }}>
          <ChevronDown aria-hidden className="cb-group-chev" />{Icon ? <Icon aria-hidden /> : null}<span className="flex-1">{title}</span>
        </button>
        {hint ? <span className="cb-num font-normal normal-case tracking-normal">{hint}</span> : null}
      </h3>
      {open ? children : null}
    </section>
  );
}

export function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="cb-row">
      <label className="cb-label" htmlFor={htmlFor}>{label}</label>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** One number, committed when the person leaves the box or presses Enter, so typing half a value never reaches the project. */
export function NumberField({ label, value, onCommit, min, max, step = 1, suffix, decimals = 2, disabled }: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  decimals?: number;
  disabled?: boolean;
}) {
  const show = (n: number) => String(Math.round(n * 10 ** decimals) / 10 ** decimals);
  const [draft, setDraft] = useState(show(value));
  const edited = useRef(false);
  useEffect(() => { setDraft(show(value)); edited.current = false; }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    if (!edited.current) return;
    edited.current = false;
    const parsed = Number(draft);
    const valid = draft.trim() !== "" && Number.isFinite(parsed) && (min === undefined || parsed >= min) && (max === undefined || parsed <= max);
    if (valid && parsed !== value) onCommit(parsed);
    else setDraft(show(value));
  };
  return (
    <div className="flex min-w-0 items-center gap-1">
      <input
        className="cb-input w-[72px] text-right"
        type="number"
        inputMode="decimal"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={draft}
        disabled={disabled}
        onChange={(event) => { edited.current = true; setDraft(event.target.value); }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === "Escape") { edited.current = false; setDraft(show(value)); event.currentTarget.blur(); }
        }}
      />
      {suffix ? <span className="cb-hint w-4">{suffix}</span> : null}
    </div>
  );
}

/** A slider and its number. The project changes when the slider is let go, not on every pixel of the drag. */
export function SliderField({ label, value, min, max, step, onCommit, format, disabled }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
  format: (value: number) => string;
  disabled?: boolean;
}) {
  const [live, setLive] = useState(value);
  useEffect(() => setLive(value), [value]);
  const release = () => { if (live !== value) onCommit(live); };
  return (
    <>
      <input
        className="cb-range"
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={live}
        disabled={disabled}
        onChange={(event) => setLive(Number(event.target.value))}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
      <span className="cb-hint cb-num w-12 shrink-0 text-right">{format(live)}</span>
    </>
  );
}

/** A choice of one among a few, as buttons. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T | undefined; options: ReadonlyArray<{ value: T; label: string; icon?: LucideIcon }>; onChange: (value: T) => void }) {
  return (
    <div className="cb-seg w-full" role="radiogroup" aria-label={label}>
      {options.map(({ value: option, label: text, icon: Icon }) => (
        <button key={option} type="button" role="radio" aria-checked={value === option} onClick={() => onChange(option)}>
          {Icon ? <Icon aria-hidden /> : null}{text}
        </button>
      ))}
    </div>
  );
}

/** "1 clip", "2 clips". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** m:ss.s for a time in seconds. The UI font, with tabular figures. */
export function clock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, "0")}`;
}
