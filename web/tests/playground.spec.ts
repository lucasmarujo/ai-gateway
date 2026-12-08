import { expect, test } from "@playwright/test";

test("replay shows the tool, model and response with accessible details", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Rastrear pedido/ }).click();
  await expect(page.getByRole("region", { name: "Conversa" }).getByText("A próxima atualização será a confirmação")).toBeVisible();
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
  await page.getByLabel("Diagrama de execução").getByRole("button", { name: /^Catálogo local/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Entrada", exact: true })).toContainText("DEMO-2048");
  await expect(page.getByRole("region", { name: "Saída", exact: true })).toContainText("Em rota de entrega");
  await expect(page.getByText("Dados sintéticos")).toBeVisible();
});

test("429 replay recovers and identifies the retry policy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Simular erro 429/ }).click();
  await expect(page.getByRole("region", { name: "Conversa" }).getByText("A segunda tentativa concluiu a resposta.")).toBeVisible();
  await page.getByRole("button", { name: /^Groq Inferência/ }).click();
  const inspector = page.getByRole("region", { name: "Entrada e saída do nó" });
  await expect(inspector.getByText("429 · nova tentativa no mesmo modelo")).toBeVisible();
  await inspector.getByRole("button", { name: "Inferência inicial" }).click();
  await expect(inspector.getByRole("region", { name: "Saída", exact: true })).toContainText("provider_rate_limit");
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
  await expect(page.getByRole("region", { name: "Mapa da execução" })).toHaveCSS("animation-name", "none");
  await expect(page.getByRole("button", { name: "Fit View" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conversa" })).not.toBeVisible();
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await page.getByRole("region", { name: "Sequência de chamadas" })
    .getByRole("button", { name: /AI Gateway.*Catálogo local.*Chamada/ }).click();
  await expect(page.getByLabel("Diagrama de execução").locator(".traffic-packet")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Entrada", exact: true })).toContainText("DEMO-2048");
  await page.getByRole("button", { name: "Conversa", exact: true }).click();
  await expect(page.getByRole("region", { name: "Conversa" }).getByText("A próxima atualização será a confirmação")).toBeVisible();
});

test("replay animates progress, a selected connection and copy feedback", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const graph = page.getByLabel("Diagrama de execução");
  const chat = page.getByRole("region", { name: "Conversa" });
  await expect(page.getByRole("region", { name: "Mapa da execução" })).toHaveCSS("animation-name", "panel-enter");
  await chat.getByRole("button", { name: /^Consultar via MCP/ }).click();
  await expect(chat.locator(".waiting-dots")).toBeVisible();
  await expect(graph.locator(".traffic-packet animateMotion")).toHaveAttribute("repeatCount", "indefinite");
  await expect(page.getByRole("region", { name: "Mapa da execução" }).getByRole("status")).toHaveText("Concluída");
  await expect(page.locator(".metric-ready").first()).toHaveCSS("animation-name", "metric-enter");
  await page.getByRole("region", { name: "Sequência de chamadas" })
    .getByRole("button", { name: /Servidor MCP.*AI Gateway.*Retorno.*tools\/call/ }).click();
  await expect(graph.locator(".react-flow__edge[data-id='mcp'] .traffic-packet animateMotion")).toHaveAttribute("repeatCount", "1");
  await expect(page.locator(".io-content")).toHaveCSS("animation-name", "content-enter");
  await chat.getByRole("button", { name: "Copiar resposta" }).click();
  await expect(chat.getByRole("button", { name: "Copiada" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("em rota de entrega");
});

test("live request requires a configured deployment and leaves replay usable", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Groq ao vivo" }).click();
  await page.getByRole("textbox", { name: "Sua mensagem" }).fill("Olá");
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(page.getByText("O modo ao vivo está desligado neste ambiente.")).toBeVisible();
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Cenários" })).toBeVisible();
});

test("RAG replay links a citation to its source and shows vector stages", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Buscar na base RAG/ }).click();
  await page.getByRole("button", { name: "Ver fonte S1" }).click();
  const diagram = page.getByLabel("Diagrama de execução");
  await expect(diagram.getByRole("button", { name: /^Embeddings/ })).toBeVisible();
  await expect(diagram.getByRole("button", { name: /^Redis Cotas/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("region", { name: "Entrada", exact: true })).toContainText("384");
  await expect(page.getByRole("region", { name: "Saída", exact: true })).toContainText("S1");
  await expect(page.getByRole("region", { name: "Fontes recuperadas" })).toContainText("48 horas");
});

test("MCP replay shows inputs, outputs and both directions of traffic", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("button", { name: /^Consultar via MCP/ }).click();
  await expect(page.getByRole("region", { name: "Mapa da execução" }).getByRole("status")).toHaveText("Concluída", { timeout: 10_000 });
  const diagram = page.getByLabel("Diagrama de execução");
  await expect(diagram.locator(".react-flow")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(diagram.getByRole("button", { name: /^AI Gateway/ })).toBeVisible();
  await diagram.getByRole("button", { name: /^Servidor MCP/ }).click();
  const inspector = page.getByRole("region", { name: "Entrada e saída do nó" });
  await expect(inspector.getByRole("region", { name: "Saída", exact: true })).toContainText("Em rota de entrega");
  await inspector.getByRole("button", { name: "tools/list", exact: true }).click();
  await expect(inspector.getByRole("region", { name: "Entrada", exact: true })).toContainText("Streamable HTTP");
  await expect(inspector.getByRole("region", { name: "Saída", exact: true })).toContainText("lookup_demo_order");
  const sequence = page.getByRole("region", { name: "Sequência de chamadas" });
  await sequence.getByRole("button", { name: /AI Gateway.*Servidor MCP.*Chamada.*tools\/call/ }).click();
  await expect(diagram.locator(".react-flow__edge[data-id='mcp']")).toHaveAttribute("aria-label", "AI Gateway para Servidor MCP");
  await sequence.getByRole("button", { name: "Próximo evento" }).click();
  await expect(diagram.locator(".react-flow__edge[data-id='mcp']")).toHaveAttribute("aria-label", "Servidor MCP para AI Gateway");
  await sequence.getByRole("button", { name: "Seguir" }).click();
  await expect(diagram.locator(".react-flow__edge[data-id='chat']")).toHaveAttribute("aria-label", "AI Gateway para Chat");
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
