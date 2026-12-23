# Fork notes (FabulousTiger/ynotv)

Fork of `tbeezy/ynotv` (upstream, latest `v2.5.7`). Windows only. Keep the fork rebasable: one commit per change, new code in new files where possible, small hooks into the big files (`App.tsx`, `ChannelPanel.tsx`).

## Branches (only two)
- **`fork-beta`: development.** Every push builds a prerelease on GitHub Actions: `v<base>-beta.<N>` where `<base>` is the version in `packages/app/src-tauri/tauri.conf.json` minus any suffix (`.github/scripts/set-version.mjs`) and `N` counts per base: 1 for a new base, else the highest existing `v<base>-beta.N` tag + 1 (`.github/scripts/next-beta.mjs`; until 2.6.0-beta.10 it was the workflow run number). Work lands here.
- **`main`: stable / release.** Default branch (so the manual workflows appear under Actions). Updated only by merging `fork-beta` when a version is accepted; a normal release is built by running "Build Fork Release" from `main`.
- Upstream is not a fork branch: add `https://github.com/tbeezy/ynotv.git` as a remote (`origin`) to compare or cherry-pick (`git fetch origin pull/<n>/head`).
- Feature work happens in local worktrees/branches and is merged into `fork-beta`; do not leave other long-lived branches on the fork. Old branches `probe-rank`, `ccr-703b7bcb-v1dbga` and `claude/vibrant-babbage-fa60wi` were merged into `fork-beta` (or archived as a tag) and removed on 2026-12-11.

## Local checks (run before pushing)
`pnpm --dir packages/ui typecheck` (tsc + locale key parity), `pnpm --dir packages/ui test`, `pnpm --dir packages/ui build` (css/token/globals checks + vite). The CI release workflows do NOT run `check-locales`; add new i18n keys to every locale file (English placeholders are the convention).
Pushes to `fix/**`, `feature/**` and `ci/**` run `.github/workflows/fork-check.yml` (typecheck, vitest, `cargo test --locked` on Windows; publishes nothing).

## What differs from upstream (as of 2.6.0-beta.1)
- Probe & rank for Sports search results, probe cache/log, dead-last sorting, download destinations and naming, Downloads tab redesign, series download fixes (2.5.7-probe1..4, 2.5.8-beta.1..6).
- 2.6.0 work (plan: Workspace `todo/projects/ynotv-transparency-plan.md`): per-provider colour tags and category chips, provider connection manager (playback wins over probes, one connection per provider), slot identity for multiview send/swap/restore, search model, probe fixes (Stop really stops, transient failures cached 2 min, JSON category ids).
- Cherry-picked upstream PRs: #290 (episode autoplay toggle in the player), #288 (Make Default in the subtitle menu), original authors kept.
- Not taken: #274 (Dispatcharr source), #293 (Linux).
