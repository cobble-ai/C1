/** Named looks on the picture. No code runs on the footage. */

export type FootageEffectName = "punch-in" | "shake" | "speed-ramp";

export interface FootageEffect {
  name: FootageEffectName;
  start: number;
  end: number;
  strength: number;
}

export interface FootageLook {
  scale: number;
  x: number;
  y: number;
  speed: number;
}

export function footageLookAt(effects: readonly FootageEffect[], time: number): FootageLook {
  let look: FootageLook = { scale: 1, x: 0, y: 0, speed: 1 };
  for (const effect of effects) {
    if (time < effect.start || time > effect.end || effect.end <= effect.start) continue;
    const progress = (time - effect.start) / (effect.end - effect.start);
    const strength = Math.max(0, Math.min(1, effect.strength));
    if (effect.name === "punch-in") look = { ...look, scale: 1 + strength * progress };
    if (effect.name === "shake") {
      const wobble = Math.sin(progress * Math.PI * 8) * strength * 8;
      look = { ...look, x: wobble, y: Math.cos(progress * Math.PI * 8) * strength * 4 };
    }
    if (effect.name === "speed-ramp") look = { ...look, speed: 1 + strength * progress };
  }
  return look;
}
