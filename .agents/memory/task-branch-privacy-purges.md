---
name: Task-branch privacy purges
description: Limits of rewriting history for sensitive files while working in an isolated project task.
---

Rewriting the active task branch can remove a sensitive file from that branch's reachable history while other local and shared upstream refs still point to the old commit.

**Why:** An isolated task workspace may have its own branch and imported upstream refs. A clean current tree or clean task-branch log is not evidence that every copy in the shared repository or its backups has been purged.

**How to apply:** After authorized removal, verify the active branch separately from other refs. Do not claim a complete remote purge without confirming upstream refs and coordinating a safe force-update with collaborators. Keep any restored local attachment ignored and never echo its contents.