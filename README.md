# AI Gateway

Um chat com Groq e um diagrama interativo da execução. Explore roteamento, chamadas de ferramentas, MCP, embeddings, busca vetorial e as fontes enviadas ao modelo.

**[Abrir o playground público](https://lucasmarujo.github.io/ai-gateway/)** · Quatro cenários interativos com dados sintéticos. A instalação completa habilita o chat ao vivo com Groq.

## A experiência

> Onde está o pedido DEMO-2048 e qual é a próxima atualização?

Na demo, a conversa aparece à esquerda e o mapa branco coloca o AI Gateway no centro. As setas mostram a direção das chamadas e dos retornos. Selecione um nó para inspecionar **Entrada** e **Saída** ou use **Sequência** para rever uma operação e destacar a conexão correspondente. No celular, alterne entre **Conversa** e **Execução**.

Um pulso percorre a conexão selecionada para mostrar a direção do tráfego. O chat, o inspetor e os controles usam transições curtas e respeitam a preferência de movimento reduzido do sistema.

O inspetor recebe campos aprovados para cada operação, como o modelo, a ferramenta, as dimensões do vetor, as fontes recuperadas e o resultado do catálogo fictício. A mensagem e a resposta exibidas no inspetor vêm da conversa aberta nesta aba. Credenciais, prompts internos e conteúdo de raciocínio ficam fora dos eventos públicos.

```mermaid
flowchart LR
    U["Pedido DEMO-2048"] --> G["Gateway · sessão e limites"]
    G --> R["Escolha do modelo"]
    R --> M1["Groq · primeira chamada"]
    M1 --> T["Ferramenta · catálogo fictício"]
    T --> M2["Groq · segunda chamada"]
    M2 --> S["Resposta em streaming"]
```

| Cenário | Etapas que aparecem no diagrama |
| --- | --- |
| Rastrear pedido | Groq, ferramenta local de catálogo e segunda inferência |
| Consultar via MCP | Descoberta `tools/list`, chamada autenticada `tools/call` e segunda inferência |
| Buscar na base RAG | Embedding da consulta, busca vetorial no Redis e fontes citadas na resposta |
| Simular erro 429 | Primeira tentativa interrompida e recuperação antes de transmitir texto |

## Projeto técnico

| Área | Implementação |
| --- | --- |
| Interface | React com Next.js, chat em streaming e diagrama com React Flow |
| Gateway | ASP.NET Core em rede privada, autenticação de serviço, catálogo de modelos, políticas e ferramentas locais |
| Inferência | Groq Chat Completions, seleção por capacidade e recuperação limitada antes da primeira saída |
| MCP | SDK oficial C#, transporte Streamable HTTP e catálogo privado autenticado |
| RAG | FastEmbed com MiniLM multilíngue em CPU, embeddings de 384 dimensões, índice FLAT com distância cosseno no Redis Search |
| Operação | Redis para cotas compartilhadas, OpenTelemetry para spans e métricas, GitHub Pages para replay e contêineres para o modo ao vivo |

O cliente recebe SSE do Next.js, que assina a sessão em um cookie e encaminha a solicitação ao gateway privado. O gateway reserva orçamento de forma atômica antes da inferência. Se houver recuperação após erro ou uso desconhecido, o acerto financeiro mantém a reserva por precaução. O cancelamento se propaga ao provedor. O inspetor recebe somente campos operacionais permitidos, e nenhum serviço persiste o histórico da conversa.

O corpus de logística contém seis trechos versionados. O primeiro acesso cria um índice compartilhado no Redis e envia os documentos para embeddings em um único lote. Cada consulta recupera até três trechos acima do limiar de similaridade e envia à Groq apenas as fontes recuperadas. Sem trechos relevantes, o gateway retorna uma resposta de abstenção. O índice FLAT é exato e adequado ao corpus fixo da demo. [Modelo MiniLM](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) · [Redis Search vetorial](https://redis.io/docs/latest/develop/ai/search-and-query/vectors/) · [MCP Streamable HTTP](https://csharp.sdk.modelcontextprotocol.io/v2/concepts/transports/transports.html)

## Executar localmente

O playground funciona com Node.js 24 ou superior. A partir de `web`, rode `npm ci` e `npm run dev`. Abra `http://localhost:3000` e escolha um cenário de replay.

Para o modo ao vivo, copie `.env.example` para `.env` na raiz. Configure uma chave Groq e quatro segredos distintos de pelo menos 32 caracteres para os tokens internos e a assinatura de sessão. Defina `LIVE_ENABLED=1` e execute `docker compose up --build`. Abra o mesmo endereço e selecione **Groq ao vivo**. O primeiro boot do serviço de embeddings baixa o modelo, que fica em um volume Docker. O Compose publica apenas o Next.js, em loopback.

## Validar

| Comando | Validação |
| --- | --- |
| `dotnet test tests/Gateway.Tests.csproj` | Gateway, interoperabilidade MCP, busca vetorial e concorrência com .NET 10 e Redis 8 local na porta 6379, ou o endpoint indicado por `GATEWAY_TEST_REDIS` |
| `python -m unittest discover -s embeddings` | Validação de tamanho, autenticação e seleção da operação no serviço de embeddings com encoder controlado |
| `npm run build` em `web` | Build Next.js e checagem TypeScript |
| `npx playwright install chromium` e `npm test` em `web` | Testes de interface, incluindo mobile, teclado, recuperação e cancelamento |
| `node tests/smoke.mjs http://localhost:3000` | Integração real com Groq, ferramenta local, MCP, RAG, citações e streaming via Next.js |

A CI roda os testes com Redis e simulador de provedor. O GitHub Pages publica a exportação de replay após as verificações em `main`. [Workflow](.github/workflows/validate.yml)

## Hospedar o modo ao vivo na Railway

1. Conecte o repositório aos serviços `web`, `gateway`, `mcp` e `embeddings` com as raízes `/web`, `/gateway`, `/gateway` e `/embeddings`. Defina `PORT=3000` no web, configure `GATEWAY_ROLE=mcp` no catálogo e mantenha as portas privadas 8080, 8080 e 8090 nos outros serviços.
2. Gere domínio HTTPS somente no web. Adicione um Redis 8 privado com Search habilitado, persistência e política `noeviction`. Monte um volume em `/home/embeddings/models` no serviço de embeddings.
3. No gateway, configure `GROQ_API_KEY`, `GATEWAY_INTERNAL_TOKEN` e `REDIS_CONNECTION`. O valor da conexão pode usar a referência interna `${{Redis.REDISHOST}}:${{Redis.REDISPORT}},password=${{Redis.REDISPASSWORD}},abortConnect=false`. Configure `MCP_INTERNAL_URL=http://${{mcp.RAILWAY_PRIVATE_DOMAIN}}:8080/mcp` e `EMBEDDINGS_INTERNAL_URL=http://${{embeddings.RAILWAY_PRIVATE_DOMAIN}}:8090`. Compartilhe os tokens `MCP_INTERNAL_TOKEN` e `EMBEDDINGS_INTERNAL_TOKEN` com seus respectivos serviços. Os limites padrão são US$ 1 estimado por dia e oito execuções em paralelo.
4. No web, configure `APP_ORIGIN` com a origem HTTPS exata, `GATEWAY_INTERNAL_URL=http://${{gateway.RAILWAY_PRIVATE_DOMAIN}}:8080`, o mesmo `GATEWAY_INTERNAL_TOKEN` e o segredo independente `GATEWAY_SESSION_KEY`. Ative `TRUST_REAL_IP=1` somente após verificar que o proxy de borda sobrescreve o cabeçalho `X-Real-IP`.
5. Configure o healthcheck do web em `/`. Valide o modo replay no domínio, habilite `LIVE_ENABLED=1` no ambiente de validação e rode o smoke nesse domínio. Confirme streaming sem buffering, cancelamento e ausência de acesso público aos serviços privados antes de promover as variáveis para produção.

Para exportar traces e métricas da instância privada, configure `OTEL_EXPORTER_OTLP_ENDPOINT` com um coletor autenticado. O relatório original compara Cloudflare AI Gateway, Kong e LiteLLM, e detalha a evolução para múltiplos provedores. [Pesquisa e arquitetura](reports/Arquitetura%20do%20gateway%20de%20IA.md) · [Orientações para agentes](AGENTS.md)
