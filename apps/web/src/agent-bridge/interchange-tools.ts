/**
 * Timelines in and out for the agent: FCPXML, Premiere XML (xmeml), OpenTimelineIO and EDL. The agent reads a file
 * from disk itself and passes its text; Cobble relinks footage by name, then by length, and asks the person only for
 * what is still missing. Exports are saved as downloads with the list of what the format could not carry.
 */
import { useProjectStore } from "../stores/project-store";
import { commitTimelineImport, previewTimelineFile, useTimelineImportStore } from "../services/timeline-interchange";
import { offerDownload } from "./export-mp4";
import { rememberVersion, theCut } from "./version-timeline";
import type { AgentResult } from "./session";

export const INTERCHANGE_TOOLS = new Set(["import_timeline", "export_timeline"]);

const EXPORTS = { fcpxml: "FCPXML (Final Cut Pro, DaVinci Resolve)", xmeml: "Premiere XML (Premiere Pro, DaVinci Resolve)", otio: "OpenTimelineIO", edl: "CMX 3600 EDL" } as const;
type ExportFormat = keyof typeof EXPORTS;
/** Text is passed inline, so keep it to what a timeline file plausibly is. */
export const MAX_TIMELINE_TEXT = 8 * 1024 * 1024;

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });

export async function handleInterchangeTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (tool === "export_timeline") {
    const format = str(input.format) as ExportFormat | undefined;
    if (!format || !(format in EXPORTS)) return fail(`Not done. format is one of ${Object.keys(EXPORTS).join(", ")}.`);
    rememberVersion();
    const project = str(input.versionId) ? theCut().project : useProjectStore.getState().getFullProject();
    const { exportTimeline } = await import("@openreel/core/interchange/index");
    let result;
    try {
      result = exportTimeline(project, format, { includeMarkers: true });
    } catch (error) {
      return fail(`Not done. ${error instanceof Error ? error.message : "The export failed."}`);
    }
    for (const file of result.files) {
      offerDownload(file.filename, new Blob([file.bytes ? Uint8Array.from(file.bytes) : file.content ?? ""], { type: file.mimeType }));
    }
    const losses = result.report.items.map((item) => `${item.severity === "dropped" ? "Left out" : "Approximated"}: ${item.feature}${item.clipName ? ` (${item.clipName})` : ""}. ${item.detail}`);
    return {
      text: [
        `Done. Saved ${result.files.map((file) => file.filename).join(", ")} as downloads, in ${EXPORTS[format]}.`,
        losses.length ? `What the format could not carry:\n${losses.join("\n")}` : "Nothing was left out.",
      ].join("\n"),
    };
  }

  if (tool === "import_timeline") {
    const filename = str(input.filename);
    const text = typeof input.text === "string" ? input.text : "";
    if (!filename || !text) return fail("Not done. Read the timeline file yourself and pass its filename and its text.");
    if (text.length > MAX_TIMELINE_TEXT) return fail("Not done. That file is too large to be a timeline.");
    let preview;
    try {
      preview = await previewTimelineFile(filename, new TextEncoder().encode(text));
    } catch (error) {
      return fail(`Not done. ${filename} could not be read as FCPXML, Premiere XML, OpenTimelineIO or EDL: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
    const { result } = preview;
    const how = result.matched.map((item) => `${item.name} (by ${item.how ?? "name"})`);
    const missing = result.unmatched.map((item) => `${item.name} (${item.clipCount} clip${item.clipCount === 1 ? "" : "s"})`);
    const report = result.importReport;
    const losses = report?.items.map((item) => `${item.severity === "dropped" ? "Not brought over" : "Approximated"}: ${item.feature}${item.clipName ? ` (${item.clipName})` : ""}. ${item.detail}`) ?? [];
    const summary = [
      `${filename}: ${result.clipCount} clips on ${result.tracks.length} tracks, ${result.markers.length} markers.`,
      how.length ? `Found: ${how.join(", ")}.` : "No footage in the project matched yet.",
      ...(missing.length ? [`Missing: ${missing.join(", ")}.`] : []),
      ...(losses.length ? [`What could not be brought over:\n${losses.join("\n")}`] : []),
    ];
    const apply = input.apply === true;
    if (!apply || missing.length) {
      useTimelineImportStore.getState().setPreview(preview);
      return {
        text: [
          ...summary,
          missing.length
            ? "Nothing changed yet. The import window is open: the person can find the missing files there, or you can import them first and call this again. Import with apply: true once nothing is missing, or let the person press Import."
            : "Nothing changed yet. The import window is open for the person to check. Call again with apply: true to import it.",
        ].join("\n"),
      };
    }
    const mode = input.mode === "append" ? "append" : "replace";
    const outcome = await commitTimelineImport(result, mode);
    if (!outcome.success) return fail(`Not done. ${outcome.message ?? "The import failed."}`);
    rememberVersion();
    return { text: [`Done. Imported, ${mode === "append" ? "as new tracks" : "replacing the timeline"}; one undo puts it back.`, ...summary].join("\n") };
  }

  return fail(`Not done. There is no tool named ${tool}.`);
}
