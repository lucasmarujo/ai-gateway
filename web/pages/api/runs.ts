import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { isIP } from "node:net";
import type { NextApiRequest, NextApiResponse } from "next";

const MAX_BYTES = 48 * 1024;
const SESSION_SECONDS = 60 * 60 * 12;

export const config = { api: { bodyParser: false, responseLimit: false } };

class InvalidRequest extends Error {
  constructor(readonly status: number) { super("invalid_request"); }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "no-store, no-transform");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const backend = process.env.GATEWAY_INTERNAL_URL;
  const serviceToken = process.env.GATEWAY_INTERNAL_TOKEN;
  const sessionKey = process.env.GATEWAY_SESSION_KEY;
  const origin = process.env.APP_ORIGIN;
  if (process.env.LIVE_ENABLED !== "1" || !backend || !origin || !serviceToken || serviceToken.length < 32 ||
      !sessionKey || sessionKey.length < 32) {
    return res.status(503).json({ error: "live_disabled" });
  }

  if (req.headers.origin !== origin || req.headers["x-gateway-request"] !== "1") {
    return res.status(403).json({ error: "origin_denied" });
  }

  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    return res.status(415).json({ error: "invalid_request" });
  }

  const abort = new AbortController();
  res.once("close", () => abort.abort());
  const timer = setTimeout(() => {
    abort.abort();
    if (!req.complete) req.destroy();
  }, 24_000);

  try {
    const body = await readBody(req);
    const { profile, messages, style } = body;
    if (!Array.isArray(messages) || messages.length > 7 ||
        (profile !== "fast" && profile !== "tools" && profile !== "mcp" && profile !== "rag") ||
        (style !== undefined && style !== "precise" && style !== "balanced" && style !== "creative")) {
      throw new InvalidRequest(400);
    }

    const session = getSession(req, res, sessionKey, origin.startsWith("https://"));
    const forwarded = req.headers["x-real-ip"];
    const ip = process.env.TRUST_REAL_IP === "1" && typeof forwarded === "string" && isIP(forwarded)
      ? forwarded : req.socket.remoteAddress ?? "anonymous";

    const upstream = await fetch(new URL("/internal/runs", backend), {
      method: "POST",
      headers: { Authorization: "Bearer " + serviceToken, "Content-Type": "application/json" },
      body: JSON.stringify({ profile, messages, style, session, origin: sign(sessionKey, "origin:" + ip) }),
      signal: abort.signal,
      redirect: "error",
    });

    if (!upstream.ok) {
      const allowed = [400, 413, 429, 503];
      if (!allowed.includes(upstream.status)) {
        await upstream.body?.cancel();
        return res.status(502).json({ error: "gateway_unavailable" });
      }

      const { error } = await upstream.json() as { error: string };
      const errors = ["invalid_request", "rate_limit", "budget_limit", "concurrency_limit", "admission_unavailable"];
      return res.status(upstream.status).json({ error: errors.includes(error) ? error : "gateway_unavailable" });
    }

    if (!upstream.body || !upstream.headers.get("content-type")?.startsWith("text/event-stream")) {
      await upstream.body?.cancel();
      return res.status(502).json({ error: "gateway_unavailable" });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(value)) await once(res, "drain", { signal: abort.signal });
      }
      res.end();
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) {
      res.end();
      return;
    }

    if (error instanceof InvalidRequest) return res.status(error.status).json({ error: "invalid_request" });
    return res.status(502).json({ error: "gateway_unavailable" });
  } finally {
    clearTimeout(timer);
  }
}

async function readBody(req: NextApiRequest) {
  if (Number(req.headers["content-length"]) > MAX_BYTES) throw new InvalidRequest(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new InvalidRequest(413);
    chunks.push(chunk);
  }

  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof body !== "object" || body === null) throw new InvalidRequest(400);
    return body as { profile: unknown; messages: unknown; style?: unknown };
  } catch {
    throw new InvalidRequest(400);
  }
}

function getSession(req: NextApiRequest, res: NextApiResponse, key: string, secure: boolean) {
  const now = Math.floor(Date.now() / 1000);
  const value = req.cookies.gateway_session;
  if (value && /^[a-f0-9]{64}\.\d{10}\.[a-f0-9]{64}$/.test(value)) {
    const [id, expiry, signed] = value.split(".");
    if (Number(expiry) >= now && timingSafeEqual(Buffer.from(signed, "hex"), Buffer.from(sign(key, id + "." + expiry), "hex"))) {
      return id;
    }
  }

  const id = randomBytes(32).toString("hex");
  const payload = id + "." + (now + SESSION_SECONDS);
  res.setHeader("Set-Cookie", "gateway_session=" + payload + "." + sign(key, payload) +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_SECONDS + (secure ? "; Secure" : ""));
  return id;
}

function sign(key: string, message: string) {
  return createHmac("sha256", key).update(message).digest("hex");
}
