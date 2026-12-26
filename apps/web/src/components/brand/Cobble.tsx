/**
 * Cobble, the mascot: the one component that draws it (docs/design/core/08-mascot.md). The body and the crack are the
 * drawings in docs/design/assets/mascot/, never changed; the eyes, brows, mouth and tilt move between the drawn moods.
 * Its state comes from services/cobble-state.ts, so every screen agrees. One small move per change, then still.
 */
import React from "react";
import "./brand.css";
import { useCobble, type CobbleFacts, type CobbleState } from "../../services/cobble-state";

const large = import.meta.glob("../../../../../docs/design/assets/mascot/large/{happy,focused,wow,interested,sleepy,neutral}.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
/** Which drawing each state is made from. */
export const MOOD_OF: Record<CobbleState, "happy" | "focused" | "wow" | "interested" | "sleepy" | "neutral"> = {
  asleep: "sleepy", idle: "neutral", listening: "interested", thinking: "neutral", working: "focused", asking: "interested", done: "wow", stuck: "focused",
};
/** In a few words, for a screen reader, where nothing beside it says the same. */
export const STATE_WORDS: Record<CobbleState, string> = {
  asleep: "Cobble is asleep", idle: "Cobble is here", listening: "Cobble is listening", thinking: "Cobble is thinking", working: "Cobble is working", asking: "Cobble has a question", done: "Cobble is done", stuck: "Cobble is stuck",
};

const BODY = "M30 160 C14 160 8 150 8 135 C8 92 18 48 44 26 C64 10 92 7 112 7 C138 7 160 13 173 30 C190 54 194 100 194 135 C194 152 186 160 170 160 Z";
const CRACK = "M139 20 L152 35 L141 50";
const line = { fill: "none", stroke: "var(--ink)", strokeWidth: 5.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Round eyes with a glint. `look` moves them together: a glance, never a new shape. */
const Eyes: React.FC<{ y: number; r: number; look?: [number, number] }> = ({ y, r, look = [0, 0] }) => (
  <g className="cb-cobble-eyes" style={{ transform: `translate(${look[0]}px, ${look[1]}px)` }}>
    {[79, 128].map((x) => (
      <React.Fragment key={x}>
        <circle cx={x} cy={y} r={r} fill="var(--ink)" />
        <circle cx={x + 3} cy={y - 4} r={r * 0.32} className="cb-cobble-glint" />
      </React.Fragment>
    ))}
  </g>
);

const FACE: Record<CobbleState, React.ReactNode> = {
  idle: <><Eyes y={108} r={10} /><path d="M92 124 Q103 134 114 124" {...line} /></>,
  // Eyes up and to the side, and a small closed mouth.
  thinking: <><Eyes y={108} r={10} look={[7, -10]} /><path d="M96 129 Q103 132 110 129" {...line} /></>,
  working: <><Eyes y={114} r={9} look={[0, 2]} /><path d="M98 133 Q104 135 110 133" {...line} /></>,
  stuck: <><Eyes y={114} r={9} look={[-5, 5]} /><path d="M95 136 L112 136" {...line} /></>,
  listening: <><path d="M68 92 Q79 85 90 92" {...line} /><path d="M117 92 Q128 85 139 92" {...line} /><Eyes y={109} r={9} look={[0, 3]} /><path d="M95 129 Q104 136 113 129" {...line} /></>,
  asking: <>
    <path d="M69 95 Q79 91 89 95" {...line} /><circle cx="81" cy="109" r="8" fill="var(--ink)" /><circle cx="83.5" cy="106" r="2.5" className="cb-cobble-glint" />
    <path d="M114 92 Q125 83 137 90" {...line} /><circle cx="125" cy="107" r="9" fill="var(--ink)" /><circle cx="128" cy="103.5" r="2.8" className="cb-cobble-glint" />
    <path d="M95 128 Q104 135 113 128" {...line} />
  </>,
  done: <><path d="M66 112 Q73 102 80 112" {...line} /><path d="M120 112 Q127 102 134 112" {...line} /><path d="M93 119 Q103 132 113 119 Z" fill="var(--ink)" stroke="var(--ink)" strokeWidth="3" strokeLinejoin="round" /></>,
  asleep: <><path d="M66 110 Q73 117 80 110" {...line} /><path d="M120 110 Q127 117 134 110" {...line} /><circle cx="102" cy="128" r="3.5" fill="var(--ink)" /></>,
};
const WOW = <>
  {[78, 126].map((x) => <React.Fragment key={x}><circle cx={x} cy="106" r="10" fill="none" stroke="var(--ink)" strokeWidth="4.5" /><circle cx={x} cy="106" r="5" fill="var(--ink)" /></React.Fragment>)}
  <ellipse cx="102" cy="131" rx="5.5" ry="7" fill="var(--ink)" />
  <g stroke="var(--accent)" strokeWidth="5.5" strokeLinecap="round"><path d="M18 22 L30 34" /><path d="M6 50 L22 52" /><path d="M186 20 L174 32" /><path d="M198 48 L182 51" /></g>
</>;
const ZZZ = <g fill="none" stroke="var(--text-muted)" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round"><path d="M164 0 h13 l-13 15 h13" /><path d="M184 -16 h9 l-9 10 h9" /></g>;

export interface CobbleProps {
  /** Width in px. The height follows the drawing (0.84). */
  size: number;
  /** Say what only this screen knows; the state is still worked out in one place. */
  here?: Partial<CobbleFacts>;
  className?: string;
  /** A Moment (the finished video): the wide-eyed "wow" with its orange bursts, in place of the quiet smile. */
  moment?: boolean;
  /** Where it is, for the tests and the walk. */
  place: string;
}

/** The drawing of one state, with no app behind it. */
export const CobbleDrawing: React.FC<Omit<CobbleProps, "here"> & { state: CobbleState }> = ({ state, size, className, moment, place }) => {
  const common = { className: `cb-mascot cb-cobble${className ? ` ${className}` : ""}`, "data-mascot": place, "data-testid": "mascot", "data-state": state, "aria-hidden": true } as const;
  if (size > 96) {
    const src = Object.entries(large).find(([path]) => path.endsWith(`/${state === "done" && !moment ? "happy" : MOOD_OF[state]}.svg`))?.[1];
    return <img {...common} src={src} alt="" width={size} height={Math.round(size * 0.84)} draggable={false} />;
  }
  return (
    <svg {...common} width={size} height={Math.round(size * 0.84)} viewBox="-6 -26 214 198" overflow="visible" focusable="false">
      <g className="cb-cobble-stone">
        <path d={BODY} className="cb-cobble-body" />
        <path d={CRACK} {...line} />
        {state === "done" && moment ? WOW : FACE[state]}
      </g>
      {state === "asleep" && ZZZ}
    </svg>
  );
};

/** Cobble, as it is now. In a dialog it comes to the front: the one behind it steps out, so there is one of it in view. */
export const Cobble: React.FC<CobbleProps> = ({ here, ...rest }) => {
  const at = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    if (!at.current?.closest('[role="dialog"]')) return;
    document.documentElement.dataset.cobbleInDialog = "";
    return () => { delete document.documentElement.dataset.cobbleInDialog; };
  }, []);
  return <><span ref={at} hidden /><CobbleDrawing {...rest} state={useCobble(here)} /></>;
};
