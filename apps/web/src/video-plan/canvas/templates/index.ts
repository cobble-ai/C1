/// <reference types="vite/client" />
/**
 * The eight built-in canvases. Each is an ordinary canvas page (the same sandbox, the same four calls as a canvas Claude
 * writes), so Claude can read one's source with canvas_templates and start its own from it.
 */
import shotList from "./shot-list.html?raw";
import storyboard from "./storyboard.html?raw";
import filmView from "./film-view.html?raw";
import timeline from "./timeline.html?raw";
import phonePreview from "./phone-preview.html?raw";
import compare from "./compare.html?raw";
import knows from "./knows.html?raw";
import review from "./review.html?raw";
import type { TemplateId } from "../canvas-types";

export interface CanvasTemplate {
  readonly id: TemplateId;
  readonly title: string;
  /** One line for the + menu and for Claude. */
  readonly description: string;
  readonly html: string;
}

export const CANVAS_TEMPLATES: readonly CanvasTemplate[] = [
  { id: "shot-list", title: "Shot list", description: "A table: part, line, shot type, layout, notes and a done tick.", html: shotList },
  { id: "storyboard", title: "Storyboard", description: "A card per line with its shot drawn as a frame, the line and the shot note.", html: storyboard },
  { id: "film-view", title: "Film view", description: "One line at a time, big, for filming: Got it → next. Works on a phone.", html: filmView },
  { id: "timeline", title: "Timeline", description: "The lines on a time ruler before filming, A-roll and B-roll rows. Plays, and drag to reorder.", html: timeline },
  { id: "phone-preview", title: "Phone preview", description: "The hook and captions on a 9:16 phone, with Instagram's buttons as safe zones.", html: phonePreview },
  { id: "compare", title: "Compare", description: "This plan beside a studied reel or your last video, lined up by time.", html: compare },
  { id: "review", title: "Review", description: "What Check the cut found, by lens and time, to print or send.", html: review },
  { id: "knows", title: "What Cobble knows", description: "What Cobble knows about the person: what they said, how they like things, their videos and saved creators. To look at; they edit and delete in Settings.", html: knows },
];

export const templateById = (id: string | undefined): CanvasTemplate | undefined => CANVAS_TEMPLATES.find((t) => t.id === id);
