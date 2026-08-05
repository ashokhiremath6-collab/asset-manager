---
name: Publish 413 from attached_assets bloat
description: Deployment upload fails with HTTP 413 when chat-uploaded screenshots accumulate in attached_assets
---
Publish/build can succeed at compile but fail pushing the "Repl layer" with HTTP 413 Payload Too Large when project files get too big.

**Why:** Chat-uploaded screenshots pile up in `attached_assets/` (was 814 MB of PNGs on 2026-08-04); nothing in the app references them (only the unused `@assets` vite alias), so they are safe to delete. Keep document uploads (xlsx wealth registers, PDFs, CSV) — those are user source data.

**How to apply:** On a 413 publish failure, check `du -sh attached_assets .git node_modules` first; purge only image files from attached_assets, then have the user republish.

**Prevention (added 2026-08-04):** `.gitignore` now excludes image extensions under `attached_assets/`, and `replit.md` documents a periodic disk-cleanup command. Documents stay tracked.
