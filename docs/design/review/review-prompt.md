/goal Review the given screenshots against the Cobble design language in docs/design/ and write a findings report that cites rule IDs.

# Design review (paste into an agent with the screenshots)

1. Read `docs/design/README.md`, all of `docs/design/core/`, and the `surfaces/` file for this product.
2. For each screenshot (check both light and dark if both are provided):
   - Name its **mode** (Tool, Moment, Stage).
   - List every rule it breaks, as `ID · what's wrong · where on the screen · the fix`. Most severe first (Never/Always rules before Prefer/Avoid).
   - Run the eight review tests from `core/11-quality.md` and mark each pass or fail.
3. Don't invent rules. If something looks wrong but no rule covers it, list it under **"Not covered by a rule"** with a suggested new rule.
4. End with:
   - **Top 3 fixes** that would improve the screen the most.
   - **What's working** (rules it follows especially well), so they don't get undone.

Write the report to `reference/design-review-<date>.md`. Don't change any code.
