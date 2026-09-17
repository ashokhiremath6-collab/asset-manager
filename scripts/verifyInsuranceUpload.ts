// Explicit development-only round-trip check. Never use a production URL.
import fs from "node:fs";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db, pool } from "../server/db";
import { hashPassword } from "../server/auth";
import { users, tenants, tenantMembers, insurancePolicies, insurancePolicyDocuments, sessions } from "../shared/schema";
import { withBankCashTenantDbContext } from "../server/tenantContext";

async function main() {
  const path = process.argv[2];
  if (!path || !process.env.REPLIT_DEV_DOMAIN) throw new Error("Supply a test PDF and run in the development workspace.");
  const bytes = fs.readFileSync(path);
  const name = `insurance-upload-check-${crypto.randomUUID()}`;
  const password = crypto.randomUUID();
  let userId = "", tenantId = "", policyId = "", sid = "";
  const origin = `https://${process.env.REPLIT_DEV_DOMAIN}`;
  try {
    const [user] = await db.insert(users).values({ username: name, password: await hashPassword(password) }).returning();
    userId = user.id;
    const [tenant] = await db.insert(tenants).values({ name, slug: name }).returning();
    tenantId = tenant.id;
    await db.insert(tenantMembers).values({ tenantId, userId, role: "owner", status: "active" });
    const [policy] = await db.insert(insurancePolicies).values({ tenantId, userId, policyName: "Temporary upload check", policyNumber: name }).returning();
    policyId = policy.id;
    const login = await fetch(`${origin}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: name, password }) });
    assert.equal(login.status, 200, "Test login");
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie, "Test session cookie");
    sid = decodeURIComponent(cookie.slice(cookie.indexOf("=") + 1)).replace(/^s:/, "").split(".")[0];
    const form = new FormData();
    form.append("document", new Blob([bytes], { type: "application/pdf" }), "test-policy.pdf");
    const upload = await fetch(`${origin}/api/insurance-policies/${policyId}/document`, { method: "PUT", headers: { Cookie: cookie }, body: form });
    console.log("Upload status:", upload.status);
    if (!upload.ok) throw new Error((await upload.text()).slice(0, 200));
    const download = await fetch(`${origin}/api/insurance-policies/${policyId}/document`, { headers: { Cookie: cookie } });
    assert.equal(download.status, 200);
    const returned = Buffer.from(await download.arrayBuffer());
    assert.equal(crypto.createHash("sha256").update(returned).digest("hex"), crypto.createHash("sha256").update(bytes).digest("hex"));
    console.log("Verified byte-identical PDF upload and download:", bytes.length, "bytes");
  } finally {
    if (userId && tenantId) await withBankCashTenantDbContext(userId, tenantId, tx => tx.delete(insurancePolicyDocuments).where(eq(insurancePolicyDocuments.tenantId, tenantId)));
    if (policyId) await db.delete(insurancePolicies).where(eq(insurancePolicies.id, policyId));
    if (tenantId) {
      await db.delete(tenantMembers).where(eq(tenantMembers.tenantId, tenantId));
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    if (sid) await db.delete(sessions).where(eq(sessions.sid, sid));
    if (userId) await db.delete(users).where(eq(users.id, userId));
    await pool.end();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });