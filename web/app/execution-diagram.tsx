"use client";

import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow,
  type Edge, type Node, type NodeProps,
} from "@xyflow/react";
import {
  Activity, AudioWaveform, Cable, Database, GitBranch, Network, ScanSearch,
  ShieldCheck, Sparkles, Wrench, Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Stage, StepId, StepState } from "../lib/events";

export const stageDefinitions = {
  admission: { name: "Admissão", subtitle: "Sessão e orçamento", icon: ShieldCheck },
  route: { name: "Roteamento", subtitle: "Política de modelo", icon: GitBranch },
  inference: { name: "Inferência Groq", subtitle: "Chamada ao modelo", icon: Zap },
  retry: { name: "Recuperação", subtitle: "Nova tentativa", icon: Activity },
  tool: { name: "Ferramenta local", subtitle: "Catálogo fictício", icon: Wrench },
  mcp_discovery: { name: "Descoberta MCP", subtitle: "tools/list", icon: Network },
  mcp_call: { name: "Chamada MCP", subtitle: "tools/call", icon: Cable },
  embedding: { name: "Embeddings", subtitle: "Consulta em 384 dimensões", icon: ScanSearch },
  retrieval: { name: "Busca vetorial", subtitle: "Redis Search", icon: Database },
  generation: { name: "Geração final", subtitle: "Resposta fundamentada", icon: Sparkles },
  response: { name: "Resposta", subtitle: "Texto em streaming", icon: AudioWaveform },
};

export function millis(value: number | null | undefined) {
  if (value == null) return "—";
  return value >= 1000 ? (value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " s" : value + " ms";
}

type StepStatus = StepState | "pending";
type FlowStep = Node<{
  stepId: StepId;
  stage?: Stage;
  status: StepStatus;
  selected: boolean;
  onSelect: (id: StepId) => void;
}, "step">;

const statusLabels: Record<StepStatus, string> = {
  pending: "Aguardando", active: "Executando", done: "Concluída", error: "Interrompida",
};

const positions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };

function ExecutionNode({ data }: NodeProps<FlowStep>) {
  const { stepId, status, stage, selected, onSelect } = data;
  const definition = stageDefinitions[stepId];
  const Icon = definition.icon;
  return (
    <div className={"diagram-node " + status + (selected ? " inspected" : "")}>
      {Object.entries(positions).map(([id, position]) => <Handle key={id + "-in"} id={id} position={position} type="target" isConnectable={false} />)}
      {Object.entries(positions).map(([id, position]) => <Handle key={id + "-out"} id={id} position={position} type="source" isConnectable={false} />)}
      <button type="button" className="diagram-node-button nodrag nopan" aria-pressed={selected} onClick={() => onSelect(stepId)}>
        <span className="diagram-icon"><Icon size={17} /></span>
        <span className="diagram-copy"><strong>{definition.name}</strong><small>{definition.subtitle}</small></span>
        <span className="diagram-state"><span className="status-dot" />{statusLabels[status]}
          {status === "done" && stage?.durationMs != null && <span className="diagram-duration">{millis(stage.durationMs)}</span>}
        </span>
      </button>
    </div>
  );
}

const nodeTypes = { step: ExecutionNode };
const nodeWidth = 152;
const nodeHeight = 72;
const pitchX = 195;
const pitchY = 113;

export default function ExecutionDiagram({ graph, stages, selected, onSelect, failed }: {
  graph: StepId[];
  stages: Stage[];
  selected: StepId;
  onSelect: (id: StepId) => void;
  failed: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(3);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const wrapper = container.current;
    if (!wrapper) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width > 0) setColumns(width < 470 ? 2 : 3);
    });
    observer.observe(wrapper);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReduced(motion.matches);
    updateMotion();
    motion.addEventListener("change", updateMotion);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
    };
  }, []);

  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const flowNodes: FlowStep[] = graph.map((id, index) => {
    const row = Math.floor(index / columns);
    const offset = index % columns;
    const column = row % 2 === 0 ? offset : columns - 1 - offset;
    const stage = byId.get(id);
    const status = stage?.state === "active" && failed ? "error" : stage?.state ?? "pending";
    return {
      id, type: "step", position: { x: column * pitchX, y: row * pitchY }, width: nodeWidth, height: nodeHeight,
      data: { stepId: id, stage, status, selected: selected === id, onSelect },
    };
  });

  const edges: Edge[] = flowNodes.slice(1).map((target, index) => {
    const source = flowNodes[index];
    const vertical = source.position.y !== target.position.y;
    const right = target.position.x > source.position.x;
    const status = target.data.status;
    const color = status === "error" ? "#b65a4c" : status === "pending" ? "#9aada3" : "#16815c";
    return {
      id: source.id + "-" + target.id, source: source.id, target: target.id,
      sourceHandle: vertical ? "bottom" : right ? "right" : "left",
      targetHandle: vertical ? "top" : right ? "left" : "right",
      type: "smoothstep", animated: status === "active" && !reduced,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color },
      style: { stroke: color, strokeWidth: status === "active" ? 2.7 : 1.6, strokeDasharray: status === "pending" ? "4 4" : undefined },
    };
  });

  const rows = Math.ceil(graph.length / columns);
  return (
    <div className="diagram" ref={container} style={{ height: Math.max(268, rows * pitchY + 30) }} aria-label="Diagrama de execução">
      <ReactFlow
        key={columns + ":" + graph.join(",")}
        nodes={flowNodes} edges={edges} nodeTypes={nodeTypes}
        nodesDraggable={false} nodesConnectable={false} nodesFocusable={false}
        edgesFocusable={false} elementsSelectable={false} fitView fitViewOptions={{ padding: .18, maxZoom: 1 }}
        minZoom={.32} maxZoom={1.9} zoomOnScroll={false} preventScrolling={false}
        attributionPosition="bottom-left"
      >
        <Background variant={BackgroundVariant.Dots} color="#c7d8ce" gap={15} size={1.1} />
        <Controls showInteractive={false} position={columns === 2 ? "top-right" : "bottom-right"}
          orientation={columns === 2 ? "horizontal" : "vertical"} aria-label="Controles do diagrama" />
      </ReactFlow>
    </div>
  );
}
