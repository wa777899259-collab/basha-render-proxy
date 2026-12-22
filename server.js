import http from "node:http";

const PORT = Number(process.env.PORT || 3000);
const BASHA_BASE_URL = (process.env.BASHA_BASE_URL || "https://basha.cc").replace(/\/+$/, "");
const BASHA_TOKEN = (process.env.BASHA_TOKEN || "").trim();
const PROXY_SECRET = (process.env.PROXY_SECRET || "").trim();

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function isAuthorized(req) {
  if (!PROXY_SECRET) return true;
  const auth = req.headers["authorization"] || "";
  const headerKey = req.headers["x-proxy-key"] || "";
  return auth === `Bearer ${PROXY_SECRET}` || headerKey === PROXY_SECRET;
}

async function forwardToBasha(upstreamPath, searchParams) {
  if (!BASHA_TOKEN) {
    return { status: 500, body: { error: "BASHA_TOKEN is missing on Render" } };
  }

  const url = new URL(`${BASHA_BASE_URL}${upstreamPath}`);
  for (const [k, v] of searchParams.entries()) {
    url.searchParams.set(k, v);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${BASHA_TOKEN}`,
        "X-Api-Key": BASHA_TOKEN,
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (Linux; Android 14) BashaProxy/1.0",
      },
    });

    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 1000) };
    }

    return { status: response.status, body: data };
  } catch (err) {
    return {
      status: 502,
      body: { error: "Upstream fetch failed", detail: String(err?.message || err) },
    };
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && reqUrl.pathname === "/health") {
    return sendJson(res, 200, { ok: true, service: "basha-render-proxy" });
  }

  if (!isAuthorized(req)) {
    return sendJson(res, 401, { error: "Unauthorized" });
  }

  if (req.method === "GET" && reqUrl.pathname === "/numbers") {
    const result = await forwardToBasha("/api/legacy/numbers", reqUrl.searchParams);
    return sendJson(res, result.status, result.body);
  }

  if (req.method === "GET" && reqUrl.pathname === "/recent-sms") {
    const result = await forwardToBasha("/api/legacy/recent-sms", reqUrl.searchParams);
    return sendJson(res, result.status, result.body);
  }

  return sendJson(res, 404, { error: "Not found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Basha Render proxy listening on :${PORT}`);
});

