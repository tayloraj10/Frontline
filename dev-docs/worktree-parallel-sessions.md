# Working on two features at once with git worktrees

Started 2026-12-05. A worktree is a second checkout of the same repo on its own branch, so two Claude sessions never touch the same files.

## Start a parallel session

1. From the main checkout, start Claude with `claude --worktree <name>` (or ask a running session to "use a worktree"). The worktree lands in `.claude/worktrees/<name>` on branch `worktree-<name>`, branched from `origin/master`.
2. Local uncommitted changes in the main checkout (for example `dev-docs/todo.md`) do not carry into the worktree. That is usually what we want.
3. In the worktree `frontend/`:
   - Link `node_modules` instead of reinstalling: `New-Item -ItemType Junction -Path node_modules -Target <main>\frontend\node_modules`. Fine while both branches share the same `package-lock.json`. Run a real `npm install` in the worktree if one branch changes dependencies.
   - Copy `frontend/.env.local` from the main checkout (it is untracked, so it does not come along).
   - Backend: create or link the venv and copy its env file the same way if the feature touches `backend/`.
4. Typecheck from the worktree: `npx tsc --noEmit -p .` in `frontend/`.

## Things the two sessions share (watch these)

- **Local Supabase.** One database for every worktree. A migration applied by one session is live for the other, even on a branch that lacks the file. Reserve migration numbers up front (A takes 178, B takes 179) and renumber at merge if they collide.
- **Ports.** Only one dev server per port (3000 web, 8000 API). Either both worktrees use the server that is already running (it serves the main checkout, so it will not show worktree edits) or the second worktree gets its own ports. Decide this on purpose, do not kill the running server.
- **Docs that every feature edits.** `campaign-app-scope.md`, `app-capability-doc.md`, `todo.md`. Expect small merge conflicts, resolve by keeping both sides.
- **The git stash is shared.** Never use bare `git stash` or `git stash pop` in a worktree. Use a WIP commit.

## Finishing

- One PR per worktree branch. Merge the first, then rebase the second on master before merging it.
- Remove a finished worktree: `git worktree remove .claude/worktrees/<name>` (from the main checkout), then delete the branch.
- `git worktree list` shows what is open.

## Good pairings and bad pairings

- Good: UI-only work on one screen next to backend or docs work. Two features in different folders.
- Risky: two features that both add migrations, both edit `CampaignMap.tsx` (about 6,900 lines), or both edit `AdminPanel.tsx`. Merge conflicts in those files are painful, so sequence them instead.
