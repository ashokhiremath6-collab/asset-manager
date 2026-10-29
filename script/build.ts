import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { copyFile, rm, readFile } from "fs/promises";
import { execFileSync } from "node:child_process";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  // Must be bundled: as a runtime require() the CJS/ESM default-export interop
  // breaks ("SX.default is not a constructor") and prod crashes on boot.
  "yahoo-finance2",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  // Read-only release gate, never schema or permission repair at build time.
  execFileSync(process.execPath, ["--import", "tsx", "scripts/checkDocumentReadiness.ts"], { stdio: "inherit" });
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    sourcemap: "linked",
    external: externals,
    logLevel: "info",
  });
  await copyFile(
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    "dist/pdf.worker.mjs",
  );

}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
