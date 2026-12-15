/**
 * Download a backup of the live Worker database.
 *
 *   node scripts/export.mjs --url https://meteorpay-api.<sub>.workers.dev --token <IMPORT_TOKEN>
 *
 * The file has the same shape as scripts/dump.mjs, so it can be restored into a
 * fresh deployment with scripts/import.mjs (which only accepts an empty one).
 */
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cfRoot = resolve(here, "..");

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, index, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[index + 1]]);
    return pairs;
  }, [])
);

const url = args.url || process.env.MP_URL;
const token = args.token || process.env.IMPORT_TOKEN;
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = resolve(args.file || join(cfRoot, ".data", `backup-${stamp}.json`));

if (!url || !token) {
  console.error("Usage: node scripts/export.mjs --url <worker-url> --token <IMPORT_TOKEN> [--file backup.json]");
  process.exit(1);
}

const response = await fetch(new URL("/__export", url), {
  headers: { "x-import-token": token },
});
const text = await response.text();
if (!response.ok) {
  console.error(`[export] ${response.status} ${text}`);
  process.exit(1);
}

// Fail loudly rather than save an error page as a "backup".
const payload = JSON.parse(text);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, text);
console.log(
  `[export] ${payload.rows} rows -> ${file} (${(statSync(file).size / 1024).toFixed(1)} KB)`
);
