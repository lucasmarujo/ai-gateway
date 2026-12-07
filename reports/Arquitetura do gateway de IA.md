# Mostre por onde cada resposta passa

Este relatório registra a pesquisa e a proposta inicial. O README descreve a implementação, os testes e os dois modos de execução. [Estado do projeto](../README.md)

O melhor ponto de partida para o portfólio é um **chat em streaming com um inspetor de execução sincronizado à conversa**. O visitante acompanha o gateway aplicando limites, escolhendo um modelo da Groq, executando uma ferramenta de leitura e transmitindo a resposta. A interface clara funciona como demonstração da arquitetura, pois cada etapa visual vem de um evento do servidor ou de um replay identificado. A primeira versão pode ter um único provedor e ainda demonstrar as responsabilidades centrais de um gateway, incluindo políticas, observabilidade, controle de consumo e recuperação de falhas. A publicação começa com um replay determinístico e ativa o modo ao vivo depois que as cotas, o orçamento e o cancelamento passarem pelos testes no ambiente público.

## O chat é o primeiro cliente do gateway

Um gateway de IA recebe solicitações de aplicações e intermedeia o acesso a modelos. O **plano de dados** autentica chamadas, aplica políticas, seleciona destinos, envia requisições e normaliza resultados. O **plano de controle** define modelos, credenciais, políticas, consumidores e versões de configuração. A proposta implementa o plano de controle inicial como configuração versionada e catálogo de capacidades. O processamento fica em um único serviço modular privado, com um contrato próprio de streaming para o playground. [Arquitetura do Kong AI Gateway](https://developer.konghq.com/ai-gateway/architecture/)

| Referência | O que demonstra | Como aplicar neste projeto |
| --- | --- | --- |
| Cloudflare AI Gateway | Rotas visuais e versionadas por condição, cache, orçamento e fallback | Mostrar a política aplicada e a trajetória de uma execução específica. [Rotas dinâmicas](https://developers.cloudflare.com/ai-gateway/features/routing/dynamic-routing/) · [Recursos](https://developers.cloudflare.com/ai-gateway/features/) |
| Kong AI Gateway | Configuração separada do tráfego, balanceamento com critérios e telemetria operacional | Versionar políticas, explicar a seleção do modelo e instrumentar cada tentativa. [Arquitetura](https://developer.konghq.com/ai-gateway/architecture/) · [Balanceamento](https://developer.konghq.com/ai-gateway/load-balancing/) |
| LiteLLM | API compatível com OpenAI, chaves por consumidor, orçamento e políticas de resiliência | Criar uma superfície autenticada reutilizável quando houver um segundo cliente, com um subconjunto de API documentado. [Proxy](https://docs.litellm.ai/docs/simple_proxy) · [Roteamento](https://docs.litellm.ai/docs/routing) |

O núcleo do MVP inclui admissão, seleção por capacidade, streaming, execução de uma ferramenta, trilha, medição de uso e falhas tipadas. Um catálogo versionado registra a capacidade de chamadas com ferramentas por modelo. O perfil **Rápido** pode usar `openai/gpt-oss-20b` e o perfil **Ferramentas** pode começar com `openai/gpt-oss-120b`, sujeito a teste de contrato na conta de implantação. A Groq oferece streaming com SSE no Chat Completions e descreve as diferenças de compatibilidade com clientes OpenAI. Para ferramentas locais, o gateway monta a chamada a partir dos deltas, valida nome e argumentos, executa a função autorizada e passa o resultado ao próximo turno do modelo. [Catálogo da Groq](https://console.groq.com/docs/models) · [Compatibilidade](https://console.groq.com/docs/openai) · [Ferramentas locais](https://console.groq.com/docs/tool-use/local-tool-calling)

## O visitante vê a execução acontecer

A primeira tela abre no playground, com fundo marfim, cartões brancos, contraste alto e a etapa ativa em azul cobalto. À esquerda, o visitante conversa. À direita, o mapa realça os nós à medida que validação, rota, chamadas e ferramentas avançam. Um clique ou acionamento pelo teclado abre um detalhe com horário relativo, duração, estado, motivo de roteamento e nome público da operação. No celular, **Chat** e **Execução** ficam em abas com estado preservado. Uma timeline textual acompanha o mapa, estados usam rótulos além de cores e as animações respeitam a preferência por movimento reduzido. [Mensagens de status](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) · [Uso da cor](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) · [Contraste](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [Movimento reduzido](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html)

A ação **Rastrear pedido de demonstração** preenche a pergunta “Onde está o pedido DEMO-2048 e qual é a próxima atualização?”. O primeiro passe solicita `lookup_demo_order`, ferramenta local e somente leitura. A função recebe um ID do catálogo fictício e devolve status, janela de entrega e próximo evento. O segundo passe transforma esses dados em uma resposta. A execução deixa visíveis as duas chamadas à Groq, a duração da ferramenta e a política de rota escolhida. Esse recorte comprova a orquestração com um caso que qualquer visitante consegue entender.

```mermaid
sequenceDiagram
    actor U as Visitante
    participant B as Next.js
    participant G as Gateway privado
    participant R as Redis
    participant M as Groq
    participant T as Catálogo fictício
    U->>B: Pergunta sobre DEMO-2048
    B->>G: Solicitação autenticada
    G->>R: Valida cota e reserva orçamento
    G-->>B: Eventos de admissão e rota
    B-->>U: Atualiza o mapa
    G->>M: Prompt e schema da ferramenta
    M-->>G: Deltas da chamada de ferramenta
    G->>T: Consulta validada
    T-->>G: Resultado fictício estruturado
    G->>M: Resultado associado à chamada
    M-->>G: Deltas de texto e uso, se disponível
    G-->>B: Resposta e marcos da execução
    B-->>U: Atualiza a resposta e o mapa
    G->>R: Reconcilia orçamento
```

O replay roda com fixtures sintéticas e a indicação permanente **Replay de demonstração**. Um segundo roteiro simula um 429 antes da primeira saída, mostra o motivo da política e abre uma nova tentativa no mapa. A sessão **Ao vivo via Groq** exibe somente etapas observadas. A primeira versão permite recuperação antes do primeiro texto ou ferramenta executada, dentro de um prazo global e de um limite inicial de uma tentativa adicional. A decisão considera `Retry-After`, capacidade do destino e escopo da falha. Uma quota organizacional esgotada pode atingir ambos os modelos. Depois de texto parcial, o stream encerra preservando o conteúdo e oferece uma nova execução explícita. [Limites da Groq](https://console.groq.com/docs/rate-limits) · [Erros da Groq](https://console.groq.com/docs/errors)

## O inspetor mostra fatos verificáveis

Cada execução usa um envelope versionado com `runId`, `sequence`, `type`, `timestamp` e um payload tipado. O Next.js transmite esses envelopes por SSE sobre POST com `fetch`. O navegador reduz os eventos a estados de interface, enquanto o gateway propaga cancelamento ao provedor e à ferramenta. O protocolo inclui início, fim de etapa, delta, erro terminal e conclusão. A desconexão fecha a execução sem reenvio automático do POST. Identificadores públicos são opacos e escopados à sessão. [Padrão Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html)

OpenTelemetry instrumenta um span raiz e filhos de admissão, rota, tentativa da Groq e ferramenta. A projeção pública tem campos permitidos explícitos, como nome do modelo, versão da política, duração e resultado. Use uma configuração de saída da Groq que suprima o raciocínio quando suportada e descarte os campos correspondentes na normalização. Prompts de sistema, raciocínio interno, credenciais, argumentos livres e corpos brutos ficam fora do inspetor e dos logs. A UI mostra **por que a política escolheu aquela rota** e **o que foi executado**. As convenções GenAI do OpenTelemetry ainda estão em desenvolvimento, então o contrato público dos eventos tem versionamento próprio. [Tracing no OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/traces/) · [Convenções GenAI](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-spans.md) · [Dados sensíveis](https://opentelemetry.io/docs/security/handling-sensitive-data/) · [Groq Reasoning](https://console.groq.com/docs/reasoning)

A experiência exibe duração total, tempo até o primeiro texto útil, tentativas, tokens reportados e custo estimado pela tabela versionada do modelo. Registre separadamente o primeiro texto no servidor e o percebido no navegador. Some consumo por tentativa e sinalize estimativa parcial quando a Groq não reportar algum uso. Agregue métricas por modo, rota, modelo e status. Armazene somente marcos operacionais com expiração, sem gravar cada delta ou manter histórico de conversas por padrão. A abertura do modo ao vivo deve informar que o conteúdo é enviado à Groq e refletir os controles de retenção configurados na conta. [Exemplo de streaming da Groq](https://github.com/groq/groq-python/blob/main/examples/chat_completion_streaming.py) · [Dados na GroqCloud](https://console.groq.com/docs/your-data)

## A publicação depende de admissão e orçamento

A stack proposta usa **React com Next.js** como interface e gateway web de mesma origem, **ASP.NET Core** como serviço privado e **Redis** como estado compartilhado para admissão e orçamento. O serviço público do Next.js valida a sessão e encaminha o pedido autenticado ao gateway pela rede privada da Railway. O gateway valida a identidade do serviço chamador e aplica as políticas antes de inferir. A operação ganha um salto de rede e dois serviços para implantar, em troca de manter o backend .NET privado e a experiência de navegador na mesma origem. Na Railway, a interface pública usa HTTPS, o backend recebe segredos por variáveis seladas, e o deploy usa healthcheck de prontidão. Um smoke test no domínio final verifica flushing, cancelamento e ausência de buffering no caminho real. [Rede privada da Railway](https://docs.railway.com/networking/private-networking) · [Rede pública](https://docs.railway.com/networking/public-networking) · [Variáveis](https://docs.railway.com/variables) · [Healthchecks](https://docs.railway.com/deployments/healthchecks)

Antes de chamar a Groq, o backend impõe limites de entrada, contexto, saída, tentativas, ferramenta e prazo. Redis aplica cotas por sessão e origem obtida de proxy confiável. A admissão reserva atomicamente o custo máximo e uma vaga de concorrência global com expiração superior ao prazo da execução. No encerramento, libera a vaga e reconcilia o gasto pelo uso conhecido. Se um processo cair, a vaga expira e a reserva pendente continua comprometendo o saldo até uma reconciliação conservadora. Indisponibilidade da admissão suspende inferência ao vivo e mantém o replay acessível por fixture. A chave da Groq é dedicada e fica no backend. O limite de gasto da Groq e o teto de infraestrutura da Railway são controles distintos. A Groq informa defasagem no limite de gasto contabilizado, então o orçamento da demo precisa de controle próprio. [Limites de gasto da Groq](https://console.groq.com/docs/spend-limits) · [Controle de custos da Railway](https://docs.railway.com/pricing/cost-control) · [Redis e contadores](https://redis.io/docs/latest/commands/incr/) · [OWASP Unbounded Consumption](https://genai.owasp.org/llm2026/llm062026-unbounded-consumption/)

No modo ao vivo, o registro de ferramentas permite somente operações locais e autorizadas pelo servidor. A entrada segue esquema tipado com limites de tamanho e o resultado volta como dado. A interface renderiza texto ou Markdown sanitizado, sem carregar recursos remotos inseridos pelo modelo. Os traces ficam isolados por sessão, as falhas têm mensagens públicas controladas e configurações operacionais exigem autenticação. [OWASP Excessive Agency](https://genai.owasp.org/llm2026/llm032026-excessive-agency/) · [OWASP Sensitive Information Disclosure](https://genai.owasp.org/llm2026/llm022026-sensitive-information-disclosure/)

## Quatro entregas comprovam as decisões

| Entrega | Critérios de aceitação |
| --- | --- |
| 1. Playground com replay | Dois roteiros determinísticos, consulta do pedido e 429 seguido de recuperação. Mapa e chat seguem o mesmo fluxo de eventos. Testes E2E cobrem mobile, teclado, movimento reduzido e funcionamento sem chave Groq. |
| 2. Gateway com Groq | O contrato de SSE preserva ordem, divisão de chunks e UTF-8. Um smoke com a conta real confirma streaming, chamada de ferramenta e resposta final. Testes de integração simulam 429, interrupção após texto, timeout, desconexão, ferramenta inválida, uso ausente e ausência de dados sensíveis no inspetor. |
| 3. Demo pública | Reservas paralelas nunca excedem o orçamento aprovado. Testes com duas instâncias validam isolamento, cotas compartilhadas e recuperação de capacidade. Testes no domínio Railway confirmam streaming, cancelamento e degradação para replay. A chave fica restrita ao ambiente protegido. |
| 4. Gateway reutilizável | Segundo cliente chama a API autenticada via borda, usando um subconjunto documentado de Chat Completions. Um segundo provedor real permite comparar capacidade, custo e latência e testar recuperação de indisponibilidade de provedor. |

Para a primeira bateria de carga, use **20 streams simultâneos com provedor simulado**, incluindo leitores lentos e cancelamentos. Registre p95 do primeiro texto, memória, conexões ativas e custo reservado. Use **p95 de até 2 segundos para primeiro texto em conversa simples** como hipótese inicial para a medição real, com região e modelo registrados. Para um cenário com ferramenta, registre o p95 separado e aplique um prazo global inicial de 20 segundos. A conta Groq, a região, as cotas contratadas e o comportamento da Railway determinam o limite de admissão e as metas que a versão pública consegue sustentar.

Depois que o gateway receber um segundo cliente, vale medir cache exato em prompts sintéticos e explícitos, com TTL e chave que inclua contexto, identidade, modelo, prompt e política. Cache semântico exige avaliação de falsos acertos, sobretudo para perguntas parecidas sobre entidades distintas. A demonstração de fallback entre modelos Groq cobre falhas específicas. Um segundo provedor habilita um teste de falha independente. Governança com chaves por consumidor, painel de políticas, RBAC e integração MCP pode evoluir conforme surjam casos que justifiquem cada recurso. [Cache do Cloudflare](https://developers.cloudflare.com/ai-gateway/features/) · [Cache semântico no Kong](https://developer.konghq.com/plugins/ai-semantic-cache/) · [Prompt caching da Groq](https://console.groq.com/docs/prompt-caching)

## Conclusão

O artefato de portfólio mais convincente depois do MVP será um relatório curto com **um trace de sucesso, um de falha e as medições da demo pública**. Isso permite que quem avalia o projeto reproduza a experiência, compare as estimativas com os dados observados e encontre no código a política que produziu cada resultado.
