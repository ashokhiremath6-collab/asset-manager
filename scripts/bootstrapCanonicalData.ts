import { bootstrapCanonicalData } from "../server/canonical-bootstrap";

async function main() {
  const result = await bootstrapCanonicalData();

  console.log(`[canonical-bootstrap] completed ${JSON.stringify(result)}`);
}

main().catch((error) => {
  console.error("[canonical-bootstrap] failed", error);
  process.exitCode = 1;
});