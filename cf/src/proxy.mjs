/**
 * X Pay branded origin: proxies every request to the live Worker so the same
 * app, API, admin panel, landing page and APK work at https://xpay.ppt-delhi.workers.dev
 * without moving the Durable Object database or breaking existing APK installs.
 */
const UPSTREAM = "https://meteorpay-api.ppt-delhi.workers.dev";

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, UPSTREAM);
    const headers = new Headers(request.headers);
    const clientIp = request.headers.get("cf-connecting-ip");
    if (clientIp) {
      headers.set("x-forwarded-for", clientIp);
      headers.set("x-real-ip", clientIp);
    }
    headers.delete("host");

    const init = {
      method: request.method,
      headers,
      redirect: "manual",
    };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
    return fetch(new Request(target, init));
  },
};
