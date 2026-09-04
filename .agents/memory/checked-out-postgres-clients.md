---
name: Checked-out PostgreSQL clients
description: Preventing database connection recycling from crashing background jobs
---

A PostgreSQL client checked out from the pool for a session advisory lock must have its own temporary `error` listener. Cleanup must release the client with any client or unlock error so the pool destroys it.

**Why:** the pool-level listener protects idle clients owned by the pool, but not a checked-out client sitting idle while a background job performs network work. A production `57P01` connection recycle otherwise becomes an unhandled EventEmitter error and terminates Node.

**How to apply:** attach the listener immediately after checkout, skip explicit unlock after a known connection failure because the session lock is already gone, capture unlock failures, remove the listener, and pass the failure to `release`.