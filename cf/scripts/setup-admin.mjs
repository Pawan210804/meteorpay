/**
 * Create or update a back-office account on a deployed Worker.
 *
 *   node scripts/setup-admin.mjs --url https://meteorpay-api.you.workers.dev \
 *        --token <IMPORT_TOKEN> --phone 9000000001 --password "a long secret" --name "Owner"
 *
 * Same rules as `npm run admin:create` on Node: 10-digit phone, password of at
 * least 10 characters, role admin/finance/support. Re-running with the same
 * phone simply resets that account's password and signs its sessions out.
 */
const args = process.argv.slice(2).reduce((acc, arg, index, all) => {
  if (arg.startsWith("--")) acc[arg.slice(2)] = all[index + 1];
  return acc;
}, {});

const url = (args.url || process.env.MP_URL || "").replace(/\/$/, "");
const token = args.token || process.env.IMPORT_TOKEN || "";
const phone = args.phone || "";
const password = args.password || process.env.ADMIN_PASSWORD || "";
const name = args.name || "Owner";
const role = args.role || "admin";

if (!url || !token || !phone || !password) {
  console.error(
    "Usage: node scripts/setup-admin.mjs --url <worker-url> --token <IMPORT_TOKEN> " +
      '--phone <10-digit> --password "<at least 10 characters>" [--name Owner] [--role admin]'
  );
  process.exit(1);
}

const response = await fetch(`${url}/__setup`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-import-token": token },
  body: JSON.stringify({ phone, password, name, role }),
});

const text = await response.text();
if (!response.ok) {
  console.error(`[setup] ${response.status} ${text}`);
  process.exit(1);
}

const result = JSON.parse(text);
console.log(
  result.updated
    ? `[setup] updated ${result.phone} (${result.role}); staff accounts now: ${result.staff}`
    : `[setup] created ${result.phone} (${result.role}); staff accounts now: ${result.staff}`
);
console.log(`[setup] sign in at ${url}/admin`);
