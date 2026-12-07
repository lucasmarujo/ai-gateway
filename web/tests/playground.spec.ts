import { expect, test } from "@playwright/test";

test("replay shows the tool, model and response with accessible details", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Rastrear pedido/ }).click();
  await expect(page.getByText("A próxima atualização será a confirmação")).toBeVisible();
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Ferramenta local/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("lookup_demo_order · Em rota de entrega")).toBeVisible();
  await expect(page.getByText("Dados sintéticos")).toBeVisible();
});

test("429 replay recovers and identifies the retry policy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Simular erro 429/ }).click();
  await expect(page.getByText("A segunda tentativa concluiu a resposta.")).toBeVisible();
  await page.getByRole("button", { name: /^Recuperação/ }).click();
  await expect(page.getByText("429 · nova tentativa no mesmo modelo")).toBeVisible();
});

test("an active replay can be stopped before a response", async ({ page }) => {
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.goto("/");
  await page.getByRole("button", { name: "Executar replay" }).press("Enter");
  await page.getByRole("button", { name: "Parar execução" }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByText("Execução interrompida.")).toBeVisible();
  await expect(page.getByText("Interrompida", { exact: true })).toBeVisible();
});

test("mobile switches panels and honors reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Executar replay" }).click();
  await page.getByRole("button", { name: "Execução", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mapa da execução" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fit View" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conversa" })).not.toBeVisible();
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.getByRole("button", { name: "Conversa", exact: true }).click();
  await expect(page.getByText("A próxima atualização será a confirmação")).toBeVisible();
});

test("live request requires a configured deployment and leaves replay usable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Groq ao vivo" }).click();
  await page.getByRole("textbox", { name: "Sua mensagem" }).fill("Olá");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(page.getByText("O modo ao vivo está desligado neste ambiente.")).toBeVisible();
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect(page.getByText("Experimente uma execução")).toBeVisible();
});

test("RAG replay links a citation to its source and shows vector stages", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Buscar na base RAG/ }).click();
  await page.getByRole("button", { name: "Ver fonte S1" }).click();
  await expect(page.getByRole("button", { name: /^Embeddings/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Busca vetorial/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Fontes recuperadas" })).toContainText("48 horas");
});

test("MCP replay exposes discovery and invocation as separate nodes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Consultar via MCP/ }).click();
  await expect(page.getByRole("region", { name: "Mapa da execução" }).getByRole("status")).toHaveText("Concluída", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: /^Descoberta MCP/ })).toBeVisible();
  await page.getByRole("button", { name: /^Chamada MCP/ }).click();
  await expect(page.getByText("tools/call · lookup_demo_order · Em rota de entrega")).toBeVisible();
});

test("live options are sent together and native Groq citations open the source", async ({ page }) => {
  await page.route("**/api/runs", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      profile: "rag", style: "precise", messages: [{ role: "user", content: "Como abro um chamado?" }],
    });
    const stream = [
      { type: "run_started", payload: { profile: "rag", policy: "router-v2" } },
      { type: "sources", payload: { items: [{ id: "S1", title: "Objeto avariado", excerpt: "Abra o chamado em até 48 horas.", score: .68 }] } },
      { type: "delta", payload: { text: "O prazo é de 48 horas【S1】." } },
      { type: "run_finished", payload: { durationMs: 20, firstTextMs: 10, attempts: 1, inputTokens: 1,
        outputTokens: 1, costMicroUsd: 1, usagePartial: false } },
    ].map((event, index) => "data: " + JSON.stringify({
      ...event, version: 1, runId: "rag-live", sequence: index + 1, timeMs: index * 5,
    }) + "\n\n").join("");
    await route.fulfill({ status: 200, contentType: "text/event-stream", body: stream });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Groq ao vivo" }).click();
  await page.getByRole("combobox", { name: "Perfil do modelo" }).selectOption("rag");
  await page.getByRole("combobox", { name: "Estilo da resposta" }).selectOption("precise");
  await page.getByRole("textbox", { name: "Sua mensagem" }).fill("Como abro um chamado?");
  await page.getByRole("textbox", { name: "Sua mensagem" }).press("Enter");
  await page.getByRole("button", { name: "Ver fonte S1" }).click();
  await expect(page.getByRole("region", { name: "Fontes recuperadas" })).toContainText("Abra o chamado");
});
