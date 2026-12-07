import { expect, test } from "@playwright/test";
import { applyEvent, emptyTrace, readRunStream, type RunEvent } from "../lib/events";

test("SSE preserves fragmented UTF-8 and matches the current execution", async () => {
  const base = { version: 1, runId: "run", timeMs: 10 } as const;
  const events: RunEvent[] = [
    { ...base, sequence: 1, type: "run_started", payload: { profile: "fast", policy: "router-v1" } },
    { ...base, sequence: 2, type: "delta", payload: { text: "Próxima atualização 🚚" } },
  ];
  const bytes = new TextEncoder().encode(events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });

  let trace = emptyTrace();
  await readRunStream(stream, (event) => { trace = applyEvent(trace, event); });
  expect(trace.answer).toBe("Próxima atualização 🚚");

  const foreign = { ...events[1], runId: "another-run", sequence: 3 };
  expect(applyEvent(trace, foreign).error).toBe("invalid_stream");
});
