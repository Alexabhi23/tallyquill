'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from 'react';
import {
  normalizeBrief,
  normalizeStats,
  resumeRunStream,
  startRunStream,
} from '@/lib/api';
import {
  DEFAULT_GRAPH_NODES,
  type GraphNodeItem,
} from '@/components/ui/GraphStrip';
import type {
  BriefData,
  GraphNodeId,
  GraphNodeStatus,
  HireRequest,
  InterruptPayload,
  LogEntry,
  RunDetail,
  RunStats,
  RunStatus,
  SSEEvent,
} from '@/lib/types';

export interface LiveRunState {
  id: string;
  status: RunStatus;
  nodes: Record<GraphNodeId, GraphNodeStatus>;
  logs: LogEntry[];
  interrupt: InterruptPayload | null;
  brief: BriefData | null;
  stats: RunStats | null;
  runNotes: string[];
  retries: number;
  error: string | null;
  isStreaming: boolean;
}

function createInitialNodeMap(): Record<GraphNodeId, GraphNodeStatus> {
  const map = {} as Record<GraphNodeId, GraphNodeStatus>;
  for (const item of DEFAULT_GRAPH_NODES) {
    map[item.id] = 'idle';
  }
  return map;
}

export function toGraphNodeItems(
  nodeMap?: Record<GraphNodeId, GraphNodeStatus>,
): GraphNodeItem[] {
  const source = nodeMap ?? createInitialNodeMap();
  return DEFAULT_GRAPH_NODES.map((n) => ({
    id: n.id,
    label: n.label,
    status: source[n.id] ?? 'idle',
  }));
}

function createEmptyRunState(id: string): LiveRunState {
  return {
    id,
    status: 'running',
    nodes: createInitialNodeMap(),
    logs: [],
    interrupt: null,
    brief: null,
    stats: null,
    runNotes: [],
    retries: 0,
    error: null,
    isStreaming: true,
  };
}

interface RunStreamContextValue {
  runs: Record<string, LiveRunState>;
  startRun: (request: HireRequest) => Promise<string>;
  resumeRun: (runId: string, resume: unknown) => Promise<void>;
  hydrateFromDetail: (detail: RunDetail) => void;
}

const RunStreamContext = createContext<RunStreamContextValue | null>(null);

export function RunStreamProvider({ children }: { children: React.ReactNode }) {
  const [runs, setRuns] = useState<Record<string, LiveRunState>>({});
  const controllersRef = useRef<Record<string, AbortController>>({});

  const applyEventToRun = useCallback(
    (runId: string, ev: SSEEvent) => {
      const nowIso = new Date().toISOString();

      setRuns((prev) => {
        const current = prev[runId] ?? createEmptyRunState(runId);
        const nextNodes = { ...current.nodes };
        let nextLogs = current.logs;
        let nextStatus = current.status;
        let nextInterrupt = current.interrupt;
        let nextBrief = current.brief;
        let nextStats = current.stats;
        let nextNotes = current.runNotes;
        let nextRetries = current.retries;
        let nextError = current.error;
        let nextStreaming = current.isStreaming;

        const appendLog = (
          node: string,
          message: string,
          timestamp?: string,
          level: 'info' | 'warn' | 'error' = 'info',
        ) => {
          nextLogs = [
            ...nextLogs,
            {
              id: `${Date.now()}-${nextLogs.length}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: timestamp || nowIso,
              node,
              message,
              level,
            },
          ];
        };

        switch (ev.event) {
          case 'run_started': {
            nextStatus = 'running';
            nextStreaming = true;
            appendLog('system', 'Run started');
            break;
          }
          case 'node_start': {
            const nodeId = ev.data.node as GraphNodeId;
            if (nodeId in nextNodes) {
              nextNodes[nodeId] = 'running';
            }
            if (nodeId === 'broaden') {
              nextRetries = Math.min(2, current.retries + 1);
            }
            if (ev.data.message) {
              appendLog(ev.data.node, ev.data.message, ev.data.timestamp);
            }
            break;
          }
          case 'node_end': {
            const nodeId = ev.data.node as GraphNodeId;
            if (nodeId in nextNodes) {
              nextNodes[nodeId] =
                ev.data.status === 'failed' ? 'failed' : 'done';
            }
            if (ev.data.message) {
              appendLog(ev.data.node, ev.data.message, ev.data.timestamp);
            }
            break;
          }
          case 'log': {
            appendLog(
              ev.data.node || 'system',
              ev.data.message,
              ev.data.timestamp,
              ev.data.level || 'info',
            );
            break;
          }
          case 'interrupt': {
            nextStatus = 'paused';
            nextStreaming = false;
            const rawData = ev.data as Record<string, unknown>;
            const unwrapped = (
              rawData.payload && typeof rawData.payload === 'object'
                ? rawData.payload
                : rawData
            ) as InterruptPayload;
            nextInterrupt = unwrapped;
            const pausedNode: GraphNodeId =
              unwrapped.type === 'clarify' ? 'clarify' : 'plan_approval';
            if (pausedNode in nextNodes) {
              nextNodes[pausedNode] = 'paused';
            }
            appendLog(
              pausedNode,
              unwrapped.type === 'clarify'
                ? 'Paused for clarifying answers'
                : 'Paused for search plan approval',
              nowIso,
              'warn',
            );
            break;
          }
          case 'complete': {
            nextStatus = 'completed';
            nextStreaming = false;
            nextInterrupt = null;
            if (ev.data.brief) {
              nextBrief = normalizeBrief(ev.data.brief) ?? ev.data.brief;
            }
            if (ev.data.stats) {
              nextStats = normalizeStats(ev.data.stats) ?? ev.data.stats;
            }
            if (ev.data.run_notes) nextNotes = ev.data.run_notes;
            for (const key of Object.keys(nextNodes) as GraphNodeId[]) {
              if (nextNodes[key] === 'running' || nextNodes[key] === 'paused') {
                nextNodes[key] = 'done';
              }
            }
            appendLog('verify', 'Brief verified and completed', nowIso);
            break;
          }
          case 'error': {
            nextStatus = 'failed';
            nextStreaming = false;
            nextError = ev.data.message || 'Run failed';
            if (ev.data.node && ev.data.node in nextNodes) {
              nextNodes[ev.data.node as GraphNodeId] = 'failed';
            }
            appendLog(
              ev.data.node || 'system',
              nextError,
              nowIso,
              'error',
            );
            break;
          }
        }

        return {
          ...prev,
          [runId]: {
            id: runId,
            status: nextStatus,
            nodes: nextNodes,
            logs: nextLogs,
            interrupt: nextInterrupt,
            brief: nextBrief,
            stats: nextStats,
            runNotes: nextNotes,
            retries: nextRetries,
            error: nextError,
            isStreaming: nextStreaming,
          },
        };
      });
    },
    [],
  );

  const startRun = useCallback(
    async (request: HireRequest): Promise<string> => {
      const controller = new AbortController();

      return new Promise<string>((resolve, reject) => {
        let activeRunId: string | null = null;
        let resolved = false;

        startRunStream(
          request,
          (ev) => {
            if (ev.event === 'run_started' && ev.data.run_id) {
              activeRunId = ev.data.run_id;
              controllersRef.current[activeRunId] = controller;
              setRuns((prev) => ({
                ...prev,
                [activeRunId!]: createEmptyRunState(activeRunId!),
              }));
              applyEventToRun(activeRunId, ev);
              if (!resolved) {
                resolved = true;
                resolve(activeRunId);
              }
              return;
            }

            if (activeRunId) {
              applyEventToRun(activeRunId, ev);
            } else if (ev.event === 'error' && !resolved) {
              resolved = true;
              reject(new Error(ev.data.message || 'Failed to start run'));
            }
          },
          controller.signal,
        )
          .then(() => {
            if (activeRunId) {
              setRuns((prev) => {
                const curr = prev[activeRunId!];
                if (!curr) return prev;
                return {
                  ...prev,
                  [activeRunId!]: { ...curr, isStreaming: false },
                };
              });
            }
            if (!resolved) {
              resolved = true;
              reject(new Error('Stream ended before run_started event'));
            }
          })
          .catch((err) => {
            if (activeRunId) {
              applyEventToRun(activeRunId, {
                event: 'error',
                data: {
                  message:
                    err instanceof Error ? err.message : 'Stream disconnected',
                },
              });
            }
            if (!resolved) {
              resolved = true;
              reject(err);
            }
          });
      });
    },
    [applyEventToRun],
  );

  const resumeRun = useCallback(
    async (runId: string, resume: unknown): Promise<void> => {
      controllersRef.current[runId]?.abort();
      const controller = new AbortController();
      controllersRef.current[runId] = controller;

      setRuns((prev) => {
        const curr = prev[runId] ?? createEmptyRunState(runId);
        const nextNodes = { ...curr.nodes };
        if (nextNodes.clarify === 'paused') nextNodes.clarify = 'done';
        if (nextNodes.plan_approval === 'paused')
          nextNodes.plan_approval = 'done';

        return {
          ...prev,
          [runId]: {
            ...curr,
            status: 'running',
            nodes: nextNodes,
            interrupt: null,
            error: null,
            isStreaming: true,
          },
        };
      });

      try {
        await resumeRunStream(
          runId,
          resume,
          (ev) => applyEventToRun(runId, ev),
          controller.signal,
        );
      } catch (err) {
        applyEventToRun(runId, {
          event: 'error',
          data: {
            message: err instanceof Error ? err.message : 'Resume failed',
          },
        });
        throw err;
      } finally {
        setRuns((prev) => {
          const curr = prev[runId];
          if (!curr) return prev;
          return {
            ...prev,
            [runId]: { ...curr, isStreaming: false },
          };
        });
      }
    },
    [applyEventToRun],
  );

  const hydrateFromDetail = useCallback((detail: RunDetail) => {
    setRuns((prev) => {
      const existing = prev[detail.id];
      if (existing?.isStreaming) return prev;

      const nodeMap = existing ? { ...existing.nodes } : createInitialNodeMap();

      if (detail.status === 'completed') {
        for (const n of DEFAULT_GRAPH_NODES) {
          if (n.id !== 'clarify' && n.id !== 'broaden') {
            nodeMap[n.id] = 'done';
          }
        }
      } else if (detail.status === 'paused' && detail.current_interrupt) {
        const pausedId: GraphNodeId =
          detail.current_interrupt.type === 'clarify'
            ? 'clarify'
            : 'plan_approval';
        nodeMap.intake = 'done';
        nodeMap.check_clarity = 'done';
        if (pausedId === 'plan_approval') {
          nodeMap.plan = 'done';
        }
        nodeMap[pausedId] = 'paused';
      }

      for (const entry of detail.logs || []) {
        const nid = entry.node as GraphNodeId;
        if (nid in nodeMap && nodeMap[nid] === 'idle') {
          nodeMap[nid] = 'done';
        }
      }

      return {
        ...prev,
        [detail.id]: {
          id: detail.id,
          status: detail.status,
          nodes: nodeMap,
          logs:
            detail.logs && detail.logs.length > 0
              ? detail.logs
              : existing?.logs ?? [],
          interrupt: detail.current_interrupt,
          brief: detail.brief,
          stats: detail.stats,
          runNotes: detail.run_notes || [],
          retries: existing?.retries ?? 0,
          error: detail.status === 'failed' ? 'Run failed' : null,
          isStreaming: false,
        },
      };
    });
  }, []);

  return (
    <RunStreamContext.Provider
      value={{ runs, startRun, resumeRun, hydrateFromDetail }}
    >
      {children}
    </RunStreamContext.Provider>
  );
}

export function useRunStream() {
  const ctx = useContext(RunStreamContext);
  if (!ctx) {
    throw new Error('useRunStream must be used within RunStreamProvider');
  }
  return ctx;
}
