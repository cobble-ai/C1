import { test } from "@playwright/test";
import { registerMorphCutTests } from "./morph-cut-lib";
import { showExtras } from "./helpers";

// These panels are hidden in Cobble unless the extras are on (src/cobble-extras.ts).
test.beforeEach(({ page }) => showExtras(page));

registerMorphCutTests(false);
