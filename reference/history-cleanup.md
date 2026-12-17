# Git history: what the scan found, and how to clean it (not run)

Scanned on 18 Dec 2026: all 518 commits on every branch. Nothing here has been rewritten. The commands at the end rewrite history: run them yourself, on a fresh clone, before the first public push.

## How it was scanned

- **Secrets:** gitleaks 8.30.1 (MIT), with `gitleaks git . --redact` over the full history.
- **Personal paths and emails:** every added line in `git log --all -p`, searched for `/Users/…`, `/home/…` and email addresses.
- **Footage:** every blob in history with a media extension; one frame of each video was looked at.
- **Identities:** commit author and committer names and emails.

## Found

| What | Where | Risk | Done in the current tree |
| --- | --- | --- | --- |
| No real secret. gitleaks flagged 17 lines, all false positives: shortcut names (`shift+arrowdown`), an action name (`clip/setChromaKey`), an OCIO key, and the fake test token `0123456789abcdef`. | `keyboard-shortcuts.ts`, `action-history.ts`, `ocio/builtins.ts`, `agent-bridge/src/main.test.ts` | none | nothing needed |
| Personal paths of the OpenReel author, `/Users/augustusotu/...`, about 96 lines. | e2e helpers, `docs/superpowers/*`, `docs/android-port/README.md`, an OCIO fixture, `.superpowers/brainstorm/*` | low; this names a person's machine | replaced in the current files; still in history |
| A built binary with a path compiled in. | `apps/desktop/resources/aurora/creation_aurora_renderer` | low | left as is: the desktop app uses it. Rebuild it on a clean machine before publishing. |
| Personal email addresses in commit metadata: yours, as author of the Cobble commits, and several OpenReel contributors'. | commit authors | medium for yours, if you would rather it was not public | rewrite with a mailmap (below) |
| Video of a real person with no recorded source or licence. | `apps/web/e2e/fixtures/real-interview.mp4`, from an OpenReel upstream sync | medium: likely stock footage, but its licence is not in the repo | still present; confirm the source or remove it |
| Brainstorm session files from a tool, including a server pid and info. | `.superpowers/brainstorm/**`, history only | low | already deleted from the tree |
| No `.env`, keys, certificates or session files in any commit. `.cobble/` (session and token) is gitignored. | | none | `.env` and `.env.*` are now gitignored, except `.env.example` |

The rest of the media is either generated or made for tests: the sample shoot is an illustrated character with a synthetic voice, demo screen recordings show only the editor, and audio fixtures are synthetic.

## Cleanup commands

Use [git-filter-repo](https://github.com/newren/git-filter-repo). It is a tool you run once, not a dependency. Work on a fresh mirror and keep a backup.

```sh
# 0. A fresh mirror and a backup.
git clone --mirror <this repo> cobble-clean.git
cp -R cobble-clean.git cobble-backup.git
cd cobble-clean.git

# 1. Your commit email → your GitHub noreply address (Settings → Emails shows it).
cat > ../mailmap.txt <<'MAP'
Your Name <ID+username@users.noreply.github.com> <your-personal-email@example.com>
MAP
git filter-repo --mailmap ../mailmap.txt

# 2. Personal paths in file contents.
cat > ../replace.txt <<'REP'
/Users/augustusotu/Projects/openreel==><your openreel checkout>
/Users/augustusotu==>~
REP
git filter-repo --replace-text ../replace.txt

# 3. Files that should never have been committed (add real-interview.mp4 only if its licence cannot be confirmed).
git filter-repo --invert-paths --path .superpowers/ --path apps/web/e2e/fixtures/real-interview.mp4

# 4. Check, then publish to a NEW empty repository (never force-push over the private one).
gitleaks git . --redact
git log --all --format='%an <%ae>' | sort -u
git push --mirror <new public repo URL>
```

Rewriting changes every commit hash, so open pull requests and existing clones will no longer line up. Do it once, before the first public push.
