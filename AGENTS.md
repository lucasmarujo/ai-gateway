# Guia de trabalho do AI Gateway

## Missão e prioridades

Entregue mudanças prontas para produção, com escopo pequeno e compatibilidade com o comportamento existente. Use o repositório como fonte de verdade para arquitetura, organização, nomenclatura e convenções de código. Em caso de conflito, priorize segurança, padrões do projeto, correção, desempenho e escalabilidade, manutenção e simplicidade, nessa ordem.

Responda em português do Brasil e preserve o idioma dos identificadores existentes. Comunique decisões relevantes e premissas. Se uma lacuna alterar o escopo ou impedir uma implementação correta, explicite a dúvida e confirme antes de implementar.

## Antes de alterar

1. Leia o README, as instruções locais e os arquivos relacionados. Se existirem `.claude/CLAUDE.md` e `.claude/rules/`, leia o primeiro e somente as regras de caminho aplicáveis. Este guia resolve conflitos com essas instruções complementares.
2. Confirme a stack e os comandos de desenvolvimento pelos manifestos, arquivos de configuração, código e fluxos de CI disponíveis. Propostas de tecnologia, arquitetura e deploy documentam intenções até que o repositório as implemente.
3. Procure implementações equivalentes e determine quais contratos, consumidores e padrões precisam ser preservados.
4. Avalie volume, frequência, concorrência, operações externas e índices da área afetada. Defina testes e critérios de validação antes de implementar.

## Implementação

- Reutilize módulos, componentes, serviços, padrões de integração e tratamento de erros existentes. Prefira composição, tipos explícitos, validação consistente e responsabilidades coesas.
- Faça a menor alteração que atenda ao objetivo. Preserve contratos públicos quando possível. Evite camadas novas, abstrações antecipadas, duplicação, comentários novos no código, alterações não solicitadas de dependências e refatorações paralelas.
- Mantenha limites e parâmetros de política com nomes e tipos claros. Use enums e constantes conforme as convenções do código. Em alterações de contrato, valide também dados e clientes de versões anteriores.
- Preserve tratamento de erros, logs estruturados e observabilidade. Registre métricas com dimensões de baixa cardinalidade e use identificadores de execução para correlação em logs e traces.
- Mantenha o estado compartilhado necessário à correção em infraestrutura distribuída, com isolamento entre sessões ou tenants, limites de retenção e garantias atômicas para quotas e concorrência. Projete operações sujeitas a retry para comportamento idempotente.

## Segurança, privacidade e operação pública

- Mantenha as credenciais de provedores no servidor e fora do Git, do cliente, de logs, de traces e de exemplos. Use valores fictícios em fixtures e documentação. Preserve autenticação, autorização e validações existentes. Endpoints administrativos exigem autenticação e autorização. Não crie endpoints públicos em .NET.
- Trate entrada do visitante, saída do modelo, argumentos de ferramentas e eventos externos como dados não confiáveis. A execução de ferramentas passa por um registro permitido, validação de argumentos e autorização no servidor. Aplique o menor privilégio ao acesso downstream.
- Isole conversas e execuções por sessão ou tenant. Exponha ao visitante somente campos aprovados da execução que ele pode acessar. Mantenha prompts internos, conteúdo de raciocínio do provedor, payloads brutos e segredos fora da projeção pública. Minimize a coleta de conteúdo e defina retenção para os dados operacionais persistidos.
- Aplique limites de tamanho e contexto, concorrência, tokens, tempo e orçamento antes de liberar inferência pública. Propague cancelamento até as chamadas externas quando possível. Identifique execuções simuladas e mantenha os mecanismos de teste de falhas isolados do tráfego real.

## Desempenho

- Faça filtragem, ordenação, agregação, projeção e paginação no banco. Limite listas, prefira paginação por cursor para conjuntos grandes ou profundos e valide o plano das consultas alteradas. Verifique índices para novos filtros, ordenações e junções. Use consultas de existência quando precisar de um resultado booleano.
- Agrupe leituras e escritas em lotes. Evite I/O dentro de loops, N+1, transações prolongadas, consultas sem limite e passagem repetida sobre conjuntos grandes. Use I/O assíncrona, cancelamento, timeouts explícitos e concorrência limitada nas operações independentes.
- Faça streaming de respostas grandes. Limite buffers e prefira os mecanismos existentes para filas, cache e resiliência. Dê TTL e escopo ao cache. Registre o impacto de desempenho e eventuais índices necessários na entrega.
- Reutilize componentes e serviços do frontend. Preserve o tema claro padrão, navegação por teclado, feedback de status e preferência de movimento reduzido. Use consultas paginadas e carregamento sob demanda quando o volume justificar.

## Testes e validação

- Inclua testes em toda implementação e use os padrões de teste do repositório. Priorize integração nas fronteiras e cobertura unitária para políticas e regras puras.
- Cubra caminho feliz, validação, erros, limites e regressões relevantes. Em alterações no gateway, considere ordem de eventos, cancelamento, streaming parcial, retry, indisponibilidade do provedor, isolamento e ausência de segredos nos eventos públicos.
- Para mudanças sensíveis a volume, teste limites, processamento em lote ou concorrência com dados sintéticos representativos. Separe chamadas reais de smoke test da rotina determinística de CI.
- Execute os testes e verificações aplicáveis antes de concluir. Em mudanças só de documentação, valide links, exemplos, comandos citados e distinções entre recurso entregue e planejado. Registre qualquer verificação externa pendente.

## Git e entrega

- Preserve autor e committer humanos configurados. Não altere a identidade Git, não desative hooks de atribuição e não insira trailers `Co-Authored-By`, links `Claude-Session` ou qualquer atribuição a assistentes em commits.
- Revise o diff e os arquivos a publicar. Inclua somente mudanças relacionadas à tarefa e confirme que segredos, dados de sessões e arquivos pessoais ficaram fora do Git.
- Mantenha README e demais documentos alinhados à implementação e sinalize claramente o que está planejado.
- Estruture a resposta final com `Summary`, `Modified Files`, `Tests` e `Risks`. Informe a parte afetada e o motivo por arquivo, os cenários verificados e as pendências ou impactos aplicáveis.
