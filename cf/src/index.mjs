// Must stay first: config.js reads its values at module scope.
import "./env.mjs";
import { AppServer } from "./do.mjs";
import { serveStatic } from "./static.mjs";

export { AppServer };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    const isApi = path === "/api" || path.startsWith("/api/");
    const isInternal = path.startsWith("/__");

    if (isApi || isInternal) {
      const stub = env.APP.get(env.APP.idFromName("main"));
      return stub.fetch(request);
    }

    return serveStatic(request, env, url);
  },

  async scheduled(controller, env, ctx) {
    // Same job the Node server runs on a timer; auto-settlement is off unless
    // an admin configures auto_settle_seconds.
    const stub = env.APP.get(env.APP.idFromName("main"));
    ctx.waitUntil(
      stub
        .fetch("https://meteorpay.internal/__settle", {
          method: "POST",
          headers: { "x-mp-cron": env.CRON_TOKEN || "" },
        })
        .catch((err) => console.warn("[cf] scheduled failed", err.message))
    );
  },
};
