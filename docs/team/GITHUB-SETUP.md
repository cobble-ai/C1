# One-time setup: moving to cobble-ai/C1 and adding Sid (Peter only)

About 30 minutes. Do the steps in order. Nothing here touches Cloudflare or the live site.

## 1. Pick what `main` should be

`main` is behind: the work since prompt 13 sits on a chain of branches (`brand-v2` → `script-v2` → `reels` → `start-box`). Choose the newest branch you've tried and are happy with, then fast-forward `main` to it:

```sh
cd ~/.t3/projects/cobble-desktop
git status                      # must say "nothing to commit"; if not, commit or stash first
git switch main
git merge --ff-only start-box   # or reels / script-v2: the newest branch you're happy with
```

If it says "Not possible to fast-forward", stop. Ask the PM chat, and don't force anything.

## 2. Add the team pack and remove the upstream workflows

The OpenReel workflows (a Claude bot that answers comments, a release job that publishes, and others that expect secrets) don't belong in a shared repo. The new `checks.yml` replaces them. `bridge-windows.yml` stays.

```sh
unzip -o ~/Downloads/cobble-team-pack.zip -d .
git rm .github/workflows/claude.yml .github/workflows/label-for-claude.yml \
       .github/workflows/release.yml .github/workflows/desktop-readiness.yml \
       .github/workflows/perf-gate.yml .github/workflows/ci.yml .github/FUNDING.yml
git add -f CLAUDE.md
git add docs/team .github/pull_request_template.md .github/CODEOWNERS .github/workflows/checks.yml
git commit -m "Team setup: working-together rules, Sid's brief, PR template, CODEOWNERS, one checks workflow"
```

`prompts/` is untracked. Committing it is optional: it's useful history for agents, and the repo is private (`git add prompts && git commit -m "Add build prompts"`).

## 3. Push to C1

```sh
git remote rename origin personal           # keep the old repo as a backup
git remote add origin git@github.com:cobble-ai/C1.git
git push -u origin main
git push origin start-box reels script-v2 brand-v2   # optional: keeps the in-progress branches
```

Then, on GitHub:
- **C1 → Settings → General:** check the visibility says **Private**.
- **Optional:** rename C1 to `cobble-desktop` in the same place. Old links redirect.

## 4. Protect `main`

**Recommended: GitHub Team on the cobble-ai org** (about US$4 a person a month; for you and Sid, about $8). That turns on rules for private repos:

1. **cobble-ai → Settings → Billing and plans** → upgrade to Team.
2. **C1 → Settings → Rules → Rulesets → New branch ruleset:**
   - Name: `Protect main`. Enforcement: **Active**.
   - Bypass list: add **Repository admin** (that's you), so you can still merge your own agents' work.
   - Target branches: **Include default branch**.
   - Tick these rules:
     - Restrict deletions.
     - Block force pushes.
     - Require a pull request before merging: 1 approval, dismiss stale approvals, require review from Code Owners.
     - Require status checks to pass: add **"Typecheck, translations and tests"**. It shows up after `checks.yml` has run once, so come back for this one.
   - **Create.**

**Free alternative (no upgrade):** give Sid **Read** access and let him work from his own fork. He opens pull requests from it and can't change C1 at all. The catch is a bit more git friction for him. Turn on **cobble-ai → Settings → Member privileges → Allow forking of private repositories**.

## 5. Add Sid

1. **cobble-ai → People → Invite member:** Sid's GitHub username, role **Member**. Owner is a separate decision for the two of you; it isn't needed to build.
2. **C1 → Settings → Collaborators and teams → Add people:** Sid, with **Write** (with Team plus the ruleset), or **Read** (with the free fork setup).

Sid can then push his own `sid/...` branches and open pull requests, but he can't change `main`, the settings or the rules.

## 6. Keep GitHub secret-free

- **C1 → Settings → Actions → General → Workflow permissions:** **Read repository contents**, and untick "Allow GitHub Actions to create and approve pull requests".
- **Never add Actions secrets to C1** (no Cloudflare, R2 or Apple keys). Then no workflow, however it's changed, has anything to leak. Deploys stay on your Mac.

## 7. Cloudflare

Sid doesn't need a Cloudflare account. Add his email to the Access policy (Zero Trust → Applications → both Cobble apps → Policies → Emails) so he can open `cobble-390.pages.dev`.

## 8. Send Sid

The message in the PM chat, plus a link to `docs/team/SID.md` in C1.

## Day to day

- **Reviewing Sid's pull requests:** read the template's "What Peter does now", try it, and merge. Or ask the PM chat to review the diff first.
- **Your own agents:** they now push branches too. You merge through a pull request, or straight with your bypass.
- **Deploys:** unchanged. Deploy from `main` on your Mac, only after merging.
