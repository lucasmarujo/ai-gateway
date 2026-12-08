export type Profile = "fast" | "tools" | "mcp" | "rag";
export type ResponseStyle = "precise" | "balanced" | "creative";
export type StepId = "admission" | "route" | "inference" | "retry" | "tool" | "mcp_discovery" |
  "mcp_call" | "embedding" | "retrieval" | "generation" | "response";
export type StepState = "active" | "done" | "error";
export type ChatMessage = { role: "user" | "assistant"; content: string };
export type Source = { id: string; title: string; excerpt: string; score: number };
export type TraceData = Record<string, string | number | boolean | null>;

export type StepPayload = {
  id: StepId;
  state: StepState;
  detail: string;
  measuredMs?: number;
  model?: string;
  result?: string;
  input?: TraceData;
  output?: TraceData;
};

export type Metrics = {
  durationMs: number;
  firstTextMs: number | null;
  attempts: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costMicroUsd: number | null;
  usagePartial: boolean;
};

type Envelope = { version: 1; runId: string; sequence: number; timeMs: number };
export type EventBody =
  | { type: "run_started"; payload: { profile: Profile; policy: string } }
  | { type: "step"; payload: StepPayload }
  | { type: "delta"; payload: { text: string } }
  | { type: "sources"; payload: { items: Source[] } }
  | { type: "run_finished"; payload: Metrics }
  | { type: "run_error"; payload: { code: string } };

export type RunEvent = Envelope & EventBody;

export type Stage = StepPayload & { startedAt: number; durationMs: number | null };
export type TraceMark = {
  sequence: number;
  timeMs: number;
  operation: StepId | "request";
  state: StepState;
  detail: string;
};
export type Trace = {
  runId: string;
  lastSequence: number;
  policy: string;
  profile: Profile | null;
  stages: Stage[];
  marks: TraceMark[];
  sources: Source[];
  answer: string;
  metrics: Metrics | null;
  error: string | null;
};

export function emptyTrace(): Trace {
  return { runId: "", lastSequence: 0, policy: "", profile: null, stages: [], marks: [], sources: [], answer: "", metrics: null, error: null };
}

export function applyEvent(trace: Trace, event: RunEvent): Trace {
  if (trace.error || trace.metrics || event.sequence !== trace.lastSequence + 1 ||
      (!trace.runId && event.type !== "run_started") ||
      (trace.runId && (trace.runId !== event.runId || event.type === "run_started"))) {
    return { ...trace, error: "invalid_stream", metrics: null };
  }

  const next = { ...trace, runId: event.runId, lastSequence: event.sequence };
  function mark(operation: TraceMark["operation"], state: StepState, detail: string) {
    return [...trace.marks, { sequence: event.sequence, timeMs: event.timeMs, operation, state, detail }];
  }

  switch (event.type) {
    case "run_started":
      return { ...next, policy: event.payload.policy, profile: event.payload.profile,
        marks: mark("request", "active", "Mensagem recebida") };
    case "step": {
      const previous = trace.stages.find((stage) => stage.id === event.payload.id);
      const stage = {
        ...previous,
        ...event.payload,
        startedAt: previous?.startedAt ?? event.timeMs,
        durationMs: event.payload.state === "active" ? null : event.payload.measuredMs ??
          event.timeMs - (previous?.startedAt ?? event.timeMs),
      };
      const stages = previous ? trace.stages.map((item) => item.id === stage.id ? stage : item) : [...trace.stages, stage];
      return { ...next, stages, marks: mark(event.payload.id, event.payload.state, event.payload.detail) };
    }
    case "delta":
      return { ...next, answer: trace.answer + event.payload.text,
        marks: trace.answer ? trace.marks : mark("response", "active", "Primeiro trecho enviado ao chat") };
    case "sources":
      return { ...next, sources: event.payload.items };
    case "run_finished":
      return { ...next, metrics: event.payload };
    case "run_error":
      return { ...next, error: event.payload.code, marks: mark("response", "error", "Erro enviado ao chat") };
    default:
      return { ...next, error: "invalid_stream" };
  }
}

export async function readRunStream(stream: ReadableStream<Uint8Array>, receive: (event: RunEvent) => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffered = "";
  let normalEnd = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffered += decoder.decode(value, { stream: !done });
      let boundary = buffered.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (frame.startsWith("data: ")) {
          const event: RunEvent = JSON.parse(frame.slice(6));
          if (event?.version !== 1 || typeof event.runId !== "string" || !Number.isInteger(event.sequence) ||
              !Number.isFinite(event.timeMs) || typeof event.type !== "string" || !event.payload) {
            throw new Error("invalid_stream");
          }

          receive(event);
        }
        boundary = buffered.indexOf("\n\n");
      }

      if (buffered.length > 64 * 1024 || (done && buffered.trim())) throw new Error("invalid_stream");
      if (done) {
        normalEnd = true;
        return;
      }
    }
  } finally {
    if (!normalEnd) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
