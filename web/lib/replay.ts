import type { EventBody, Profile, RunEvent, Source, StepPayload, StepId } from "./events";

export const scenarios = {
  order: {
    label: "Rastrear pedido",
    prompt: "Onde está o pedido DEMO-2048 e qual é a próxima atualização?",
    description: "Groq e ferramenta local",
    profile: "tools",
  },
  mcp: {
    label: "Consultar via MCP",
    prompt: "Consulte o pedido DEMO-2048 com a ferramenta do catálogo. Qual é o status?",
    description: "Descoberta e chamada remota",
    profile: "mcp",
  },
  rag: {
    label: "Buscar na base RAG",
    prompt: "Meu pedido chegou danificado. Qual é o prazo para abrir um chamado?",
    description: "Embeddings, Redis Search e fontes",
    profile: "rag",
  },
  recovery: {
    label: "Simular erro 429",
    prompt: "Mostre como o gateway se recupera de um limite temporário.",
    description: "Recuperação de falha do provedor",
    profile: "fast",
  },
} as const satisfies Record<string, { label: string; prompt: string; description: string; profile: Profile }>;

export type Scenario = keyof typeof scenarios;
export const scenarioIds = Object.keys(scenarios) as Scenario[];

const demoSources: Source[] = [
  {
    id: "S1",
    title: "Objeto avariado",
    excerpt: "Se o pedido chegar danificado, abra um chamado de avaria em até 48 horas após a entrega. Envie uma foto do produto e uma foto da embalagem.",
    score: 0.891,
  },
];
export async function playReplay(scenario: Scenario, receive: (event: RunEvent) => void, signal: AbortSignal) {
  let sequence = 0;
  let timeMs = 0;
  const runId = crypto.randomUUID();
  const recovering = scenario === "recovery";
  const { profile } = scenarios[scenario];
  const useRag = profile === "rag";
  const useMcp = profile === "mcp";
  const model = profile === "fast" ? "openai/gpt-oss-20b" : "openai/gpt-oss-120b";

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

  await emit({ type: "run_started", payload: { profile, policy: "router-v2" } });
  await step("admission", "active", "Validando sessão e orçamento", 100);
  await step("admission", "done", "Sessão, cota e orçamento validados", 104);
  await step("route", "done", scenarios[scenario].description, 180, { model });

  if (useRag) {
    const embedding = { model: "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2" };
    await step("embedding", "active", "Vetorizando a consulta", 180, embedding);
    await step("embedding", "done", "Vetor da consulta · 384 dimensões", 260, embedding);
    await step("retrieval", "active", "Buscando trechos por distância cosseno", 130);
    await emit({ type: "sources", payload: { items: demoSources } }, 150);
    await step("retrieval", "done", "Redis Search · busca vetorial", 70, { result: "1 fonte acima do limiar" });
  }

  await step("inference", "active", "Inferência inicial", 240, { model });

  if (recovering) {
    await step("inference", "error", "429 · limite temporário do provedor", 240);
    await step("retry", "active", "429 · nova tentativa no mesmo modelo", 380, { model });
  } else if (!useRag) {
    await step("inference", "done", "Modelo solicitou uma ferramenta", 320, { model });
    if (useMcp) {
      await step("mcp_discovery", "active", "Streamable HTTP", 150);
      await step("mcp_discovery", "done", "tools/list", 180, { result: "lookup_demo_order" });
      await step("mcp_call", "active", "tools/call · lookup_demo_order", 150);
      await step("mcp_call", "done", "tools/call · lookup_demo_order", 200, { result: "Em rota de entrega" });
    } else {
      await step("tool", "active", "lookup_demo_order", 200);
      await step("tool", "done", "lookup_demo_order", 230, { result: "Em rota de entrega" });
    }
    await step("generation", "active", "Resposta com o resultado do catálogo", 240, { model });
  }

  const firstTextMs = timeMs + 76;
  const chunks = recovering
    ? ["O provedor respondeu com um erro 429. ", "O gateway iniciou uma nova tentativa antes de transmitir texto. ", "A segunda tentativa concluiu a resposta."]
    : useRag
      ? ["Você tem até ", "48 horas após a entrega para abrir o chamado. ", "Envie fotos do produto e da embalagem [S1]."]
    : ["O pedido DEMO-2048 está ", "em rota de entrega. ", "A previsão é hoje, das 14h às 18h. ", "A próxima atualização será a confirmação de entrega."];

  for (const chunk of chunks) await emit({ type: "delta", payload: { text: chunk } }, 76);
  await step(recovering ? "retry" : useRag ? "inference" : "generation", "done",
    recovering ? "429 · nova tentativa no mesmo modelo" : "Resposta recebida da Groq", 100, { model });
  await step("response", "done", "Stream concluído", 110);
  await emit({
    type: "run_finished",
    payload: {
      durationMs: timeMs,
      firstTextMs,
      attempts: useRag ? 1 : 2,
      inputTokens: recovering ? null : 386,
      outputTokens: 62,
      costMicroUsd: recovering ? null : 96,
      usagePartial: recovering,
    },
  });
}
