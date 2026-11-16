---
name: Broker cash accounting
description: User-approved separation of brokerage cash, investment trades and bank transfers.
---

Stock sale proceeds stay in the entity's brokerage account until an actual bank transfer. Purchases use that brokerage balance; bank funding is a separate transfer. Broker balances form a separate asset line, not stock holdings or Bank Cash.

**Why:** The user explained that Kotak Securities holds sale proceeds and prefunded cash separately from each entity's banks. Crediting a bank automatically on sale would misstate where the cash resides.

**How to apply:** Preserve each entity's trading account code and signed balance (CR positive, DR negative). User supplied 2026-11-16 as the opening-balance date; the implementation treats trades through that date as already included. Make that boundary explicit during opening review rather than replaying historical trades against the supplied balances. A broker/bank transfer changes both accounts, not total wealth; bank evidence already containing the transfer must not be posted twice.
