import { Pool } from "pg";
import { DOCUMENT_READINESS_SQL, documentReadiness, type DocumentCatalogRow } from "../server/document-readiness";

// No schema changes, test records, credentials, document data or tenant data.
// Publishing checks the build database; the authenticated runtime endpoint
// must separately check the actual deployed database after publishing.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5_000, query_timeout: 5_000, max: 1,
});
try {
  if (!process.env.DATABASE_URL) throw new Error("Database configuration is required for the document release check");
  const result = await pool.query<DocumentCatalogRow>(DOCUMENT_READINESS_SQL);
  const report = documentReadiness(result.rows);
  console.log(JSON.stringify(report));
  if (!report.ready) process.exitCode = 1;
} catch {
  console.error("Document release check could not verify database protections. Release blocked; no permissions or data were changed.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
