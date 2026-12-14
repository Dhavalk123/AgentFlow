import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  MarkerType,
  MiniMap,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  ReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import { Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import {
  WORKFLOW_NODE_TYPE_META,
  type EditorFlowEdge,
  type EditorFlowNode,
} from '../../lib/workflowUtils';
import { Button } from '../ui';
import { WorkflowFlowNode } from './WorkflowFlowNode';

const NODE_TYPES = {
  workflowNode: WorkflowFlowNode,
};

export interface WorkflowCanvasProps {
  nodes: EditorFlowNode[];
  edges: EditorFlowEdge[];
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  readOnly?: boolean;
  heightClassName?: string;
  onNodesChange?: OnNodesChange<EditorFlowNode>;
  onEdgesChange?: OnEdgesChange<EditorFlowEdge>;
  onConnect?: OnConnect;
  onSelectNode?: (nodeId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onRemoveEdge?: (edgeId: string) => void;
}

export function WorkflowCanvas({
  nodes,
  edges,
  selectedNodeId = null,
  selectedEdgeId = null,
  readOnly = false,
  heightClassName = 'h-[440px] lg:h-[560px]',
  onNodesChange,
  onEdgesChange,
  onConnect,
  onSelectNode,
  onSelectEdge,
  onRemoveEdge,
}: WorkflowCanvasProps) {
  const styledNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: node.id === selectedNodeId,
      })),
    [nodes, selectedNodeId],
  );

  const styledEdges = useMemo(
    () =>
      edges.map((edge) => {
        const branch = edge.data?.condition;
        const isSelected = edge.id === selectedEdgeId;
        const stroke = isSelected
          ? '#38bdf8'
          : branch === 'true'
            ? '#10b981'
            : branch === 'false'
              ? '#f59e0b'
              : '#64748b';
        return {
          ...edge,
          selected: isSelected,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 18,
            height: 18,
          },
          style: {
            stroke,
            strokeWidth: isSelected ? 2.5 : 2,
          },
          labelStyle: {
            fill: branch === 'true' ? '#6ee7b7' : branch === 'false' ? '#fcd34d' : '#cbd5e1',
            fontSize: 11,
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: '#0f172a',
            fillOpacity: 0.92,
          },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [edges, selectedEdgeId],
  );

  const isValidConnection = (connection: Connection | EditorFlowEdge): boolean => {
    if (!connection.source || !connection.target) return false;
    if (connection.source === connection.target) return false;
    const targetNode = nodes.find((n) => n.id === connection.target);
    if (targetNode?.data.nodeType === 'input') return false;
    return true;
  };

  return (
    <div
      className={`relative w-full ${heightClassName} rounded-xl border border-[rgba(148,163,184,0.18)] bg-[#0b1120] overflow-hidden`}
    >
      <ReactFlowProvider>
        <ReactFlow<EditorFlowNode, EditorFlowEdge>
          className="dark"
          nodes={styledNodes}
          edges={styledEdges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          minZoom={0.35}
          maxZoom={1.75}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          elementsSelectable
          deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
          isValidConnection={isValidConnection}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={(_, node) => {
            onSelectEdge?.(null);
            onSelectNode?.(node.id);
          }}
          onEdgeClick={(_, edge) => {
            onSelectEdge?.(edge.id);
          }}
          onPaneClick={() => {
            onSelectEdge?.(null);
            onSelectNode?.(null);
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1.2}
            color="rgba(148, 163, 184, 0.2)"
          />
          <Controls showInteractive={!readOnly} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(n) =>
              WORKFLOW_NODE_TYPE_META[(n.data as EditorFlowNode['data']).nodeType]?.accentColor ??
              '#818cf8'
            }
            maskColor="rgba(11, 17, 32, 0.72)"
            className="!bg-[#0f172a] !border !border-[rgba(148,163,184,0.2)] !rounded-lg"
          />
        </ReactFlow>
      </ReactFlowProvider>

      {!readOnly && selectedEdgeId && onRemoveEdge ? (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-2 rounded-lg border border-[rgba(148,163,184,0.26)] bg-[#0f172a]/95 px-3 py-1.5 text-xs shadow-lg">
          <span className="text-[#cbd5e1]">Connection selected</span>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={() => onRemoveEdge(selectedEdgeId)}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Remove Connection
          </Button>
        </div>
      ) : null}
    </div>
  );
}
