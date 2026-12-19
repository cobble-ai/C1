/**
 * Cobble, the mascot (docs/brand/mascot/): it reacts to app states and never decorates, sits on something real, appears
 * once per screen, and is never in the editor or the chat's avatar (brand.md section 6). The small drawing is used at
 * 96 px and under, the large one above. Decorative: the state's own words say what happened.
 */
import React from "react";
import "./brand.css";

export type MascotMood = "happy" | "focused" | "wow" | "interested" | "sleepy" | "neutral";

const small = import.meta.glob("../../../../../docs/brand/mascot/small/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const large = import.meta.glob("../../../../../docs/brand/mascot/large/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

export function mascotSrc(mood: MascotMood, size: number): string {
  const files = size > 96 ? large : small;
  const key = Object.keys(files).find((path) => path.endsWith(`/${mood}.svg`));
  return key ? files[key] : "";
}

/** `size` is the drawing's width in px; its height follows the drawing (about 0.84 of the width). */
export const Mascot: React.FC<{ mood: MascotMood; size: number; className?: string; testId?: string }> = ({ mood, size, className, testId }) => (
  <img
    src={mascotSrc(mood, size)}
    alt=""
    aria-hidden="true"
    width={size}
    height={Math.round(size * 0.84)}
    draggable={false}
    className={`cb-mascot${className ? ` ${className}` : ""}`}
    data-testid={testId ?? "mascot"}
    data-mood={mood}
  />
);
