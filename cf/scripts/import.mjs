/**
 * Upload a dump produced by scripts/dump.mjs to a fresh deployment.
 *
 *   node scripts/import.mjs --url https://meteorpay-api.<sub>.workers.dev --token <IMPORT_TOKEN>
 *
 * The endpoint refuses to run once any user exists, so a retry cannot duplicate
 * balances.
 */
import { readFileSync } from "node:fs";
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
const file = resolve(args.file || join(cfRoot, ".data", "dump.json"));

if (!url || !token) {
  console.error("Usage: node scripts/import.mjs --url <worker-url> --token <IMPORT_TOKEN> [--file dump.json]");
  process.exit(1);
}

const payload = readFileSync(file, "utf8");
const response = await fetch(new URL("/__import", url), {
  method: "POST",
  headers: { "content-type": "application/json", "x-import-token": token },
  body: payload,
});

const text = await response.text();
console.log(`[import] ${response.status} ${text}`);
if (!response.ok) process.exit(1);
