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
  subscribeRunStream,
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
  request?: HireRequest;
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

function createEmptyRunState(id: string, request?: HireRequest): LiveRunState {
  return {
    id,
    status: 'running',
    request,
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
  reconnectRun: (runId: string) => Promise<void>;
  hydrateFromDetail: (detail: RunDetail) => void;
}

const RunStreamContext = createContext<RunStreamContextValue | null>(null);

export function RunStreamProvider({ children }: { children: React.ReactNode }) {
  const [runs, setRuns] = useState<Record<string, LiveRunState>>({});
  const controllersRef = useRef<Record<string, AbortController>>({});
  const requestsRef = useRef<Record<string, HireRequest>>({});

  const applyEventToRun = useCallback((runId: string, ev: SSEEvent) => {
    const nowIso = new Date().toISOString();

    if (ev.event === 'run_started' && ev.data.request) {
      requestsRef.current[runId] = ev.data.request;
    }

    setRuns((prev) => {
      const current =
        prev[runId] ?? createEmptyRunState(runId, requestsRef.current[runId]);
      const nextNodes = { ...current.nodes };
      let nextLogs = current.logs;
      let nextStatus = current.status;
      let nextRequest = current.request ?? requestsRef.current[runId];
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
          nextError = null;
          if (ev.data.request) {
            nextRequest = ev.data.request;
          }
          appendLog('system', 'Run started');
          break;
        }
        case 'node_start': {
          const nodeId = ev.data.node as GraphNodeId;
          for (const key of Object.keys(nextNodes) as GraphNodeId[]) {
            if (nextNodes[key] === 'running' && key !== nodeId) {
              nextNodes[key] = 'done';
            }
          }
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
            ev.data.timestamp || ev.data.ts,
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
          for (const key of Object.keys(nextNodes) as GraphNodeId[]) {
            if (nextNodes[key] === 'running') {
              nextNodes[key] = 'done';
            }
          }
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
          nextError = null;
          const reqForBrief =
            ev.data.request ?? requestsRef.current[runId] ?? nextRequest;
          if (ev.data.brief) {
            nextBrief =
              normalizeBrief(ev.data.brief, reqForBrief) ?? ev.data.brief;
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
          request: nextRequest,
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
  }, []);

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
              requestsRef.current[activeRunId] = ev.data.request ?? request;
              setRuns((prev) => ({
                ...prev,
                [activeRunId!]: createEmptyRunState(
                  activeRunId!,
                  requestsRef.current[activeRunId!],
                ),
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
              if (controllersRef.current[activeRunId] === controller) {
                delete controllersRef.current[activeRunId];
              }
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
              if (controllersRef.current[activeRunId] === controller) {
                delete controllersRef.current[activeRunId];
              }
              if (!controller.signal.aborted) {
                applyEventToRun(activeRunId, {
                  event: 'error',
                  data: {
                    message:
                      err instanceof Error ? err.message : 'Stream disconnected',
                  },
                });
              }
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
        const curr =
          prev[runId] ?? createEmptyRunState(runId, requestsRef.current[runId]);
        const nextNodes = { ...curr.nodes };
        if (nextNodes.clarify === 'paused') nextNodes.clarify = 'done';
        if (nextNodes.plan_approval === 'paused') {
          nextNodes.plan_approval = 'done';
        }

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
        if (!controller.signal.aborted) {
          applyEventToRun(runId, {
            event: 'error',
            data: {
              message: err instanceof Error ? err.message : 'Resume failed',
            },
          });
          throw err;
        }
      } finally {
        if (controllersRef.current[runId] === controller) {
          delete controllersRef.current[runId];
        }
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

  const reconnectRun = useCallback(
    async (runId: string): Promise<void> => {
      const activeController = controllersRef.current[runId];
      if (activeController && !activeController.signal.aborted) {
        return;
      }

      const controller = new AbortController();
      controllersRef.current[runId] = controller;

      setRuns((prev) => {
        const curr =
          prev[runId] ?? createEmptyRunState(runId, requestsRef.current[runId]);
        return {
          ...prev,
          [runId]: {
            ...curr,
            status: 'running',
            error: null,
            isStreaming: true,
          },
        };
      });

      try {
        await subscribeRunStream(
          runId,
          (ev) => applyEventToRun(runId, ev),
          controller.signal,
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          applyEventToRun(runId, {
            event: 'error',
            data: {
              message:
                err instanceof Error ? err.message : 'Stream disconnected',
            },
          });
        }
      } finally {
        if (controllersRef.current[runId] === controller) {
          delete controllersRef.current[runId];
        }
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
    if (detail.request?.role) {
      requestsRef.current[detail.id] = detail.request;
    }

    setRuns((prev) => {
      const existing = prev[detail.id];
      if (existing?.isStreaming) return prev;

      if (
        existing &&
        detail.status === 'running' &&
        (existing.status === 'completed' || existing.status === 'paused')
      ) {
        return prev;
      }

      const nodeMap = existing ? { ...existing.nodes } : createInitialNodeMap();

      if (detail.status === 'completed') {
        for (const n of DEFAULT_GRAPH_NODES) {
          if (n.id !== 'clarify' && n.id !== 'broaden') {
            nodeMap[n.id] = 'done';
          } else if (
            nodeMap[n.id] === 'running' ||
            nodeMap[n.id] === 'paused'
          ) {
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

      const mergedLogs =
        detail.logs && detail.logs.length > 0
          ? detail.logs
          : (existing?.logs ?? []);

      const preservedError =
        detail.status === 'failed'
          ? existing?.error || 'Run failed'
          : detail.status === 'running'
            ? (existing?.error ?? null)
            : null;

      return {
        ...prev,
        [detail.id]: {
          id: detail.id,
          status: detail.status,
          request: detail.request?.role ? detail.request : existing?.request,
          nodes: nodeMap,
          logs: mergedLogs,
          interrupt:
            detail.status === 'completed'
              ? null
              : (detail.current_interrupt ?? existing?.interrupt ?? null),
          brief: detail.brief ?? existing?.brief ?? null,
          stats: detail.stats ?? existing?.stats ?? null,
          runNotes:
            detail.run_notes && detail.run_notes.length > 0
              ? detail.run_notes
              : (existing?.runNotes ?? []),
          retries: existing?.retries ?? 0,
          error: preservedError,
          isStreaming: false,
        },
      };
    });
  }, []);

  return (
    <RunStreamContext.Provider
      value={{
        runs,
        startRun,
        resumeRun,
        reconnectRun,
        hydrateFromDetail,
      }}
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
