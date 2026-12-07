import { expect, test } from "@playwright/test";

test("replay shows the tool, model and response with accessible details", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Rastrear pedido Modelo/ }).click();
  await expect(page.getByText("A próxima atualização será a confirmação")).toBeVisible();
  await expect(page.getByText("Concluída", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Ferramenta local/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("lookup_demo_order · Em rota de entrega")).toBeVisible();
  await expect(page.getByText("Dados sintéticos")).toBeVisible();
});

test("429 replay recovers and identifies the retry policy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Simular erro 429 Recuperação/ }).click();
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
