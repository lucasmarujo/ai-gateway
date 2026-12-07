"use client";

import {
  Activity, AudioWaveform, BookOpen, Braces, ChevronDown, ChevronRight, CircleCheck,
  CircleHelp, Clock3, Coins, FlaskConical, GitBranch, GitFork, Layers3, Network, Plus, Radio, ShieldCheck,
  Send, Sparkles, Square, TriangleAlert, Wrench, Zap,
} from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import {
  applyEvent, emptyTrace, readRunStream,
  type ChatMessage, type Profile, type RunEvent, type StepId, type Trace,
} from "../lib/events";
import { playReplay, scenarios, type Scenario } from "../lib/replay";

const replayOnly = process.env.NEXT_PUBLIC_REPLAY_ONLY === "1";
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const source = "https://github.com/lucasmarujo/ai-gateway";
const nodes = {
  admission: { name: "Admissão", subtitle: "Sessão, limites e orçamento", icon: ShieldCheck },
  route: { name: "Roteamento", subtitle: "Seleção de modelo por perfil", icon: GitBranch },
  inference: { name: "Inferência Groq", subtitle: "Primeira chamada ao modelo", icon: Zap },
  retry: { name: "Recuperação", subtitle: "Nova tentativa antes da resposta", icon: Activity },
  tool: { name: "Ferramenta local", subtitle: "Catálogo de pedidos fictícios", icon: Wrench },
  generation: { name: "Geração final", subtitle: "Modelo recebe o resultado da ferramenta", icon: Sparkles },
  response: { name: "Resposta", subtitle: "Texto entregue em streaming", icon: AudioWaveform },
} satisfies Record<StepId, { name: string; subtitle: string; icon: typeof Zap }>;

const errorMessages: Record<string, string> = {
  live_disabled: "O modo ao vivo está desligado neste ambiente. Você pode explorar o replay.",
  rate_limit: "O limite desta sessão ou origem foi atingido. Experimente o replay enquanto isso.",
  concurrency_limit: "O gateway atingiu o limite de execuções simultâneas. Tente novamente em instantes.",
  budget_limit: "O orçamento diário da demo foi atingido. O replay continua disponível.",
  provider_rate_limit: "A Groq limitou a chamada. Você pode tentar novamente ou voltar ao replay.",
  provider_unavailable: "O provedor está temporariamente indisponível. Tente novamente em instantes.",
  admission_unavailable: "O controle de cota está indisponível. O replay continua disponível.",
  deadline: "O tempo máximo da execução foi atingido.",
  output_limit: "A resposta atingiu o limite de saída.",
  invalid_request: "A conversa ultrapassou os limites aceitos. Inicie uma conversa mais curta.",
  cancelled: "Execução interrompida.",
};

function millis(value: number | null | undefined) {
  if (value == null) return "—";
  return value >= 1000 ? (value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " s" : value + " ms";
}

function money(cost: number | null | undefined) {
  return cost == null ? "—" : (cost / 1_000_000).toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 6, maximumFractionDigits: 6,
  });
}

export default function Playground() {
  const [mode, setMode] = useState<"replay" | "live">("replay");
  const [scenario, setScenario] = useState<Scenario>("order");
  const [profile, setProfile] = useState<Profile>("tools");
  const [tab, setTab] = useState<"chat" | "trace">("chat");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [trace, setTrace] = useState<Trace>(emptyTrace);
  const [selected, setSelected] = useState<StepId | null>(null);
  const [running, setRunning] = useState(false);
  const [info, setInfo] = useState(false);
  const active = useRef<AbortController | null>(null);
  const chatScroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chatScroll.current) chatScroll.current.scrollTop = chatScroll.current.scrollHeight;
  }, [trace.answer, question]);

  useEffect(() => () => active.current?.abort(), []);

  async function run(prompt: string, replayScenario = scenario, runProfile = profile) {
    if (!prompt.trim() || active.current) return;

    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setInput("");
    setQuestion(prompt);
    setTrace(emptyTrace());
    setSelected(null);
    const history = mode === "live" ? messages.slice(-6) : [];
    const outgoing: ChatMessage[] = [...history, { role: "user", content: prompt }];
    while (outgoing.length > 1 && new TextEncoder().encode(outgoing.map((item) => item.content).join("")).length > 12_000) {
      outgoing.splice(0, 2);
    }

    let current = emptyTrace();
    const receive = (event: RunEvent) => {
      current = applyEvent(current, event);
      setTrace(current);
    };

    try {
      if (mode === "replay") {
        await playReplay(replayScenario, receive, controller.signal);
      } else {
        const result = await fetch(basePath + "/api/runs", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Gateway-Request": "1" },
          body: JSON.stringify({ profile: runProfile, messages: outgoing }),
          signal: controller.signal,
        });

        if (!result.ok || !result.body) {
          const body = await result.json().catch(() => ({}));
          throw new Error(typeof body.error === "string" ? body.error : "gateway_unavailable");
        }

        await readRunStream(result.body, receive);
      }

      if (!current.metrics && !current.error) throw new Error("invalid_stream");
      if (current.answer && current.metrics && mode === "live") {
        setMessages([...outgoing, { role: "assistant", content: current.answer }]);
      }
    } catch (error) {
      const code = controller.signal.aborted ? "cancelled" : error instanceof Error ? error.message : "gateway_unavailable";
      setTrace({ ...current, error: code });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  function reset(nextMode = mode) {
    if (running) return;
    setMode(nextMode);
    setInput("");
    setMessages([]);
    setQuestion("");
    setTrace(emptyTrace());
    setSelected(null);
  }

  function choose(nextScenario: Scenario) {
    setScenario(nextScenario);
    const runProfile = nextScenario === "order" ? "tools" : "fast";
    setProfile(runProfile);
    if (mode === "replay") void run(scenarios[nextScenario].prompt, nextScenario, runProfile);
    else setInput(scenarios[nextScenario].prompt);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(mode === "replay" ? scenarios[scenario].prompt : input.trim());
  }

  const completed = trace.metrics !== null;
  const lastAssistant = question && completed && mode === "live" ? 2 : 0;
  const displayedHistory = messages.slice(0, messages.length - lastAssistant);
  const focused = selected ?? trace.stages.findLast((stage) => stage.state === "active")?.id ??
    trace.stages.at(-1)?.id ?? "inference";
  const inspected = trace.stages.find((stage) => stage.id === focused);
  const graph: StepId[] = ["admission", "route", "inference"];
  const showTool = !trace.runId || scenario === "order" && mode === "replay" ||
    mode === "live" && profile === "tools" && !completed || trace.stages.some((stage) => stage.id === "tool");

  if (trace.stages.some((stage) => stage.id === "retry")) graph.push("retry");
  if (showTool) graph.push("tool");
  if (trace.stages.some((stage) => stage.id === "generation")) graph.push("generation");
  graph.push("response");

  return (
    <>
      <header className="site-header">
        <div className="shell topbar">
          <a className="brand" href={basePath + "/"} aria-label="AI Gateway, início">
            <span className="brand-mark"><Network size={20} /></span>
            <span>AI<span className="brand-accent"> Gateway</span></span>
          </a>
          <div className="top-actions">
            <button className="icon-button" type="button" onClick={() => setInfo(!info)} aria-expanded={info} aria-label="Sobre o playground"><CircleHelp size={19} /></button>
            <a className="source-link" href={source} target="_blank" rel="noreferrer"><GitFork size={17} /><span>GitHub</span></a>
          </div>
        </div>
      </header>

      <main className="shell">
        <section className="intro">
          <div className="intro-copy">
            <p className="eyebrow"><Activity size={15} /> PLAYGROUND DE INFERÊNCIA</p>
            <h1>Chat com rastreamento <span>em tempo real.</span></h1>
            <p>Acompanhe o modelo, as ferramentas e as decisões do gateway enquanto a resposta é gerada.</p>
          </div>
          <div className="mode-control" aria-label="Modo de execução">
            <button type="button" className={mode === "replay" ? "mode active" : "mode"} aria-pressed={mode === "replay"} disabled={running} onClick={() => reset("replay")}><FlaskConical size={16} /> Replay</button>
            <button type="button" className={mode === "live" ? "mode active" : "mode"} aria-pressed={mode === "live"} disabled={running || replayOnly} onClick={() => reset("live")} title={replayOnly ? "Modo ao vivo disponível na instalação com backend privado." : "Executar com Groq"}><Radio size={16} /> Groq ao vivo</button>
          </div>
        </section>

        {info && <aside className="info-box">
          <strong>Sobre os dados da execução</strong>
          <p>O inspetor exibe eventos operacionais e decisões da política de roteamento. O replay usa dados sintéticos. No modo ao vivo, as mensagens são enviadas à Groq e a conversa fica na memória desta aba.</p>
          <a href={source + "/blob/main/README.md"} target="_blank" rel="noreferrer">Documentação do projeto</a>
        </aside>}

        <div className="mobile-tabs" aria-label="Painéis do playground">
          <button type="button" aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Conversa</button>
          <button type="button" aria-pressed={tab === "trace"} onClick={() => setTab("trace")}>Execução</button>
        </div>

        <div className="workspace" data-tab={tab}>
          <section className="panel chat-panel" aria-labelledby="chat-heading">
            <div className="panel-heading">
              <span className="panel-icon"><Braces size={20} /></span>
              <div><h2 id="chat-heading">Conversa</h2><p>{mode === "replay" ? "Ambiente de demonstração" : "Inferência com a Groq"}</p></div>
              <button type="button" className="icon-button align-right" title="Nova conversa" aria-label="Nova conversa" onClick={() => reset()} disabled={running}><Plus size={21} /></button>
            </div>

            <div className="chat-content" ref={chatScroll}>
              {!question && <div className="welcome">
                <div className="welcome-icon"><Sparkles size={32} strokeWidth={1.7} /></div>
                <h3>{mode === "replay" ? "Experimente uma execução" : "Converse com a Groq"}</h3>
                <p>{mode === "replay" ? "Escolha um cenário para ver como a solicitação percorre o gateway." : "Envie uma mensagem ou selecione o pedido fictício para acompanhar uma chamada de ferramenta."}</p>
                <div className="examples">
                  <button type="button" onClick={() => choose("order")}><Layers3 size={18} /><span>Rastrear pedido<small>Modelo e ferramenta em sequência</small></span><ChevronRight size={16} /></button>
                  {mode === "replay" && <button type="button" onClick={() => choose("recovery")}><Zap size={18} /><span>Simular erro 429<small>Recuperação após um limite temporário</small></span><ChevronRight size={16} /></button>}
                </div>
              </div>}

              {displayedHistory.map((message, index) => <div key={index} className={"message " + message.role}>{message.content}</div>)}
              {question && <div className="message user">{question}</div>}
              {question && (running || trace.answer) && <div className="assistant-block">
                <div className="assistant-label"><Sparkles size={15} /> {mode === "live" ? "Groq" : "Assistente · Replay"}</div>
                <div className="message assistant">{trace.answer || "Aguardando resposta…"}{running && <span className="cursor" aria-hidden="true" />}</div>
              </div>}
              {trace.error && <p className="error-banner" role="status"><TriangleAlert size={18} /> {errorMessages[trace.error] ?? "A execução terminou antes de concluir. Você pode tentar novamente."}</p>}
            </div>

            <div className="composer">
              <form onSubmit={submit} className="compose-form">
                {mode === "replay" ? <label className="select-wrap">
                  <span className="sr-only">Cenário</span>
                  <select value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)} disabled={running}>
                    <option value="order">Rastrear pedido</option>
                    <option value="recovery">Simular erro 429</option>
                  </select><ChevronDown size={16} />
                </label> : <label className="input-wrap">
                  <span className="sr-only">Sua mensagem</span>
                  <input placeholder="Escreva sua mensagem…" value={input} onChange={(event) => setInput(event.target.value)} maxLength={4000} disabled={running} />
                </label>}
                {running ? <button key="stop" type="button" aria-label="Parar execução" className="send" onClick={() => active.current?.abort()}><Square size={16} fill="currentColor" /></button> :
                  <button key="send" type="submit" aria-label={mode === "replay" ? "Executar replay" : "Enviar mensagem"} className="send" disabled={mode === "live" && !input.trim()}><Send size={19} /></button>}
              </form>
              <div className="composer-footer">
                <span><span className="status-dot" /> {mode === "replay" ? "Dados sintéticos" : "Groq · sessão temporária"}</span>
                {mode === "live" && <label><span className="sr-only">Perfil do modelo</span><select disabled={running} value={profile} onChange={(event) => setProfile(event.target.value as Profile)}><option value="tools">Ferramentas</option><option value="fast">Rápido</option></select></label>}
              </div>
            </div>
          </section>

          <section className="panel trace-panel" aria-labelledby="trace-heading">
            <div className="panel-heading">
              <span className="panel-icon trace-icon"><Network size={20} /></span>
              <div><h2 id="trace-heading">Mapa da execução</h2><p>Selecione uma etapa para ver os detalhes</p></div>
              <span role="status" className={"run-state" + (running ? " running" : "") + (trace.error ? " failed" : "")}><span className="status-dot" />{running ? "Em execução" : trace.error ? "Interrompida" : completed ? "Concluída" : "Pronto"}</span>
            </div>

            <div className="trace-content">
              <dl className="metrics">
                <div><dt><Clock3 size={14} /> Primeiro texto</dt><dd>{millis(trace.metrics?.firstTextMs)}</dd></div>
                <div><dt><Activity size={14} /> Tempo total</dt><dd>{millis(trace.metrics?.durationMs)}</dd></div>
                <div><dt><Coins size={14} /> Custo estimado</dt><dd>{money(trace.metrics?.costMicroUsd)}{trace.metrics?.usagePartial && trace.metrics.costMicroUsd != null ? "*" : ""}</dd></div>
              </dl>

              <ol className="graph">
                {graph.map((id) => {
                  const node = nodes[id];
                  const Icon = node.icon;
                  const stage = trace.stages.find((item) => item.id === id);
                  const state = stage?.state === "active" && trace.error ? "error" : stage?.state ?? "pending";
                  const isSelected = focused === id;
                  return <li key={id}>
                    <button type="button" className={"node " + state + (isSelected ? " inspected" : "")} aria-pressed={isSelected} onClick={() => setSelected(id)}>
                      <span className="node-icon"><Icon size={17} /></span>
                      <span className="node-text"><strong>{node.name}</strong><small>{stage?.model ?? node.subtitle}</small></span>
                      <span className="stage-state">
                        {state === "done" && <CircleCheck size={15} aria-label="Concluída" />}
                        {state === "error" && <TriangleAlert size={15} aria-label="Interrompida" />}
                        {state === "active" && <span className="pulse" aria-label="Em execução" />}
                        {state === "pending" && <span aria-label="Pendente">—</span>}
                        {state === "done" && stage?.durationMs != null && <span>{millis(stage.durationMs)}</span>}
                      </span>
                    </button>
                  </li>;
                })}
              </ol>

              <div className="stage-details">
                <div className="detail-title"><Braces size={16} /><strong>{nodes[focused].name}</strong><span>{trace.policy || "Aguardando execução"}</span></div>
                <p>{inspected?.detail ?? nodes[focused].subtitle}{inspected?.result ? " · " + inspected.result : ""}</p>
              </div>
              {trace.metrics && <p className="trace-totals">
                {trace.metrics.attempts} chamadas · {trace.metrics.inputTokens ?? "—"} tokens de entrada · {trace.metrics.outputTokens ?? "—"} de saída
                {trace.metrics.usagePartial ? " · Uso parcial" : ""}
              </p>}
            </div>
          </section>
        </div>

        <footer className="footer">
          <span><FlaskConical size={15} /> {mode === "replay" ? "Replay de demonstração" : "Execução ao vivo"}</span>
          <a href={source + "/blob/main/reports/Arquitetura%20do%20gateway%20de%20IA.md"} target="_blank" rel="noreferrer"><BookOpen size={15} /> Arquitetura do gateway</a>
        </footer>
      </main>
    </>
  );
}
