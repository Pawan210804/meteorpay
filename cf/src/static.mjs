/**
 * Static asset routing.
 *
 * Mirrors what express.static did on Node:
 *   /            -> index.html
 *   /admin       -> admin/index.html   (extensions: ["html"])
 *   /css/x.css   -> css/x.css
 */
export async function serveStatic(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" },
    });
  }

  const path = url.pathname;
  const candidates = [];

  if (path === "/") {
    candidates.push("/index.html");
  } else if (path.endsWith("/")) {
    candidates.push(path + "index.html");
  } else {
    candidates.push(path);
    const last = path.slice(path.lastIndexOf("/") + 1);
    if (!last.includes(".")) {
      candidates.push(path + ".html");
      candidates.push(path + "/index.html");
    }
  }

  for (const candidate of candidates) {
    const assetUrl = new URL(candidate, url);
    const assetRequest = new Request(assetUrl.toString(), {
      method: "GET",
      headers: request.headers,
    });
    const response = await env.ASSETS.fetch(assetRequest);
    if (response.status !== 404) {
      if (request.method === "HEAD") {
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return response;
    }
  }

  return new Response("Not Found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
