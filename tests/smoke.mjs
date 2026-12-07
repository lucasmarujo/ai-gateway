import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const url = new URL(process.argv[2] ?? "http://localhost:3000");
const endpoint = new URL("/api/runs", url);
const headers = { Origin: url.origin, "Content-Type": "application/json", "X-Gateway-Request": "1" };
const body = (profile, content) => JSON.stringify({ profile, messages: [{ role: "user", content }] });

const forbidden = await fetch(endpoint, {
  method: "POST",
  headers: { ...headers, Origin: "https://example.invalid" },
  body: body("fast", "Olá"),
});
assert.equal(forbidden.status, 403);

for (const [profile, prompt, expected, requiredSteps] of [
  ["fast", "Responda brevemente: qual é a capital do Brasil?", "Brasília", []],
  ["tools", "Use a ferramenta para consultar o pedido DEMO-2048. Qual é o status atual?", "rota de entrega", ["tool"]],
  ["mcp", "Use a ferramenta para consultar o pedido DEMO-2048. Qual é o status atual?", "rota de entrega", ["mcp_discovery", "mcp_call"]],
  ["rag", "Meu pedido chegou danificado. Qual é o prazo para abrir um chamado?", "48 horas", ["embedding", "retrieval"]],
]) {
  const started = performance.now();
  const result = await fetch(endpoint, {
    method: "POST",
    headers,
    body: body(profile, prompt),
    signal: AbortSignal.timeout(28_000),
  });
  assert.equal(result.status, 200, await (result.ok ? Promise.resolve("") : result.text()));
  assert.match(result.headers.get("content-type"), /text\/event-stream/);
  assert.match(result.headers.get("set-cookie"), /HttpOnly.*SameSite=Strict/);
  const decoder = new TextDecoder();
  const reader = result.body.getReader();
  let buffer = "";
  let firstText;
  const events = [];
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const items = buffer.split("\n\n");
    buffer = items.pop();
    for (const item of items) {
      if (!item.startsWith("data: ")) continue;
      const event = JSON.parse(item.slice(6));
      events.push(event);
      if (event.type === "delta") firstText ??= Math.round(performance.now() - started);
    }
    if (done) break;
  }

  assert.deepEqual(events.map((event) => event.sequence), events.map((_, index) => index + 1));
  assert.equal(events.at(-1)?.type, "run_finished", JSON.stringify(events.at(-1)));
  const answer = events.filter((event) => event.type === "delta").map((event) => event.payload.text).join("");
  assert.match(answer.replace(/\s+/g, " "), new RegExp(expected, "i"));
  for (const step of requiredSteps) {
    assert.ok(events.some((event) => event.payload.id === step && event.payload.state === "done"), step);
  }
  if (profile === "tools" || profile === "mcp") {
    assert.equal(events.at(-1).payload.attempts, 2);
  }
  if (profile === "rag") {
    assert.ok(events.some((event) => event.type === "sources" && event.payload.items.some((item) => item.id === "S1")));
    assert.match(answer, /\[S1\]|【S1】/);
  }

  console.log(JSON.stringify({ profile, clientFirstTextMs: firstText, ...events.at(-1).payload }));
}
