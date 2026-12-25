const token =
  (name) =>
  ({ opacityValue }) =>
    opacityValue === undefined
      ? `var(--${name})`
      : `color-mix(in srgb, var(--${name}) calc(${opacityValue} * 100%), transparent)`;


// Brand v2: Tailwind's built-in palettes resolve to the brand tokens, so a class like `bg-red-500` or `text-white`
// never brings in a colour of its own (docs/brand/brand.md section 2). By meaning: red is danger, amber/yellow/orange
// a warning (bone), green/teal success (the orange), blue/violet info (muted text); greys follow the surface steps.
const mix = (expr) => ({ opacityValue }) =>
  opacityValue === undefined ? expr : `color-mix(in srgb, ${expr} calc(${opacityValue} * 100%), transparent)`;
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const tinted = (name) =>
  Object.fromEntries(SHADES.map((shade) => [shade, mix(
    shade <= 300 ? `color-mix(in srgb, var(--${name}) 45%, var(--text))`
      : shade <= 600 ? `var(--${name})`
        : `color-mix(in srgb, var(--${name}) 55%, var(--bg))`)]));
const GREY = { 50: "text", 100: "text", 200: "text", 300: "text-muted", 400: "text-muted", 500: "text-muted", 600: "line-strong", 700: "line", 800: "surface-2", 900: "surface-1", 950: "bg" };
const grey = Object.fromEntries(SHADES.map((shade) => [shade, mix(`var(--${GREY[shade]})`)]));
const palette = {
  white: mix("var(--text)"), black: mix("var(--footage-bg)"),
  ...Object.fromEntries(["red", "rose", "pink", "fuchsia"].map((n) => [n, tinted("danger")])),
  ...Object.fromEntries(["amber", "yellow", "orange", "lime"].map((n) => [n, tinted("warning")])),
  ...Object.fromEntries(["green", "emerald", "teal", "cyan"].map((n) => [n, tinted("accent")])),
  ...Object.fromEntries(["blue", "sky", "indigo", "violet", "purple"].map((n) => [n, tinted("info")])),
  ...Object.fromEntries(["gray", "zinc", "neutral", "slate", "stone"].map((n) => [n, grey])),
};

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "../../packages/ui/src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        ...palette,
        // ── v2 editor tokens (cinematic, emerald)
        //   color-mix preserves alpha modifiers for raw CSS color tokens.
        bg: {
          DEFAULT: token("bg"),
          1: token("bg-1"),
          2: token("bg-2"),
          3: token("bg-3"),
          elev: token("bg-elev"),
        },
        fg: {
          DEFAULT: token("fg"),
          2: token("fg-2"),
          3: token("fg-3"),
          muted: token("fg-muted"),
        },
        "border-strong": token("border-strong"),
        hover: token("hover"),
        selected: token("selected"),
        "stage-bg": token("stage-bg"),
        "tl-bg": token("tl-bg"),
        "track-bg": token("track-bg"),
        waveform: token("waveform"),
        accent: {
          DEFAULT: token("emph"),
          strong: token("emph-strong"),
          soft: token("emph-soft"),
          fg: token("emph-fg"),
          // shadcn primitives (Select/DropdownMenu/ContextMenu/Button) hover
          // with `bg-accent text-accent-foreground`; without this mapping the
          // text color resolved to nothing and disappeared on the emerald
          // hover background. Maps to the on-accent text token.
          foreground: token("emph-fg"),
          glow: token("emph-glow"),
        },
        brand: {
          accent: token("accent"),
          "on-accent": token("on-accent"),
          bone: token("bone"),
          ink: token("ink"),
          "surface-1": token("surface-1"),
          "surface-2": token("surface-2"),
          line: token("line"),
        },
        clip: {
          video: token("c-video"),
          text: token("c-text"),
          audio: token("c-audio"),
          music: token("c-music"),
        },

        // ── shadcn / existing components (HSL with <alpha-value>) ──
        background: {
          DEFAULT: token("bg"),
          secondary: token("bg-1"),
          tertiary: token("bg-2"),
          elevated: token("bg-elev"),
        },
        foreground: token("text"),
        card: {
          DEFAULT: token("surface-1"),
          foreground: token("text"),
        },
        popover: {
          DEFAULT: token("surface-2"),
          foreground: token("text"),
        },
        primary: {
          DEFAULT: token("text"),
          foreground: token("on-accent"),
          hover: token("emph-strong"),
          active: token("emph-strong"),
          glow: token("emph-glow"),
        },
        secondary: {
          DEFAULT: token("surface-2"),
          foreground: token("text"),
        },
        muted: {
          DEFAULT: token("surface-2"),
          foreground: token("text-muted"),
        },
        destructive: {
          DEFAULT: token("danger"),
          foreground: token("on-danger"),
        },
        border: {
          DEFAULT: token("border"),
          hover: token("border-strong"),
          active: token("border-strong"),
        },
        input: token("line"),
        ring: token("accent"),
        text: {
          primary: token("fg"),
          secondary: token("fg-2"),
          muted: token("fg-3"),
        },
        status: {
          success: token("success"),
          warning: token("warning"),
          error: token("danger"),
          info: token("info"),
        },
      },
      fontFamily: {
        sans: ["var(--font-ui)"],
        mono: ["var(--font-mono)"],
        display: ["var(--font-display)"],
      },
      boxShadow: {
        sm: token("shadow-sm"),
        md: token("shadow-md"),
        lg: token("shadow-lg"),
        glow: "0 2px 8px var(--emph-glow)",
        "glow-lg": "0 4px 14px var(--emph-glow)",
        panel: token("shadow-md"),
      },
      borderRadius: {
        // Brand v2 radii (docs/brand/tokens.css): 10 controls, 14 buttons, 20 cards, 28 feature cards.
        control: "var(--radius-control)",
        panel: "var(--radius-panel)",
        button: "var(--radius-button)",
        card: "var(--radius-card)",
        feature: "var(--radius-feature)",
        lg: token("radius"),
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xl: "0.75rem",
        "2xl": "1rem",
      },
      spacing: {
        topbar: token("topbar-h"),
        toolnav: token("toolnav-h"),
        "tl-track": token("tl-track"),
        "tl-rail": token("tl-rail"),
      },
      fontSize: {
        // Cobble type scale: 13, 13, 15, 20 px; nothing under 13 px on Desktop (docs/design T13). Two weights: font-normal (400) and font-semibold (600).
        "ui-xs": ["var(--text-xs)", { lineHeight: "16px" }],
        "ui-sm": ["var(--text-sm)", { lineHeight: "20px" }],
        "ui-md": ["var(--text-md)", { lineHeight: "24px" }],
        "ui-lg": ["var(--text-lg)", { lineHeight: "28px" }],
        "2xs": ["13px", { lineHeight: "1.3" }],
        xs: ["13px", { lineHeight: "18px" }],
        "xs+": ["13px", { lineHeight: "1.35" }],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: token("radix-accordion-content-height") },
        },
        "accordion-up": {
          from: { height: token("radix-accordion-content-height") },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
