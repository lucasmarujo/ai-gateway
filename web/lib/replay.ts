import type { EventBody, RunEvent, StepPayload, StepId } from "./events";

export const scenarios = {
  order: {
    label: "Rastrear pedido",
    prompt: "Onde está o pedido DEMO-2048 e qual é a próxima atualização?",
  },
  recovery: {
    label: "Simular erro 429",
    prompt: "Mostre como o gateway se recupera de um limite temporário.",
  },
} as const;

export type Scenario = keyof typeof scenarios;
export async function playReplay(scenario: Scenario, receive: (event: RunEvent) => void, signal: AbortSignal) {
  let sequence = 0;
  let timeMs = 0;
  const runId = crypto.randomUUID();
  const recovering = scenario === "recovery";
  const model = recovering ? "openai/gpt-oss-20b" : "openai/gpt-oss-120b";

  async function emit(body: EventBody, delay = 0) {
    signal.throwIfAborted();
    if (delay > 0) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, delay);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }

    signal.throwIfAborted();
    timeMs += delay;
    receive({ ...body, version: 1, runId, sequence: ++sequence, timeMs });
  }

  async function step(id: StepId, state: StepPayload["state"], detail: string, delay: number, fields = {}) {
    await emit({ type: "step", payload: { id, state, detail, ...fields } }, delay);
  }

  await emit({ type: "run_started", payload: { profile: recovering ? "fast" : "tools", policy: "router-v1" } });
  await step("admission", "active", "Validando sessão e orçamento", 100);
  await step("admission", "done", "Sessão, cota e orçamento validados", 104);
  await step("route", "done", recovering ? "Perfil de baixa latência" : "Perfil com ferramenta autorizada", 180, { model });
  await step("inference", "active", "Inferência inicial", 240, { model });

  if (recovering) {
    await step("inference", "error", "429 · limite temporário do provedor", 240);
    await step("retry", "active", "429 · nova tentativa no mesmo modelo", 380, { model });
  } else {
    await step("inference", "done", "Modelo solicitou uma ferramenta", 320, { model });
    await step("tool", "active", "lookup_demo_order", 200);
    await step("tool", "done", "lookup_demo_order", 230, { result: "Em rota de entrega" });
    await step("generation", "active", "Resposta com o resultado do catálogo", 240, { model });
  }

  const firstTextMs = timeMs + 76;
  const chunks = recovering
    ? ["O provedor respondeu com um erro 429. ", "O gateway iniciou uma nova tentativa antes de transmitir texto. ", "A segunda tentativa concluiu a resposta."]
    : ["O pedido DEMO-2048 está ", "em rota de entrega. ", "A previsão é hoje, das 14h às 18h. ", "A próxima atualização será a confirmação de entrega."];

  for (const chunk of chunks) await emit({ type: "delta", payload: { text: chunk } }, 76);
  await step(recovering ? "retry" : "generation", "done",
    recovering ? "429 · nova tentativa no mesmo modelo" : "Resposta recebida da Groq", 100, { model });
  await step("response", "done", "Stream concluído", 110);
  await emit({
    type: "run_finished",
    payload: {
      durationMs: timeMs,
      firstTextMs,
      attempts: 2,
      inputTokens: recovering ? null : 386,
      outputTokens: 62,
      costMicroUsd: recovering ? null : 96,
      usagePartial: recovering,
    },
  });
}
