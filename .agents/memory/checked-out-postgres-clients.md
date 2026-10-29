---
name: Checked-out PostgreSQL clients
description: Preventing database connection recycling from crashing background jobs
---

A PostgreSQL client checked out from the pool for a session advisory lock must have its own temporary `error` listener. Cleanup must release the client with any client or unlock error so the pool destroys it.

**Why:** the pool-level listener protects idle clients owned by the pool, but not a checked-out client sitting idle while a background job performs network work. A production `57P01` connection recycle otherwise becomes an unhandled EventEmitter error and terminates Node.

**How to apply:** attach the listener immediately after checkout, skip explicit unlock after a known connection failure because the session lock is already gone, capture unlock failures, remove the listener, and pass the failure to `release`.

Background database deadlines must cover both acquisition and execution. A client obtained after expiry must never execute the queued operation; a timed-out executing connection must be discarded, not returned as healthy. Never automatically retry an uncertain write.

**Why:** pg's client-side `query_timeout` rejects the callback but does not itself send a PostgreSQL cancellation request. Racing a timeout against a pooled operation can therefore leave work running after its caller has abandoned it.

**How to apply:** use checked-out-client ownership for bounded background cache work, release unused late acquisitions, and destroy executing connections on failure. Preserve database lease/fencing checks because disconnecting does not prove that a write did not commit. This is not a reason to shorten financial transaction deadlines.