#!/usr/bin/env node
"use strict";
/**
 * Keeps the X Pay stack alive on a workstation or small VM.
 *
 *   1. runs meteorpay-api (node src/server.js) and restarts it if it dies or
 *      stops answering /api/health;
 *   2. runs a cloudflared quick tunnel in front of it;
 *   3. when the tunnel hostname changes, rewrites meteorpay-web/_redirects,
 *      rebuilds dist/ and redeploys meteorpay.netlify.app.
 *
 * Usage:
 *   node deploy/supervise.js              # foreground, Ctrl+C stops everything
 *   pm2 start deploy/supervise.js --name xpay
 *
 * Env knobs:
 *   PORT=4000                  API port
 *   API_HOST=0.0.0.0           API bind address
 *   SUPERVISE_DEPLOY=0         disable the Netlify redeploy step
 *   SUPERVISE_HEALTH_MS=15000  health probe interval
 *   NETLIFY_SITE_URL=https://meteorpay.netlify.app
 *   CLOUDFLARED=path           override the cloudflared binary
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const API_DIR = path.join(ROOT, "meteorpay-api");
const LOG_DIR = path.join(__dirname, "logs");
const PORT = Number(process.env.PORT || 4000);
const HEALTH_MS = Number(process.env.SUPERVISE_HEALTH_MS || 15000);
const DEPLOY_ENABLED = process.env.SUPERVISE_DEPLOY !== "0";
const SITE_URL = (process.env.NETLIFY_SITE_URL || "https://meteorpay.netlify.app").replace(/\/+$/, "");
const REDIRECTS = path.join(ROOT, "meteorpay-web", "_redirects");

fs.mkdirSync(LOG_DIR, { recursive: true });

const startedAt = new Date().toISOString();
const state = {
  startedAt,
  api: { pid: null, restarts: 0 },
  tunnel: { pid: null, restarts: 0, url: null },
  deploy: { at: null, ok: null, url: null, error: null },
};

/* ---------------- logging ---------------- */

function stamp() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

function log(scope, line) {
  for (const raw of String(line).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const out = `${stamp()} [${scope}] ${raw}`;
    console.log(out);
    try {
      fs.appendFileSync(path.join(LOG_DIR, "supervise.log"), out + "\n");
    } catch (e) {
      /* disk full / locked: keep the console going */
    }
  }
}

function writeState() {
  try {
    fs.writeFileSync(path.join(LOG_DIR, "status.json"), JSON.stringify(state, null, 2));
  } catch (e) {
    /* non fatal */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- binaries ---------------- */

function resolveBinary(name, candidates) {
  if (process.env[name.toUpperCase()]) return process.env[name.toUpperCase()];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return name; // rely on PATH
}

const NODE = process.execPath;
const CLOUDFLARED = resolveBinary("cloudflared", [
  "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
  "C:\\Program Files\\cloudflared\\cloudflared.exe",
  "/usr/local/bin/cloudflared",
  "/usr/bin/cloudflared",
]);

function netlifyCommand() {
  if (process.platform !== "win32") return { cmd: "netlify", shell: false };
  const npmDir = path.join(process.env.APPDATA || "", "npm");
  const cmd = path.join(npmDir, "netlify.cmd");
  return fs.existsSync(cmd) ? { cmd, shell: true } : { cmd: "netlify.cmd", shell: true };
}

/* ---------------- API process ---------------- */

let apiChild = null;
let apiStopping = false;
let apiHealthFails = 0;
let apiBackoff = 1000;

function startApi() {
  apiStopping = false;
  log("api", `starting on ${process.env.API_HOST || "0.0.0.0"}:${PORT}`);
  apiChild = spawn(NODE, ["src/server.js"], {
    cwd: API_DIR,
    env: { ...process.env, PORT: String(PORT), HOST: process.env.API_HOST || "0.0.0.0" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  state.api.pid = apiChild.pid;
  writeState();

  apiChild.stdout.on("data", (d) => log("api", d));
  apiChild.stderr.on("data", (d) => log("api", d));

  apiChild.on("exit", (code, signal) => {
    state.api.pid = null;
    writeState();
    if (apiStopping) return;
    state.api.restarts += 1;
    log("api", `exited (code=${code} signal=${signal}); restarting in ${apiBackoff}ms`);
    setTimeout(startApi, apiBackoff);
    apiBackoff = Math.min(apiBackoff * 2, 30000);
  });
}

function stopApi() {
  if (!apiChild || apiChild.exitCode !== null) return;
  apiStopping = true;
  log("api", `stopping pid ${apiChild.pid}`);
  try {
    apiChild.kill();
  } catch (e) {
    /* already gone */
  }
}

async function checkApiHealth() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.service === "meteorpay-api") {
      apiHealthFails = 0;
      apiBackoff = 1000;
      return true;
    }
  } catch (e) {
    /* down or still booting */
  } finally {
    clearTimeout(timer);
  }
  apiHealthFails += 1;
  // Two misses in a row: the process is up but wedged.
  if (apiHealthFails >= 2) {
    log("api", `health check failed ${apiHealthFails}x; cycling the process`);
    apiHealthFails = 0;
    stopApi();
    setTimeout(startApi, 1500);
  }
  return false;
}

/* ---------------- tunnel ---------------- */

let tunnelChild = null;
let tunnelStopping = false;
let tunnelBackoff = 2000;
let tunnelHealthFails = 0;
let recycling = false;
let tunnelStartedAt = 0;
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi;

function startTunnel() {
  tunnelStopping = false;
  tunnelStartedAt = Date.now();
  tunnelHealthFails = 0;
  log("tunnel", `starting ${CLOUDFLARED} -> http://127.0.0.1:${PORT}`);
  tunnelChild = spawn(
    CLOUDFLARED,
    ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${PORT}`],
    { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  state.tunnel.pid = tunnelChild.pid;
  writeState();

  const scan = (chunk) => {
    const text = String(chunk);
    log("tunnel", text);
    const found = text.match(URL_RE);
    if (found) onTunnelUrl(found[found.length - 1]);
    // Cloudflare invalidates quick tunnels after a while. cloudflared keeps
    // retrying forever, so recycle the process to get a fresh hostname.
    if (Date.now() - tunnelStartedAt > 30000 && /Tunnel not found|Unauthorized/i.test(text)) {
      recycleTunnel("Cloudflare rejected the tunnel");
    }
  };
  tunnelChild.stdout.on("data", scan);
  tunnelChild.stderr.on("data", scan);

  tunnelChild.on("exit", (code, signal) => {
    state.tunnel.pid = null;
    writeState();
    if (tunnelStopping || recycling) return;
    state.tunnel.restarts += 1;
    log("tunnel", `exited (code=${code} signal=${signal}); restarting in ${tunnelBackoff}ms`);
    setTimeout(startTunnel, tunnelBackoff);
    tunnelBackoff = Math.min(tunnelBackoff * 2, 30000);
  });
}

function stopTunnel() {
  tunnelStopping = true;
  if (!tunnelChild || tunnelChild.exitCode !== null) return;
  try {
    tunnelChild.kill();
  } catch (e) {
    /* already gone */
  }
}

function recycleTunnel(reason) {
  if (recycling || shuttingDown) return;
  recycling = true;
  log("tunnel", `recycling (${reason})`);
  state.tunnel.url = null;
  writeState();
  stopTunnel();
  setTimeout(() => {
    recycling = false;
    startTunnel();
  }, 2000);
}

async function probeTunnel(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${url}/api/health`, { cache: "no-store", signal: controller.signal });
    const json = await res.json().catch(() => null);
    return Boolean(res.ok && json && json.service === "meteorpay-api");
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// A quick tunnel can be announced and then rejected, and Cloudflare's edge can
// take a minute to route the new hostname. Do not point Netlify at a hostname
// until it actually answers.
async function waitForTunnel(url) {
  for (let attempt = 0; attempt < 36; attempt++) {
    if (state.tunnel.url !== url) return false;
    if (await probeTunnel(url)) return true;
    await sleep(5000);
  }
  return false;
}

async function checkTunnelHealth() {
  const url = state.tunnel.url;
  if (!url || !tunnelChild || tunnelChild.exitCode !== null) return;
  // Give a fresh tunnel a couple of minutes before judging it.
  if (Date.now() - tunnelStartedAt < 120000) return;
  if (await probeTunnel(url)) {
    tunnelHealthFails = 0;
    return;
  }
  tunnelHealthFails += 1;
  log("tunnel", `public health probe failed (${tunnelHealthFails}/2)`);
  if (tunnelHealthFails >= 2) recycleTunnel("public health probe failed");
}

function currentProxyOrigin() {
  try {
    const line = fs
      .readFileSync(REDIRECTS, "utf8")
      .split(/\r?\n/)
      .find((l) => l.trim().startsWith("/api/"));
    if (!line) return null;
    const m = line.match(/https?:\/\/[^\s/]+/);
    return m ? m[0] : null;
  } catch (e) {
    return null;
  }
}

/* ---------------- redeploy ---------------- */

let deployQueue = null;
let deploying = false;
let lastDeployAt = 0;

function onTunnelUrl(url) {
  if (state.tunnel.url === url) return;
  state.tunnel.url = url;
  tunnelBackoff = 2000;
  tunnelHealthFails = 0;
  writeState();
  log("tunnel", `public url ${url}`);
  if (!DEPLOY_ENABLED) return;
  if (currentProxyOrigin() === url) {
    log("deploy", "proxy already points at this tunnel; nothing to do");
    return;
  }
  waitForTunnel(url).then((healthy) => {
    if (!healthy) {
      log("deploy", `tunnel ${url} never answered; not redeploying`);
      return;
    }
    if (state.tunnel.url === url) scheduleDeploy(url);
  });
}

function scheduleDeploy(url) {
  deployQueue = url;
  if (deploying) return;
  deploying = true;
  (async () => {
    while (deployQueue) {
      const target = deployQueue;
      deployQueue = null;
      // Quick tunnels flap during restarts. Wait for the URL to settle.
      const sinceLast = Date.now() - lastDeployAt;
      await sleep(Math.max(5000, 60000 - sinceLast));
      if (state.tunnel.url !== target) {
        log("deploy", `tunnel changed to ${state.tunnel.url}; skipping ${target}`);
        continue;
      }
      await runDeploy(target).catch((e) => log("deploy", `failed: ${e.message}`));
    }
    deploying = false;
  })();
}

function run(cmd, args, opts) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", (e) => resolve({ code: -1, out: e.message }));
    child.on("exit", (code) => resolve({ code: code === null ? -1 : code, out }));
  });
}

async function deployOnce(url) {
  const setOrigin = await run(NODE, ["deploy/set-api-origin.js", url], { cwd: ROOT });
  if (setOrigin.code !== 0) return { ok: false, error: "set-api-origin: " + setOrigin.out.trim() };

  const build = await run(NODE, ["deploy/build-netlify.js"], { cwd: ROOT });
  if (build.code !== 0) return { ok: false, error: "build-netlify: " + build.out.trim() };

  const nl = netlifyCommand();
  const deploy = await run(nl.cmd, ["deploy", "--prod", "--dir=dist"], { cwd: ROOT, shell: nl.shell });
  const ok = deploy.code === 0 && /Deployed|Website URL|Production URL/i.test(deploy.out);
  return { ok, error: ok ? null : deploy.out.trim().slice(-800), out: deploy.out };
}

async function verifyLive() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${SITE_URL}/api/health`, { cache: "no-store", signal: controller.signal });
    const json = await res.json().catch(() => null);
    return Boolean(res.ok && json && json.service === "meteorpay-api");
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function runDeploy(url) {
  lastDeployAt = Date.now();
  log("deploy", `pointing ${SITE_URL} at ${url}`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await deployOnce(url);
    if (result.ok) {
      log("deploy", `deployed (attempt ${attempt})`);
      // Netlify can take a moment to publish the new _redirects.
      let live = false;
      for (let i = 0; i < 6 && !live; i++) {
        await sleep(5000);
        live = await verifyLive();
      }
      state.deploy = { at: new Date().toISOString(), ok: live, url, error: live ? null : "proxy not serving the API yet" };
      writeState();
      log("deploy", live ? `${SITE_URL}/api/health OK` : `warning: ${SITE_URL}/api/health not reachable yet`);
      return;
    }
    log("deploy", `attempt ${attempt} failed: ${result.error}`);
    if (attempt < 3) await sleep(10000);
    state.deploy = { at: new Date().toISOString(), ok: false, url, error: result.error };
    writeState();
  }
}

/* ---------------- shutdown ---------------- */

let shuttingDown = false;
function shutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  log("supervise", `shutting down (${reason})`);
  state.stoppedAt = new Date().toISOString();
  writeState();
  stopTunnel();
  stopApi();
  setTimeout(() => process.exit(0), 800);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

/* ---------------- boot ---------------- */

log("supervise", `pid ${process.pid} · node ${process.version} · ${process.platform}`);
const bootOrigin = currentProxyOrigin();
if (bootOrigin) log("deploy", `current proxy origin ${bootOrigin}`);

startApi();
setTimeout(() => {
  startTunnel();
}, 1500);

/* ---------------- loops ---------------- */

setInterval(() => {
  checkApiHealth().catch((e) => log("api", `health error: ${e.message}`));
}, HEALTH_MS);

// Quick tunnels can be reaped by Cloudflare while the process stays connected.
setInterval(() => {
  checkTunnelHealth().catch((e) => log("tunnel", `probe error: ${e.message}`));
}, 45000);

setInterval(writeState, 5000);

checkApiHealth().catch(() => {});
