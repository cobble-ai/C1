/** Six overlays the agent can copy. White with a soft shadow. `accent` is optional and empty unless someone sets it. */

const open = "function (t) { const accent = ''; const ink = accent || '#FFFFFF'; const shade = 'filter=\"drop-shadow(0 1px 2px rgba(0,0,0,.55))\"';";
const close = "}";
const svg = (inner: string) => `${open}
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">' + (${inner}) + '</svg>';
${close}`;

export const overlayExamples: Record<string, string> = {
  "title-card": svg(`'<text x="48" y="180" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="42" font-weight="700">' + (t < 0.2 ? "" : "The bright screen") + "</text>"`),
  "lower-third": svg(`'<rect x="36" y="280" width="280" height="44" rx="6" fill="#000000" fill-opacity="0.45"/><text x="52" y="308" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="22" font-weight="700">Founder</text>'`),
  "counting-number": svg(`'<text x="48" y="120" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="64" font-weight="700">' + Math.round(Math.min(t / 1.5, 1) * 23) + '</text><text x="48" y="156" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="22">users</text>'`),
  "key-phrase": svg(`'<text x="48" y="300" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="28" font-weight="700">bright screen</text>'`),
  "building-list": svg(`'<text x="48" y="120" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="24" font-weight="700">' + ["Screen", "Battery", "Mic"].slice(0, Math.min(3, Math.floor(t * 2) + 1)).join(" · ") + "</text>"`),
  "call-out": svg(`'<circle cx="520" cy="80" r="28" fill="none" stroke="' + ink + '" ' + shade + ' stroke-width="3"/><text x="430" y="130" fill="' + ink + '" ' + shade + ' font-family="system-ui" font-size="18" font-weight="700">Look here</text>'`),
};

export const overlayExampleNames = Object.keys(overlayExamples);
