import { test } from "@playwright/test";
import { registerOverlayTemplateTests } from "./overlays-templates-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

// gpu project; the fallback projects run the same flow from fallback-overlays-templates.spec.ts.
registerOverlayTemplateTests();
