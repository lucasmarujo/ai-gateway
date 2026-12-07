# AI Gateway

Um chat com Groq que mostra, em tempo real, por quais etapas a solicitação passou, qual modelo atendeu, quais ferramentas foram executadas e quanto tempo cada operação levou.

**Status do projeto** · Conceito, arquitetura e roteiro de implementação. A interface, a integração com a Groq e a publicação da demo estão planejadas.

## A experiência

> Onde está o pedido DEMO-2048 e qual é a próxima atualização?

Na demo proposta, a conversa aparece à esquerda e o mapa da execução à direita. A primeira chamada à Groq solicita uma consulta ao catálogo fictício. A segunda recebe o resultado e redige a resposta em streaming. Cada etapa abre um painel com duração, estado e detalhes da operação. A interface abre em tema claro e mantém o chat e a execução acessíveis por abas no celular.

```mermaid
flowchart LR
    U["Pedido DEMO-2048"] --> G["Gateway · sessão e limites"]
    G --> R["Escolha do modelo"]
    R --> M1["Groq · primeira chamada"]
    M1 --> T["Ferramenta · catálogo fictício"]
    T --> M2["Groq · segunda chamada"]
    M2 --> S["Resposta em streaming"]
```

O visitante poderá rever um caso com erro 429 e nova tentativa no **Replay de demonstração**. O modo **Ao vivo via Groq** usará sessão e orçamento limitados. O inspetor mostrará eventos operacionais, como a versão da política de roteamento e o tempo até o primeiro texto.

## Projeto técnico

| Área | Proposta inicial |
| --- | --- |
| Interface | React com Next.js, chat em streaming e inspetor conectado aos eventos da execução |
| Gateway | ASP.NET Core em rede privada, autenticação de serviço, catálogo de modelos, políticas e ferramentas locais |
| Inferência | Groq Chat Completions, seleção por capacidade e recuperação limitada antes da primeira saída |
| Operação | Redis para cotas compartilhadas, OpenTelemetry para spans e Railway para hospedar a demo |

O relatório compara Cloudflare AI Gateway, Kong e LiteLLM e detalha o MVP, a publicação, os critérios de aceitação e a evolução para múltiplos provedores. As orientações de contribuição ficam em AGENTS.md. [Pesquisa e arquitetura](reports/Arquitetura%20do%20gateway%20de%20IA.md) · [Orientações para agentes](AGENTS.md)
