"use client";

import {
  Background, BaseEdge, Controls, getSmoothStepPath, Handle, MarkerType, Position, ReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from "@xyflow/react";
import { Cable, Database, MessageSquare, Network, ScanSearch, Wrench, Zap } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import type { Profile, TraceMark } from "../lib/events";

export const componentLabels = {
  chat: "Chat", gateway: "AI Gateway", groq: "Groq", redis: "Redis",
  mcp: "Servidor MCP", embeddings: "Embeddings", catalog: "Catálogo local",
};

export type ComponentId = keyof typeof componentLabels;

export const operations: Record<TraceMark["operation"], { component: ComponentId; label: string }> = {
  request: { component: "chat", label: "Mensagem do chat" },
  response: { component: "chat", label: "Resposta ao chat" },
  admission: { component: "redis", label: "Admissão e orçamento" },
  route: { component: "gateway", label: "Seleção de modelo" },
  inference: { component: "groq", label: "Inferência inicial" },
  retry: { component: "groq", label: "Nova tentativa" },
  generation: { component: "groq", label: "Geração final" },
  embedding: { component: "embeddings", label: "Vetorização da consulta" },
  retrieval: { component: "redis", label: "Busca vetorial" },
  mcp_discovery: { component: "mcp", label: "tools/list" },
  mcp_call: { component: "mcp", label: "tools/call" },
  tool: { component: "catalog", label: "Consulta de pedido" },
};

const componentDetails = {
  chat: { label: "Mensagem e resposta", icon: MessageSquare },
  gateway: { label: "Roteamento e orquestração", icon: Network },
  groq: { label: "Inferência", icon: Zap },
  redis: { label: "Cotas e busca vetorial", icon: Database },
  mcp: { label: "Catálogo remoto", icon: Cable },
  embeddings: { label: "Modelo multilíngue", icon: ScanSearch },
  catalog: { label: "Ferramenta local", icon: Wrench },
};

export function millis(value: number | null | undefined) {
  if (value == null) return "—";
  return value >= 1000 ? (value / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " s" : value + " ms";
}

export function direction(mark: TraceMark): [ComponentId, ComponentId] {
  const { component } = operations[mark.operation];
  if (mark.operation === "request") return ["chat", "gateway"];
  if (mark.operation === "response") return ["gateway", "chat"];
  if (mark.state === "active") return ["gateway", component];
  return [component, "gateway"];
}

type FlowComponent = Node<{
  component: ComponentId;
  signal?: number;
  selected: boolean;
  onSelect: (component: ComponentId) => void;
}, "component">;

const positions = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom };
type Side = keyof typeof positions;
type ComponentLayout = Record<ComponentId, readonly [number, number, Side, Side]>;

function FlowComponentNode({ data }: NodeProps<FlowComponent>) {
  const { component, signal, selected, onSelect } = data;
  const definition = componentDetails[component];
  const Icon = definition.icon;
  return (
    <div className={"topology-node " + component + (signal == null ? "" : " active")}>
      {Object.entries(positions).map(([side, position]) => <Handle key={side + "-in"} id={side} position={position} type="target" isConnectable={false} />)}
      {Object.entries(positions).map(([side, position]) => <Handle key={side + "-out"} id={side} position={position} type="source" isConnectable={false} />)}
      <button type="button" className="topology-node-button nodrag nopan" aria-pressed={selected} onClick={() => onSelect(component)}>
        {signal != null && <span key={signal} className="topology-signal" aria-hidden="true" />}
        <span className="topology-icon"><Icon size={18} /></span>
        <span className="topology-name"><strong>{componentLabels[component]}</strong><small>{definition.label}</small></span>
      </button>
    </div>
  );
}

type TrafficEdge = Edge<{ signal?: number; following: boolean; color: string }, "traffic">;

function FlowTrafficEdge({ id, sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, markerEnd, style, data }: EdgeProps<TrafficEdge>) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  return <>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} className="traffic-edge" />
    {data?.signal != null && <g key={data.signal} className="traffic-signal" aria-hidden="true" pointerEvents="none">
      <path d={path} fill="none" stroke={data.color} strokeWidth={5} className="traffic-halo" />
      <circle r={3.5} opacity={0} fill={data.color} stroke="#fff" strokeWidth={1.25} className="traffic-packet">
        <animateMotion path={path} dur="440ms" repeatCount={data.following ? "indefinite" : 1} />
        <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.16;0.82;1" dur="440ms"
          repeatCount={data.following ? "indefinite" : 1} />
      </circle>
    </g>}
  </>;
}

const nodeTypes = { component: FlowComponentNode };
const edgeTypes = { traffic: FlowTrafficEdge };
const fitViewOptions = { padding: "14px", maxZoom: 1 } as const;
const desktop = {
  gateway: [264, 140, "top", "bottom"], chat: [264, 0, "top", "bottom"],
  groq: [528, 140, "right", "left"], redis: [0, 140, "left", "right"],
  embeddings: [264, 280, "bottom", "top"], mcp: [264, 280, "bottom", "top"], catalog: [264, 280, "bottom", "top"],
} as const satisfies ComponentLayout;
const compact = {
  ...desktop,
  gateway: [115, 135, "top", "bottom"], chat: [115, 0, "top", "bottom"],
  groq: [230, 255, "right", "top"], redis: [0, 255, "left", "top"],
  embeddings: [115, 365, "bottom", "top"], mcp: [115, 365, "bottom", "top"], catalog: [115, 365, "bottom", "top"],
} as const satisfies ComponentLayout;

export default memo(function ExecutionDiagram({ profile, selected, mark, following, onSelect }: {
  profile: Profile;
  selected: ComponentId;
  mark?: TraceMark;
  following: boolean;
  onSelect: (component: ComponentId) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setNarrow(entry.contentRect.width < 540);
    });
    observer.observe(container.current);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => { observer.disconnect(); media.removeEventListener("change", update); };
  }, []);

  const components: ComponentId[] = ["chat", "redis", "gateway", "groq"];
  if (profile === "rag") components.push("embeddings");
  if (profile === "mcp") components.push("mcp");
  if (profile === "tools") components.push("catalog");
  const layout = narrow ? compact : desktop;
  const path = mark && direction(mark);
  const nodes: FlowComponent[] = components.map((component) => {
    const [x, y] = layout[component];
    return {
      id: component, type: "component", position: { x, y }, width: 166, height: 54,
      data: { component, signal: path?.includes(component) ? mark?.sequence : undefined, selected: selected === component, onSelect },
    };
  });

  const edges: TrafficEdge[] = components.filter((id) => id !== "gateway").map((id) => {
    const [, , gatewaySide, componentSide] = layout[id];
    const selectedPath = path?.includes(id) && path?.includes("gateway");
    const inbound = selectedPath && path?.[0] === id;
    const returning = mark?.operation === "response" || mark?.state === "done";
    const color = mark?.state === "error" ? "#b64337" : returning ? "#0e7852" : "#255bd1";
    const source = inbound ? id : "gateway";
    const target = inbound ? "gateway" : id;
    return {
      id, source, target, ariaLabel: componentLabels[source] + " para " + componentLabels[target],
      sourceHandle: inbound ? componentSide : gatewaySide, targetHandle: inbound ? gatewaySide : componentSide,
      type: "traffic",
      data: { signal: selectedPath && !reducedMotion ? mark?.sequence : undefined, following, color },
      markerEnd: selectedPath ? { type: MarkerType.ArrowClosed, width: 17, height: 17, color } : undefined,
      style: { stroke: selectedPath ? color : "#c7cdd7", strokeWidth: selectedPath ? 2.4 : 1.3 },
      zIndex: selectedPath ? 1 : 0,
    };
  });

  return (
    <div ref={container} className="diagram" aria-label="Diagrama de execução">
      <ReactFlow key={profile + ":" + narrow} className="light" nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false}
        elementsSelectable={false} fitView fitViewOptions={fitViewOptions}
        minZoom={.35} maxZoom={2} zoomOnScroll={false} preventScrolling={false} attributionPosition="bottom-left">
        <Background color="#dce1e9" gap={20} size={1.1} />
        <Controls showInteractive={false} position="top-right" orientation="horizontal" aria-label="Controles do diagrama"
          fitViewOptions={{ ...fitViewOptions, duration: reducedMotion ? 0 : 260 }} />
      </ReactFlow>
    </div>
  );
});
