# Adding this folder to a repo

1. Copy the **whole** `design/` folder to `docs/design/` in the repo (core, all three surfaces, tokens, assets, review). Every repo gets the same copy.
2. Delete `docs/brand/` if it's there. This folder replaces it. Keep any prompts that point to `docs/brand/brand.md` working by updating them to `docs/design/README.md`.
3. Put this in the repo's `CLAUDE.md` (replace any older brand line), with the right surface file:

   > Design: before any UI, styling, motion or copy work, read `docs/design/README.md`, all of `docs/design/core/`, and `docs/design/surfaces/<ios|desktop|website>.md`. Use tokens from `docs/design/tokens/` only. The design language wins over existing styles.

4. Wire the tokens:
   - **Website and Desktop:** import `docs/design/tokens/tokens.css` once at the root.
   - **iPhone app:** add `docs/design/tokens/Brand.swift` to the target (or regenerate it from `tokens.json`).
5. Commit on its own: "Add design language v1".

To change the language later: edit the master copy, bump `CHANGELOG.md`, and copy the whole folder to every repo again.
