/** Six overlays the agent can copy. Time is seconds from the start. Accent is #EC8E2D. */

const open = "function (t) {";
const close = "}";
const svg = (inner: string) => `${open}
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">' + (${inner}) + '</svg>';
${close}`;

export const overlayExamples: Record<string, string> = {
  "title-card": svg(`'<text x="48" y="180" fill="#EAE0CC" font-family="system-ui" font-size="42" font-weight="700">' + (t < 0.2 ? "" : "The bright screen") + "</text>"`),
  "lower-third": svg(`'<rect x="36" y="280" width="280" height="44" rx="6" fill="#120C0E" fill-opacity="0.72"/><text x="52" y="308" fill="#EC8E2D" font-family="system-ui" font-size="22" font-weight="700">Founder</text>'`),
  "counting-number": svg(`'<text x="48" y="120" fill="#EC8E2D" font-family="system-ui" font-size="64" font-weight="700">' + Math.round(Math.min(t / 1.5, 1) * 23) + '</text><text x="48" y="156" fill="#EAE0CC" font-family="system-ui" font-size="22">users</text>'`),
  "key-phrase": svg(`'<text x="48" y="300" fill="#EAE0CC" font-family="system-ui" font-size="28" font-weight="700">bright screen</text>'`),
  "building-list": svg(`'<text x="48" y="120" fill="#EAE0CC" font-family="system-ui" font-size="24" font-weight="700">' + ["Screen", "Battery", "Mic"].slice(0, Math.min(3, Math.floor(t * 2) + 1)).join(" · ") + "</text>"`),
  "call-out": svg(`'<circle cx="520" cy="80" r="28" fill="none" stroke="#EC8E2D" stroke-width="3"/><text x="430" y="130" fill="#EAE0CC" font-family="system-ui" font-size="18" font-weight="700">Look here</text>'`),
};

export const overlayExampleNames = Object.keys(overlayExamples);
