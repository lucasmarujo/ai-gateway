"use client";

import {
  Activity, BookOpen, Braces, Cable, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Coins, Copy, Database,
  FlaskConical, GitFork, Layers3, Network, Plus, Radio, Send, Square, TriangleAlert, Zap,
} from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import {
  applyEvent, emptyTrace, readRunStream,
  type ChatMessage, type Profile, type ResponseStyle, type RunEvent, type Trace,
} from "../lib/events";
import { playReplay, scenarioIds, scenarios, type Scenario } from "../lib/replay";
import { millis } from "./execution-diagram";
import ExecutionInspector from "./execution-inspector";

const replayOnly = process.env.NEXT_PUBLIC_REPLAY_ONLY === "1";
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const source = "https://github.com/lucasmarujo/ai-gateway";
const scenarioIcons = { order: Layers3, mcp: Cable, rag: Database, recovery: Zap };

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
  mcp_unavailable: "O servidor do catálogo MCP está indisponível neste ambiente.",
  mcp_tool_missing: "O catálogo MCP não anunciou a ferramenta esperada.",
  embedding_unavailable: "O serviço de embeddings está indisponível neste ambiente.",
  retrieval_unavailable: "O índice vetorial está indisponível neste ambiente.",
  cancelled: "Execução interrompida.",
};

function money(cost: number | null | undefined) {
  return cost == null ? "—" : (cost / 1_000_000).toLocaleString("en-US", {
    style: "currency", currency: "USD", minimumFractionDigits: 6, maximumFractionDigits: 6,
  });
}

export default function Playground() {
  const [mode, setMode] = useState<"replay" | "live">("replay");
  const [scenario, setScenario] = useState<Scenario>("order");
  const [profile, setProfile] = useState<Profile>("tools");
  const [style, setStyle] = useState<ResponseStyle>("balanced");
  const [copyStatus, setCopyStatus] = useState("");
  const [tab, setTab] = useState<"chat" | "trace">("chat");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [trace, setTrace] = useState<Trace>(emptyTrace);
  const [sourceFocus, setSourceFocus] = useState(0);
  const [running, setRunning] = useState(false);
  const [info, setInfo] = useState(false);
  const active = useRef<AbortController | null>(null);
  const mountVersion = useRef(0);
  const chatScroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chatScroll.current) chatScroll.current.scrollTop = chatScroll.current.scrollHeight;
  }, [trace.answer, question]);

  useEffect(() => {
    const version = ++mountVersion.current;
    return () => {
      queueMicrotask(() => {
        if (mountVersion.current === version) active.current?.abort();
      });
    };
  }, []);

  async function run(prompt: string, replayScenario = scenario, runProfile = profile) {
    if (!prompt.trim() || active.current) return;

    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setInput("");
    setQuestion(prompt);
    setTrace(emptyTrace());
    setSourceFocus(0);
    setCopyStatus("");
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
          body: JSON.stringify({ profile: runProfile, style, messages: outgoing }),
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
    setSourceFocus(0);
    setCopyStatus("");
  }

  function choose(nextScenario: Scenario) {
    setScenario(nextScenario);
    const runProfile = scenarios[nextScenario].profile;
    setProfile(runProfile);
    if (mode === "replay") void run(scenarios[nextScenario].prompt, nextScenario, runProfile);
    else setInput(scenarios[nextScenario].prompt);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(mode === "replay" ? scenarios[scenario].prompt : input.trim());
  }

  const completed = trace.metrics !== null;
  const runState = running ? "running" : trace.error ? "failed" : completed ? "complete" : "ready";
  const copied = copyStatus === "Resposta copiada";
  const lastAssistant = question && completed && mode === "live" ? 2 : 0;
  const displayedHistory = messages.slice(0, messages.length - lastAssistant);
  const flowProfile = trace.profile ?? (mode === "replay" ? scenarios[scenario].profile : profile);

  async function copyAnswer() {
    try {
      await navigator.clipboard.writeText(trace.answer);
      setCopyStatus("Resposta copiada");
    } catch {
      setCopyStatus("A cópia automática falhou.");
    }
  }

  return (
    <>
      <header className="site-header">
        <div className="shell topbar">
          <a className="brand" href={basePath + "/"} aria-label="AI Gateway, início">
            <img className="brand-mark" src={basePath + "/gateway-icon.webp"} alt="" width={36} height={36} />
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
          <h1>Playground</h1>
          <div className="mode-control" data-mode={mode} aria-label="Modo de execução">
            <button type="button" className={mode === "replay" ? "mode active" : "mode"} aria-pressed={mode === "replay"} disabled={running} onClick={() => reset("replay")}><FlaskConical size={16} /> Replay</button>
            <button type="button" className={mode === "live" ? "mode active" : "mode"} aria-pressed={mode === "live"} disabled={running || replayOnly} onClick={() => reset("live")} title={replayOnly ? "Modo ao vivo disponível na instalação com backend privado." : "Executar com Groq"}><Radio size={16} /> Groq ao vivo</button>
          </div>
        </section>

        {info && <aside className="info-box">
          <strong>Sobre os dados da execução</strong>
          <p>O inspetor exibe eventos operacionais e decisões da política de roteamento. O replay usa dados sintéticos. No modo ao vivo, as mensagens são enviadas à Groq e a conversa fica na memória desta aba.</p>
          <a href={source + "/blob/main/README.md"} target="_blank" rel="noreferrer">Documentação do projeto</a>
        </aside>}

        <div className="mobile-tabs" data-tab={tab} aria-label="Painéis do playground">
          <button type="button" aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>Conversa</button>
          <button type="button" aria-pressed={tab === "trace"} onClick={() => setTab("trace")}>Execução</button>
        </div>

        <div className="workspace" data-tab={tab}>
          <section className="panel chat-panel" aria-labelledby="chat-heading">
            <div className="panel-heading">
              <span className="panel-icon"><Braces size={20} /></span>
              <div><h2 id="chat-heading">Conversa</h2><p>{mode === "replay" ? "Ambiente de demonstração" : "Inferência com a Groq"}</p></div>
              <button type="button" className="icon-button align-right new-chat" title="Nova conversa" aria-label="Nova conversa" onClick={() => reset()} disabled={running}><Plus size={21} /></button>
            </div>

            <div className="chat-content" ref={chatScroll}>
              {!question && <div className="welcome">
                <h3>{mode === "replay" ? "Cenários" : "Sugestões"}</h3>
                <div className="examples">
                  {scenarioIds.filter((id) => mode === "replay" || id !== "recovery").map((id) => {
                    const Icon = scenarioIcons[id];
                    return <button key={id} type="button" onClick={() => choose(id)}><Icon size={18} /><span>{scenarios[id].label}<small>{scenarios[id].description}</small></span><ChevronRight size={16} /></button>;
                  })}
                </div>
              </div>}

              {displayedHistory.map((message, index) => <div key={index} className={"message " + message.role}>{message.content}</div>)}
              {question && <div className="message user message-enter">{question}</div>}
              {question && (running || trace.answer) && <div className="assistant-block">
                <div className="assistant-label">{mode === "live" ? "Groq" : "Resposta · Replay"}</div>
                <div className="message assistant">{trace.answer ? trace.answer.split(/(\[S\d+\]|【S\d+】)/g).map((fragment, index) => {
                  const cited = index % 2 === 1 && trace.sources.find((item) => item.id === fragment.slice(1, -1));
                  return cited ? <button key={index} type="button" className="citation" aria-label={"Ver fonte " + cited.id} onClick={() => {
                    setSourceFocus((value) => value + 1);
                    setTab("trace");
                    requestAnimationFrame(() => document.getElementById("retrieved-sources")?.scrollIntoView({ block: "nearest" }));
                  }}>{cited.id}</button> : fragment;
                }) : <>Aguardando resposta<span className="waiting-dots" aria-hidden="true"><i /><i /><i /></span></>}
                  {running && trace.answer && <span className="cursor" aria-hidden="true" />}</div>
                {!running && trace.answer && <div className="answer-actions">
                  <button type="button" className={copied ? "copied" : undefined} onClick={() => void copyAnswer()}>
                    {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copiada" : "Copiar resposta"}
                  </button>
                  {copyStatus && <span role="status" className={copied ? "sr-only" : undefined}>{copyStatus}</span>}
                </div>}
              </div>}
              {trace.error && <p className="error-banner" role="status"><TriangleAlert size={18} /> {errorMessages[trace.error] ?? "A execução terminou antes de concluir. Você pode tentar novamente."}</p>}
            </div>

            <div className="composer">
              <form onSubmit={submit} className="compose-form">
                {mode === "replay" ? <label className="select-wrap">
                  <span className="sr-only">Cenário</span>
                  <select value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)} disabled={running}>
                    {scenarioIds.map((id) => <option key={id} value={id}>{scenarios[id].label}</option>)}
                  </select><ChevronDown size={16} />
                </label> : <label className="input-wrap">
                  <span className="sr-only">Sua mensagem</span>
                  <textarea rows={1} placeholder="Escreva sua mensagem…" value={input} onChange={(event) => setInput(event.target.value)} maxLength={4000} disabled={running} onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }} />
                </label>}
                {running ? <button key="stop" type="button" aria-label="Parar execução" className="send" onClick={() => active.current?.abort()}><Square size={16} fill="currentColor" /></button> :
                  <button key="send" type="submit" aria-label={mode === "replay" ? "Executar replay" : "Enviar mensagem"} className="send" disabled={mode === "live" && !input.trim()}><Send size={19} /></button>}
              </form>
              <div className="composer-footer">
                <span><span className="status-dot" /> {mode === "replay" ? "Dados sintéticos" : "Groq · sessão temporária"}</span>
                {mode === "live" && <div className="composer-options">
                  <label><span className="sr-only">Perfil do modelo</span><select disabled={running} value={profile} onChange={(event) => setProfile(event.target.value as Profile)}>
                    <option value="fast">Rápido</option><option value="tools">Ferramentas</option><option value="mcp">MCP</option><option value="rag">RAG</option>
                  </select></label>
                  <label><span className="sr-only">Estilo da resposta</span><select disabled={running} value={style} onChange={(event) => setStyle(event.target.value as ResponseStyle)}>
                    <option value="precise">Preciso</option><option value="balanced">Equilibrado</option><option value="creative">Criativo</option>
                  </select></label>
                </div>}
              </div>
            </div>
          </section>

          <section className="panel trace-panel" aria-labelledby="trace-heading">
            <div className="panel-heading">
              <span className="panel-icon"><Network size={20} /></span>
              <div><h2 id="trace-heading">Mapa da execução</h2><p>{trace.policy ? trace.policy + " · " : ""}Chamadas entre componentes</p></div>
              <span role="status" className={"run-state " + runState}><span className="status-dot" />{running ? "Em execução" : trace.error ? "Interrompida" : completed ? "Concluída" : "Pronto"}</span>
            </div>

            <div className="trace-content">
              <dl className="metrics">
                <div><dt><Clock3 size={14} /> Primeiro texto</dt><dd className={completed ? "metric-ready" : undefined}>{millis(trace.metrics?.firstTextMs)}</dd></div>
                <div><dt><Activity size={14} /> Tempo total</dt><dd className={completed ? "metric-ready" : undefined}>{millis(trace.metrics?.durationMs)}</dd></div>
                <div><dt><Coins size={14} /> Custo estimado</dt><dd className={completed ? "metric-ready" : undefined}>{money(trace.metrics?.costMicroUsd)}{trace.metrics?.usagePartial && trace.metrics.costMicroUsd != null ? "*" : ""}</dd></div>
              </dl>

              <ExecutionInspector key={trace.runId + ":" + sourceFocus} trace={trace} prompt={question}
                profile={flowProfile} running={running} initialFocus={sourceFocus ? "retrieval" : undefined} />
              {trace.sources.length > 0 && <section className="source-panel" id="retrieved-sources" aria-label="Fontes recuperadas">
                <h3><Database size={15} /> Fontes recuperadas</h3>
                {trace.sources.map((item, index) => <details key={item.id} open={index === 0}>
                  <summary><ChevronRight className="source-chevron" size={14} aria-hidden="true" /><span className="source-id">{item.id}</span> {item.title}<span className="source-score">{item.score.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })} similaridade</span></summary>
                  <p>{item.excerpt}</p>
                </details>)}
              </section>}
              {trace.metrics && <p className="trace-totals">
                {trace.metrics.attempts} {trace.metrics.attempts === 1 ? "chamada" : "chamadas"} · {trace.metrics.inputTokens ?? "—"} tokens de entrada · {trace.metrics.outputTokens ?? "—"} de saída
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
