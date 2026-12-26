import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Download, FlaskConical, Loader2, Plus } from "lucide-react";
import { useT } from "@openreel/i18n/react";
import { useProjectStore } from "../../stores/project-store";
import { useTrialStore, verdictsOf, type TrialSet } from "../../stores/trial-store";
import { useVersions } from "../../stores/versions-store";
import { rememberVersion } from "../../agent-bridge/version-timeline";
import { createTrialSet, exportTrialSet, nextTestText, saveTrialWinners } from "../../agent-bridge/trial-tools";
import {
  buildMatrix,
  checkMatrix,
  describeMatrix,
  parseInsights,
  VARIABLE_LABEL,
  VARIABLES,
  type TrialFactor,
  type TrialResult,
  type TrialVariable,
} from "../../services/trial-reels/trial";
import { Opening } from "./VariationsView";
import { PanelState } from "./cobble/ui";

/**
 * Trial reels: a test set side by side, each card looping its first 3 seconds with what differs in one line, results
 * typed or pasted in after posting by hand, and what won.
 */
export function TrialReelsView({ onClose }: { onClose: () => void }) {
  const t = useT();
  const projectId = useProjectStore((state) => state.project.id);
  const sets = useTrialStore((state) => state.sets).filter((set) => set.projectId === projectId);
  const [selected, setSelected] = useState<string>(() => sets[sets.length - 1]?.id ?? "");
  const [making, setMaking] = useState(!sets.length);
  const trial = sets.find((set) => set.id === selected) ?? sets[sets.length - 1];

  useEffect(() => {
    rememberVersion();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  return createPortal(
    <div role="dialog" aria-label={t("Trial reels")} data-testid="trial-reels-view" className="fixed inset-0 z-[55] overflow-y-auto bg-background text-fg select-none">
      <div className="mx-auto w-full max-w-[1800px] px-6 py-6">
        <header className="mb-6 flex flex-wrap items-center gap-3 border-b border-border pb-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-ui-lg font-semibold leading-7">{t("Trial reels")}</h1>
            {trial && !making && <p className="text-ui-xs text-fg-2">{t("Post each one, then tell me how it did.")}</p>}
          </div>
          {sets.length > 0 && (
            <select aria-label={t("Trial set")} className="cb-input" style={{ width: "auto", maxWidth: 320 }} value={trial?.id ?? ""} onChange={(event) => { setSelected(event.target.value); setMaking(false); }}>
              {sets.map((set) => <option key={set.id} value={set.id}>{set.name}</option>)}
            </select>
          )}
          <button type="button" className="cb-btn" onClick={() => setMaking(true)}><Plus aria-hidden />{t("New test")}</button>
          <button type="button" className="cb-btn" onClick={onClose}><ArrowLeft aria-hidden />{t("Back to editor")}</button>
        </header>
        {making ? (
          <NewTest onMade={(set) => { setSelected(set.id); setMaking(false); }} onCancel={sets.length ? () => setMaking(false) : undefined} />
        ) : trial ? (
          <TrialSetView trial={trial} />
        ) : (
          <PanelState kind="empty" icon={FlaskConical} title={t("No trial set yet")} text={t("Make one here, or tell me: “Test 3 hooks × 2 lengths.”")} />
        )}
      </div>
    </div>,
    document.body,
  );
}

const PLACEHOLDER: Record<TrialVariable, string> = {
  hook: "Question, Bold claim, Story",
  opening: "Two or three opening lines",
  length: "20 s, 40 s",
  pace: "1.0×, 1.15×",
  captions: "Bottom, Middle",
  firstFrame: "Speaking, Picture first",
  overlay: "On, Off",
};

function NewTest({ onMade, onCancel }: { onMade: (set: TrialSet) => void; onCancel?: () => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [options, setOptions] = useState<Partial<Record<TrialVariable, string>>>({ hook: "" });
  const [problem, setProblem] = useState("");
  const factors: TrialFactor[] = useMemo(
    () =>
      VARIABLES.filter((variable) => options[variable] !== undefined).map((variable) => ({
        variable,
        levels: (options[variable] ?? "").split(",").map((label) => label.trim()).filter(Boolean).map((label) => ({ label: label.slice(0, 30) })),
      })),
    [options],
  );
  const check = checkMatrix(factors);
  const count = check ? 0 : buildMatrix(factors).length;
  const make = () => {
    try {
      onMade(createTrialSet(name, factors));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : t("That did not work."));
    }
  };
  return (
    <section data-testid="trial-new" className="max-w-[720px] space-y-4">
      <h2 className="text-ui-md font-semibold">{t("New test")}</h2>
      <p className="text-ui-xs text-fg-2">{t("What shall we compare? Put commas between the options.")}</p>
      <label className="block text-ui-xs text-fg-2">
        {t("Name")}
        <input className="cb-input mt-1 w-full" value={name} placeholder={factors.length ? describeMatrix(factors) : ""} onChange={(event) => setName(event.target.value)} />
      </label>
      <ul className="divide-y divide-border border-y border-border">
        {VARIABLES.map((variable) => {
          const on = options[variable] !== undefined;
          return (
            <li key={variable} className="flex items-center gap-3 py-2">
              <label className="flex w-40 shrink-0 items-center gap-2 text-ui-sm">
                <input type="checkbox" checked={on} onChange={(event) => setOptions((now) => { const next = { ...now }; if (event.target.checked) next[variable] = ""; else delete next[variable]; return next; })} />
                {t(VARIABLE_LABEL[variable])}
              </label>
              {on && (
                <input
                  aria-label={t("{variable} options", { variable: t(VARIABLE_LABEL[variable]) })}
                  className="cb-input min-w-0 flex-1"
                  placeholder={PLACEHOLDER[variable]}
                  value={options[variable]}
                  onChange={(event) => setOptions((now) => ({ ...now, [variable]: event.target.value }))}
                />
              )}
            </li>
          );
        })}
      </ul>
      <p role="status" className="text-ui-xs text-fg-2" data-testid="trial-new-count">
        {check ? t(check) : t("{matrix}: {count} versions.", { matrix: describeMatrix(factors), count })}
      </p>
      {problem && <p role="alert" className="text-ui-xs text-fg">{problem}</p>}
      <div className="flex gap-2">
        <button type="button" className="cb-btn" data-primary disabled={!!check} onClick={make}>{t("Make the versions")}</button>
        {onCancel && <button type="button" className="cb-btn" data-quiet onClick={onCancel}>{t("Cancel")}</button>}
      </div>
    </section>
  );
}

function TrialSetView({ trial }: { trial: TrialSet }) {
  const t = useT();
  const versions = useVersions((state) => state.set.versions);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const verdicts = verdictsOf(trial);
  const save = async () => {
    setBusy(true);
    setMessage(t("Exporting {count}…", { count: trial.cells.length }));
    try {
      const names = await exportTrialSet(trial);
      setMessage(t("Saved {files}.", { files: names.join(", ") }));
    } catch (error) {
      setMessage(t("Export failed: {reason}", { reason: error instanceof Error ? error.message : t("unknown error") }));
    } finally {
      setBusy(false);
    }
  };
  const keep = () => {
    const saved = saveTrialWinners(trial);
    setMessage("error" in saved ? saved.error : saved.text);
  };
  return (
    <section data-testid="trial-set">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 flex-1 text-ui-md font-semibold">{trial.name === describeMatrix(trial.factors) ? trial.name : `${trial.name} · ${describeMatrix(trial.factors)}`}</h2>
        {message && <span role="status" className="text-ui-sm text-fg-2">{message}</span>}
        <button type="button" className="cb-btn" data-primary data-testid="trial-export" disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 className="cb-spin" aria-hidden /> : <Download aria-hidden />}{t("Export the set")}
        </button>
      </div>
      <ul className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }}>
        {trial.cells.map((cell) => {
          const version = versions.find((item) => item.id === cell.versionId);
          return (
            <li key={cell.index} data-testid="trial-card" className="flex flex-col overflow-hidden rounded-panel border border-border bg-bg-1">
              <div className="relative block w-full bg-black" style={{ height: "clamp(240px, 44vh, 520px)" }}>
                {version ? <Opening version={version} /> : <span className="absolute inset-0 flex items-center justify-center text-ui-xs text-fg-2">{t("This version was deleted")}</span>}
              </div>
              <div className="flex flex-1 flex-col gap-2 p-3 text-ui-xs">
                <div className="text-ui-sm font-semibold">{cell.index}. {cell.name}</div>
                <p data-testid="trial-difference" className={trial.factors.length === 1 ? "sr-only" : "text-fg-2"}>{cell.spec}</p>
                {trial.files?.[cell.index] && <p className="truncate text-fg-2" title={trial.files[cell.index]}>{trial.files[cell.index]}</p>}
                <Results trial={trial} index={cell.index} />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-6 space-y-2 border-t border-border pt-4 text-ui-sm" data-testid="trial-verdicts">
        <h3 className="font-semibold">{t("What won")}</h3>
        {verdicts.map((verdict) => (
          <p key={verdict.variable}>
            <span title={verdict.sentence}>{verdict.sentence.startsWith("No winner") ? t("Numbers still missing.") : verdict.sentence}</span>
            {verdict.warning && <span data-testid="trial-warning" className="block text-fg-2">{verdict.warning}</span>}
          </p>
        ))}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button type="button" className="cb-btn" disabled={!verdicts.some((verdict) => verdict.conclusive) || !!trial.savedAt} onClick={keep}>
            {trial.savedAt ? t("Saved to your style") : t("Save winners to my style")}
          </button>
          <span className="text-ui-xs text-fg-2" data-testid="trial-next" title={nextTestText()}>{nextTestText().split(". ")[0]}</span>
        </div>
      </div>
    </section>
  );
}

const FIELDS: Array<[keyof TrialResult, string]> = [
  ["views", "Views"],
  ["avgWatchSeconds", "Average watch (s)"],
  ["shares", "Shares"],
  ["saves", "Saves"],
];

function Results({ trial, index }: { trial: TrialSet; index: number }) {
  const t = useT();
  const saved = trial.results[index];
  const [values, setValues] = useState<Partial<Record<keyof TrialResult, string>>>(() =>
    saved ? Object.fromEntries(FIELDS.map(([key]) => [key, String(saved[key])])) : {},
  );
  const [pasting, setPasting] = useState(false);
  const [adding, setAdding] = useState(Boolean(saved));
  const [problem, setProblem] = useState("");
  const store = (result: Partial<TrialResult>) => {
    const done = useTrialStore.getState().setResult(trial.id, index, result as TrialResult);
    setProblem("error" in done ? done.error : "");
  };
  const typed = () => store(Object.fromEntries(FIELDS.map(([key]) => [key, values[key] === undefined || values[key] === "" ? undefined : Number(values[key])])));
  if (!adding) return <button type="button" className="cb-btn mt-auto" data-quiet data-testid="trial-add-numbers" onClick={() => setAdding(true)}>{t("Add its numbers")}</button>;
  return (
    <div className="mt-auto space-y-2 border-t border-border pt-2" data-testid="trial-results">
      <div className="grid grid-cols-2 gap-2">
        {FIELDS.map(([key, label]) => (
          <label key={key} className="block text-fg-2">
            {t(label)}
            <input
              inputMode="decimal"
              className="cb-input mt-0.5 w-full"
              value={values[key] ?? ""}
              onChange={(event) => setValues((now) => ({ ...now, [key]: event.target.value }))}
              onBlur={() => FIELDS.every(([field]) => (values[field] ?? "") !== "") && typed()}
            />
          </label>
        ))}
      </div>
      {pasting ? (
        <textarea
          aria-label={t("Paste from Instagram insights")}
          className="cb-input h-20 w-full"
          placeholder={t("Paste the insights screen's text here")}
          onChange={(event) => {
            const read = parseInsights(event.target.value);
            setValues((now) => ({ ...now, ...Object.fromEntries(Object.entries(read).map(([key, value]) => [key, String(value)])) }));
            if (FIELDS.every(([key]) => read[key] !== undefined)) {
              store(read);
              setPasting(false);
            }
          }}
        />
      ) : (
        <button type="button" className="cb-btn" data-quiet onClick={() => setPasting(true)}>{t("Paste from Instagram")}</button>
      )}
      {problem && <p role="alert" className="text-fg">{problem}</p>}
      {saved && !problem && <p className="text-fg-2">{t("Saved")}</p>}
    </div>
  );
}
