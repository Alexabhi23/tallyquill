'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Circle,
  Loader2,
  Pause,
  RotateCcw,
} from 'lucide-react';
import type { GraphNodeId, GraphNodeStatus } from '@/lib/types';

export interface GraphNodeItem {
  id: GraphNodeId;
  label: string;
  status: GraphNodeStatus;
}

export const DEFAULT_GRAPH_NODES: Array<{ id: GraphNodeId; label: string }> = [
  { id: 'intake', label: 'Intake' },
  { id: 'check_clarity', label: 'Clarity' },
  { id: 'clarify', label: 'Clarify' },
  { id: 'plan', label: 'Plan' },
  { id: 'plan_approval', label: 'Approval' },
  { id: 'fetch', label: 'Fetch' },
  { id: 'filter_rel', label: 'Filter' },
  { id: 'broaden', label: 'Broaden' },
  { id: 'analyse_batch', label: 'Analyse' },
  { id: 'stats', label: 'Stats' },
  { id: 'brief', label: 'Brief' },
  { id: 'verify', label: 'Verify' },
];

export interface GraphStripProps {
  nodes: GraphNodeItem[];
  selectedNode: GraphNodeId | null;
  onSelectNode: (nodeId: GraphNodeId | null) => void;
  retries?: number;
  className?: string;
}

const NODE_STYLE: Record<GraphNodeStatus, string> = {
  idle: 'bg-paper text-ink',
  running: 'bg-blue text-[#111111] shadow-sm',
  paused: 'bg-yellow text-[#111111] shadow-sm',
  done: 'bg-green text-[#111111]',
  failed: 'bg-red text-[#111111]',
};

function StatusIcon({ status }: { status: GraphNodeStatus }) {
  switch (status) {
    case 'running':
      return <Loader2 className="w-[14px] h-[14px] animate-spin motion-reduce:animate-none" aria-hidden="true" />;
    case 'paused':
      return <Pause className="w-[14px] h-[14px]" aria-hidden="true" />;
    case 'done':
      return <Check className="w-[14px] h-[14px]" aria-hidden="true" />;
    case 'failed':
      return <AlertTriangle className="w-[14px] h-[14px]" aria-hidden="true" />;
    default:
      return <Circle className="w-[12px] h-[12px]" aria-hidden="true" />;
  }
}

export function GraphStrip({
  nodes,
  selectedNode,
  onSelectNode,
  retries = 0,
  className = '',
}: GraphStripProps) {
  const prefersReduced = useReducedMotion();

  const activeNode = nodes.find(
    (n) => n.status === 'running' || n.status === 'paused',
  );

  return (
    <div
      className={[
        'bg-card border-3 border-ink shadow-md p-16 sm:p-24',
        className,
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-12 mb-12">
        <div className="flex items-center gap-12">
          <span className="text-label uppercase text-ink-soft">
            LangGraph Pipeline
          </span>
          <span
            aria-live="polite"
            className="font-mono text-[12px] text-ink font-medium"
          >
            {activeNode
              ? `${activeNode.label}: ${activeNode.status}`
              : 'Pipeline status ready'}
          </span>
        </div>

        <div className="flex items-center gap-8">
          {retries > 0 ? (
            <span className="inline-flex items-center gap-4 px-8 py-4 border-2 border-ink bg-orange text-[#111111] font-mono text-[11px] font-bold">
              <RotateCcw className="w-[12px] h-[12px]" aria-hidden="true" />
              Broaden retries: {retries}/2
            </span>
          ) : null}
          {selectedNode ? (
            <button
              type="button"
              onClick={() => onSelectNode(null)}
              className="min-h-[44px] px-12 font-mono text-[12px] underline text-blue-text font-bold"
            >
              Show all logs
            </button>
          ) : null}
        </div>
      </div>

      <div
        role="region"
        aria-label="Execution graph nodes"
        className="overflow-x-auto pb-8"
      >
        <div className="inline-flex items-center gap-4 min-w-max py-8">
          {nodes.map((node, index) => {
            const isSelected = selectedNode === node.id;
            const isRunning = node.status === 'running';
            const isPaused = node.status === 'paused';

            return (
              <React.Fragment key={node.id}>
                <div className="relative flex flex-col items-center">
                  <motion.button
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${node.label} (${node.status})`}
                    onClick={() =>
                      onSelectNode(isSelected ? null : node.id)
                    }
                    animate={
                      prefersReduced
                        ? undefined
                        : isRunning
                          ? { y: [0, -4, 0] }
                          : isPaused
                            ? { scale: [1, 1.03, 1] }
                            : { y: 0, scale: 1 }
                    }
                    transition={
                      isRunning || isPaused
                        ? { repeat: Infinity, duration: 1.1, ease: 'easeInOut' }
                        : { duration: 0.15 }
                    }
                    className={[
                      'inline-flex items-center gap-8 min-h-[44px] px-12 py-8',
                      'border-3 border-ink font-mono text-[12px] font-bold whitespace-nowrap',
                      'cursor-pointer transition-transform',
                      NODE_STYLE[node.status],
                      isSelected
                        ? 'ring-2 ring-blue ring-offset-2 ring-offset-card'
                        : '',
                    ].join(' ')}
                  >
                    <StatusIcon status={node.status} />
                    <span>{node.label}</span>
                  </motion.button>

                  {/* Looping broaden retry indicator between filter_rel & broaden */}
                  {node.id === 'broaden' ? (
                    <div
                      aria-label="Broaden retry loop up to 2 attempts"
                      className="mt-4 inline-flex items-center gap-4 px-8 py-[2px] border-2 border-dashed border-ink bg-paper font-mono text-[10px] text-ink-soft"
                    >
                      <RotateCcw className="w-[10px] h-[10px]" aria-hidden="true" />
                      <span>loop ≤2</span>
                    </div>
                  ) : null}
                </div>

                {index < nodes.length - 1 ? (
                  <ArrowRight
                    className="w-[16px] h-[16px] text-ink shrink-0"
                    aria-hidden="true"
                  />
                ) : null}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}
