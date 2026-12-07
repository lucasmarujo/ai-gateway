# AI Gateway

Um chat com Groq que mostra, em tempo real, por quais etapas a solicitação passou, qual modelo atendeu, quais ferramentas foram executadas e quanto tempo cada operação levou.

**[Abrir o playground público](https://lucasmarujo.github.io/ai-gateway/)** · Dois cenários interativos com dados sintéticos. A instalação completa habilita o chat ao vivo com Groq.

## A experiência

> Onde está o pedido DEMO-2048 e qual é a próxima atualização?

Na demo, a conversa aparece à esquerda e o mapa da execução à direita. A primeira chamada à Groq solicita uma consulta ao catálogo fictício. A segunda recebe o resultado e redige a resposta em streaming. Cada etapa abre um painel com duração, estado e detalhes da operação. A interface abre em tema claro e mantém o chat e a execução acessíveis por abas no celular.

```mermaid
flowchart LR
    U["Pedido DEMO-2048"] --> G["Gateway · sessão e limites"]
    G --> R["Escolha do modelo"]
    R --> M1["Groq · primeira chamada"]
    M1 --> T["Ferramenta · catálogo fictício"]
    T --> M2["Groq · segunda chamada"]
    M2 --> S["Resposta em streaming"]
```

O cenário **Simular erro 429** mostra uma nova tentativa antes da emissão de texto. No modo **Groq ao vivo**, o gateway aplica sessão, cotas, orçamento e limite de concorrência. O inspetor mostra eventos operacionais, como a versão da política de roteamento e o tempo até o primeiro texto.

## Projeto técnico

| Área | Implementação |
| --- | --- |
| Interface | React com Next.js, chat em streaming e inspetor conectado aos eventos da execução |
| Gateway | ASP.NET Core em rede privada, autenticação de serviço, catálogo de modelos, políticas e ferramentas locais |
| Inferência | Groq Chat Completions, seleção por capacidade e recuperação limitada antes da primeira saída |
| Operação | Redis para cotas compartilhadas, OpenTelemetry para spans e métricas, GitHub Pages para replay e contêineres para o modo ao vivo |

O cliente recebe SSE do Next.js, que assina a sessão em um cookie e encaminha a solicitação ao gateway privado. O gateway reserva orçamento de forma atômica antes da inferência. Se houver recuperação após erro ou uso desconhecido, o acerto financeiro mantém a reserva por precaução. O cancelamento se propaga ao provedor. O inspetor recebe somente campos operacionais permitidos, e nenhum serviço persiste o histórico da conversa.

## Executar localmente

O playground funciona com Node.js 24 ou superior. A partir de `web`, rode `npm ci` e `npm run dev`. Abra `http://localhost:3000` e escolha um cenário de replay.

Para o modo ao vivo, copie `.env.example` para `.env` na raiz. Preencha uma chave Groq e gere dois segredos distintos com pelo menos 32 caracteres para `GATEWAY_INTERNAL_TOKEN` e `GATEWAY_SESSION_KEY`. Defina `LIVE_ENABLED=1` e execute `docker compose up --build`. Abra o mesmo endereço e selecione **Groq ao vivo**. Só o Next.js é publicado pelo Compose, em loopback.

## Validar

| Comando | Validação |
| --- | --- |
| `dotnet test tests/Gateway.Tests.csproj` | Gateway e concorrência com .NET 10 e Redis local na porta 6379, ou o endpoint indicado por `GATEWAY_TEST_REDIS` |
| `npm run build` em `web` | Build Next.js e checagem TypeScript |
| `npx playwright install chromium` e `npm test` em `web` | Testes de interface, incluindo mobile, teclado, recuperação e cancelamento |
| `node tests/smoke.mjs http://localhost:3000` | Integração real com Groq, ferramenta, sessões e streaming via Next.js |

A CI roda os testes com Redis e simulador de provedor. O GitHub Pages publica a exportação de replay após as verificações em `main`. [Workflow](.github/workflows/validate.yml)

## Hospedar o modo ao vivo na Railway

1. Conecte o repositório a dois serviços com os diretórios raiz `/web` e `/gateway`. Cada diretório contém seu Dockerfile. Defina `PORT=3000` no web e mantenha a porta privada 8080 no gateway.
2. Gere domínio HTTPS somente no web. Adicione um Redis privado com persistência e política de memória `noeviction`. Evite reutilizar bases de teste para o orçamento da demo.
3. No gateway, configure `GROQ_API_KEY`, `GATEWAY_INTERNAL_TOKEN` e `REDIS_CONNECTION`. Exemplo de referência interna do Redis da Railway em formato StackExchange.Redis: `${{Redis.REDISHOST}}:${{Redis.REDISPORT}},password=${{Redis.REDISPASSWORD}},abortConnect=false`. Os limites padrão são US$ 1 estimado por dia e oito execuções em paralelo. Ajuste com `GATEWAY_DAILY_BUDGET_MICRO_USD` e `GATEWAY_CONCURRENT_RUNS`.
4. No web, configure `APP_ORIGIN` com a origem HTTPS exata, `GATEWAY_INTERNAL_URL=http://${{gateway.RAILWAY_PRIVATE_DOMAIN}}:8080`, o mesmo `GATEWAY_INTERNAL_TOKEN` e o segredo independente `GATEWAY_SESSION_KEY`. Ative `TRUST_REAL_IP=1` somente após verificar que o proxy de borda sobrescreve o cabeçalho `X-Real-IP`.
5. Configure o healthcheck do web em `/`. Valide o modo replay no domínio, habilite `LIVE_ENABLED=1` no ambiente de validação e rode o smoke nesse domínio. Confirme streaming sem buffering, cancelamento e ausência de acesso público aos serviços privados antes de promover as variáveis para produção.

Para exportar traces e métricas da instância privada, configure `OTEL_EXPORTER_OTLP_ENDPOINT` com um coletor autenticado. O relatório original compara Cloudflare AI Gateway, Kong e LiteLLM, e detalha a evolução para múltiplos provedores. [Pesquisa e arquitetura](reports/Arquitetura%20do%20gateway%20de%20IA.md) · [Orientações para agentes](AGENTS.md)
