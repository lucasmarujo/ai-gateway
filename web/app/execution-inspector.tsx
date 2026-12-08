"use client";

import { ArrowDownLeft, ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleX, Radio } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Profile, Trace, TraceData, TraceMark } from "../lib/events";
import ExecutionDiagram, { componentLabels, direction, millis, operations, type ComponentId } from "./execution-diagram";

type Selection = { component: ComponentId; sequence?: number };

function phase(mark: TraceMark) {
  if (mark.state === "error") return "Erro";
  if (mark.operation === "request") return "Envio";
  if (mark.operation === "response") return mark.state === "active" ? "Streaming" : "Entrega";
  if (mark.operation === "route") return "Decisão";
  return mark.state === "active" ? "Chamada" : "Retorno";
}

function Payload({ title, data }: { title: string; data?: TraceData }) {
  const json = data && Object.values(data).some((item) => item != null)
    ? JSON.stringify(data, (_, item) => item == null ? undefined : item, 2)
    : null;

  return <section className="io-payload" aria-label={title}>
    <h4>{title}</h4>
    {json ? <pre>{json}</pre> : <p>Aguardando dados desta etapa.</p>}
  </section>;
}

export default function ExecutionInspector({ trace, prompt, profile, running, initialFocus }: {
  trace: Trace;
  prompt: string;
  profile: Profile;
  running: boolean;
  initialFocus?: TraceMark["operation"];
}) {
  const [selection, setSelection] = useState<Selection | null>(() => initialFocus
    ? { component: operations[initialFocus].component, sequence: trace.marks.findLast((mark) => mark.operation === initialFocus)?.sequence }
    : null);
  const timeline = useRef<HTMLOListElement>(null);
  const position = selection?.sequence == null ? -1 : trace.marks.findIndex((mark) => mark.sequence === selection.sequence);
  const current = selection === null ? trace.marks.at(-1) : trace.marks[position];
  const component = selection?.component ?? (current ? operations[current.operation].component : "gateway");
  const stage = trace.stages.find((item) => item.id === current?.operation);
  const related = Array.from(new Set(trace.marks.filter((mark) => operations[mark.operation].component === component).map((mark) => mark.operation)));
  const currentIndex = selection === null ? trace.marks.length - 1 : position;
  const activeSequence = current?.sequence;

  useEffect(() => {
    const list = timeline.current;
    if (!list) return;
    if (selection === null) {
      list.scrollTop = list.scrollHeight;
      return;
    }
    const activeRow = list.querySelector('[aria-current="step"]');
    if (!activeRow) return;
    const listBounds = list.getBoundingClientRect();
    const rowBounds = activeRow.getBoundingClientRect();
    if (rowBounds.top < listBounds.top) list.scrollTop += rowBounds.top - listBounds.top;
    if (rowBounds.bottom > listBounds.bottom) list.scrollTop += rowBounds.bottom - listBounds.bottom;
  }, [activeSequence, selection]);

  const selectComponent = useCallback((id: ComponentId) => {
    const last = trace.marks.findLast((mark) => operations[mark.operation].component === id);
    setSelection({ component: id, sequence: last?.sequence });
  }, [trace.marks]);

  function selectMark(mark: TraceMark) {
    setSelection({ component: operations[mark.operation].component, sequence: mark.sequence });
  }

  function navigate(offset: number) {
    const mark = trace.marks[currentIndex + offset];
    if (mark) selectMark(mark);
  }

  const serviceInput = stage?.model && (component === "groq" || component === "embeddings")
    ? { model: stage.model, ...stage.input } : stage?.input;
  const input = current?.operation === "request"
    ? { message: prompt, profile }
    : component === "groq" && current ? { ...serviceInput, userMessage: prompt }
    : current?.operation === "embedding" ? { ...serviceInput, query: prompt.trim().slice(0, 2000) }
    : serviceInput;
  const output = current?.operation === "request" ? { received: true, policy: trace.policy }
    : current?.operation === "response" ? { ...stage?.output, message: trace.answer || null, error: trace.error }
    : component === "groq" && stage?.output?.kind === "Texto em streaming" ? { ...stage.output, text: trace.answer }
    : stage?.output ?? (stage?.result ? { result: stage.result } : undefined);

  return <>
    <ExecutionDiagram profile={profile} selected={component} mark={current} following={running && selection === null} onSelect={selectComponent} />
    <div className="execution-review">
      <section className="execution-timeline" aria-label="Sequência de chamadas">
        <div className="review-heading">
          <h3>Sequência</h3>
          <div className="sequence-controls">
            <button type="button" className="icon-button" aria-label="Evento anterior" disabled={currentIndex <= 0} onClick={() => navigate(-1)}><ChevronLeft size={16} /></button>
            <button type="button" className="icon-button" aria-label="Próximo evento" disabled={currentIndex < 0 || currentIndex >= trace.marks.length - 1} onClick={() => navigate(1)}><ChevronRight size={16} /></button>
            <button type="button" className="follow-button" data-active={running && selection === null} aria-pressed={selection === null} onClick={() => setSelection(null)}><Radio size={14} /> Seguir</button>
          </div>
        </div>
        {trace.marks.length === 0 && <p className="review-empty">Envie uma mensagem para acompanhar as chamadas.</p>}
        <ol ref={timeline} className="sequence-list">
          {trace.marks.map((mark) => {
            const [from, to] = direction(mark);
            const Kind = mark.state === "error" ? CircleX : from === "gateway" ? ArrowUpRight : ArrowDownLeft;
            return <li key={mark.sequence}>
              <button type="button" className={"sequence-item " + (mark.state === "error" ? "sequence-error" : "")}
                aria-current={mark.sequence === activeSequence ? "step" : undefined} onClick={() => selectMark(mark)}>
                <span className="sequence-icon"><Kind size={15} /></span>
                <span className="sequence-data">
                  <strong>{componentLabels[from]}{from !== to && <> <ArrowRight size={12} /> {componentLabels[to]}</>}</strong>
                  <small>{phase(mark)} · {operations[mark.operation].label}</small>
                </span>
                <time>{millis(mark.timeMs)}</time>
              </button>
            </li>;
          })}
        </ol>
      </section>

      <section className="execution-io" aria-label="Entrada e saída do nó">
        <div className="review-heading">
          <h3>{componentLabels[component]}</h3>
          {stage?.durationMs != null && <time>{millis(stage.durationMs)}</time>}
        </div>
        {related.length > 1 && <div className="operation-picker" aria-label="Operações do nó">
          {related.map((operation) => <button key={operation} type="button" aria-pressed={current?.operation === operation}
            onClick={() => {
              const mark = trace.marks.findLast((item) => item.operation === operation);
              if (mark) selectMark(mark);
            }}>{operations[operation].label}</button>)}
        </div>}
        <div key={current?.sequence ?? component} className="io-content">
          <p className="io-detail">{current?.detail ?? "Os dados aparecem quando o nó recebe uma chamada."}</p>
          <div className="io-grid">
            <Payload title="Entrada" data={input} />
            <Payload title="Saída" data={output} />
          </div>
        </div>
      </section>
    </div>
  </>;
}
