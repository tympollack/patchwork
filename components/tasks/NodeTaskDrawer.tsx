'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { claimMaintenanceTask } from '../../apps/web/src/actions/claimMaintenanceTask';
import { supabase } from '../../src/lib/supabase';
import {
  formatBbox,
  formatDistanceMeters,
  formatTaskCategory,
  type MaintenanceTask,
  type MaintenanceTaskStatus,
  type MaintenanceTaskUrgency,
  type NodeDecayState,
} from '../../src/types/tasks';

export interface NodeTaskDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Map bounding box as `west,south,east,north` or tuple `[west, south, east, north]`. */
  bbox: string | [number, number, number, number] | null;
  /** Callback to open the camera capture flow for a claimed task. */
  onOpenCamera?: (task: MaintenanceTask) => void;
  /** Callback fired after a task is successfully claimed. */
  onTaskClaimed?: (task: MaintenanceTask) => void;
  /** Optional pre-existing claimed task to display in the active banner. */
  initialClaimedTask?: MaintenanceTask | null;
  /** Optional custom API endpoint base (defaults to `/api/tasks`). */
  apiPath?: string;
  className?: string;
}

const DECAY_BADGE_STYLES: Record<NodeDecayState, { label: string; border: string; text: string; bg: string }> = {
  green: {
    label: 'GREEN // NOMINAL',
    border: '#10B981',
    text: '#6EE7B7',
    bg: 'rgba(16, 185, 129, 0.12)',
  },
  yellow: {
    label: 'YELLOW // DECAYING',
    border: '#F59E0B',
    text: '#FCD34D',
    bg: 'rgba(245, 158, 11, 0.12)',
  },
  red: {
    label: 'RED // CRITICAL',
    border: '#EF4444',
    text: '#FCA5A5',
    bg: 'rgba(239, 68, 68, 0.12)',
  },
  unknown: {
    label: 'UNKNOWN',
    border: '#4A90E2',
    text: '#93C5FD',
    bg: 'rgba(74, 144, 226, 0.12)',
  },
};

const URGENCY_COLORS: Record<MaintenanceTaskUrgency, string> = {
  LOW: '#93C5FD',
  MEDIUM: '#4A90E2',
  HIGH: '#F59E0B',
  CRITICAL: '#EF4444',
};

interface RealtimePayloadRow {
  id?: string;
  status?: MaintenanceTaskStatus;
  claimed_by?: string | null;
  claimed_at?: string | null;
}

/**
 * NodeTaskDrawer
 * Slide-over Tech-Blueprint task dispatcher overlay that fetches open spatial
 * maintenance tasks inside the current map bounding box, subscribes to live
 * claim updates, and directs claimants into the camera capture workflow.
 */
export const NodeTaskDrawer: React.FC<NodeTaskDrawerProps> = ({
  isOpen,
  onClose,
  bbox,
  onOpenCamera,
  onTaskClaimed,
  initialClaimedTask = null,
  apiPath = '/api/tasks',
  className = '',
}) => {
  const [tasks, setTasks] = useState<MaintenanceTask[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [claimedTask, setClaimedTask] = useState<MaintenanceTask | null>(null);
  const [dismissedClaimId, setDismissedClaimId] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const claimedTaskRef = useRef<MaintenanceTask | null>(null);

  useEffect(() => {
    claimedTaskRef.current = claimedTask;
  }, [claimedTask]);

  const normalizedBbox = useMemo(() => formatBbox(bbox), [bbox]);

  const activeClaim = useMemo(() => {
    if (claimedTask) return claimedTask;
    if (initialClaimedTask && initialClaimedTask.id !== dismissedClaimId) {
      return initialClaimedTask;
    }
    return null;
  }, [claimedTask, initialClaimedTask, dismissedClaimId]);

  const loadTasksForBbox = useCallback(
    async (targetBbox: string | null, showSpinner: boolean) => {
      if (!targetBbox) {
        setTasks([]);
        setError(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (showSpinner) {
        setLoading(true);
      }
      setError(null);

      try {
        const response = await fetch(`${apiPath}?bbox=${encodeURIComponent(targetBbox)}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });

        const payload = (await response.json().catch(() => ({}))) as {
          tasks?: MaintenanceTask[];
          error?: string;
        };

        if (!response.ok) {
          throw new Error(payload.error || `Failed to load tasks (HTTP ${response.status}).`);
        }

        setTasks(Array.isArray(payload.tasks) ? payload.tasks : []);
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load viewport maintenance tasks.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [apiPath]
  );

  // Fetch when opened or when the map bounding box changes
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = Promise.resolve().then(() => {
      if (!active) return;
      return loadTasksForBbox(normalizedBbox, true);
    });
    void timer;
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [isOpen, normalizedBbox, loadTasksForBbox]);

  // Escape key closes drawer
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener?.('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Real-time task status subscription
  useEffect(() => {
    if (!isOpen) return;
    const client = supabase as unknown as {
      channel?: (name: string) => {
        on: (
          type: string,
          filter: Record<string, string>,
          callback: (payload: { new?: RealtimePayloadRow }) => void
        ) => { subscribe: () => unknown };
      };
      removeChannel?: (ch: unknown) => void;
    };

    if (typeof client?.channel !== 'function') return;

    const channel = client
      .channel('patchwork-node-maintenance-tasks')
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'patchwork',
          table: 'node_maintenance_tasks',
        },
        (payload) => {
          const updated = payload?.new;
          if (!updated?.id || !updated.status) return;
          setTasks((prev) =>
            prev.map((task) =>
              task.id === updated.id
                ? {
                    ...task,
                    status: updated.status!,
                    claimed_by: updated.claimed_by ?? task.claimed_by,
                    claimed_at: updated.claimed_at ?? task.claimed_at,
                  }
                : task
            )
          );
          const activeTarget = claimedTaskRef.current ?? initialClaimedTask;
          if (activeTarget && activeTarget.id === updated.id) {
            if (updated.status === 'resolved' || updated.status === 'open') {
              setDismissedClaimId(activeTarget.id);
              setClaimedTask(null);
            } else {
              setClaimedTask({
                ...activeTarget,
                status: updated.status!,
                claimed_by: updated.claimed_by ?? activeTarget.claimed_by,
                claimed_at: updated.claimed_at ?? activeTarget.claimed_at,
              });
            }
          }
        }
      )
      .subscribe();

    return () => {
      if (typeof client.removeChannel === 'function') {
        client.removeChannel(channel);
      }
    };
  }, [isOpen, initialClaimedTask]);

  const handleClaim = async (task: MaintenanceTask) => {
    if (claimingId || task.status !== 'open') return;
    setClaimingId(task.id);
    setClaimError(null);

    const result = await claimMaintenanceTask(task.id);
    if (!result.success) {
      setClaimError(result.error || 'Failed to claim task.');
      setClaimingId(null);
      return;
    }

    const updatedTask: MaintenanceTask = {
      ...task,
      ...(result.task ?? {}),
      status: result.task?.status ?? 'claimed',
      claimed_by: result.task?.claimed_by ?? task.claimed_by,
      claimed_at: result.task?.claimed_at ?? new Date().toISOString(),
    };

    setTasks((prev) => prev.map((t) => (t.id === task.id ? updatedTask : t)));
    setClaimedTask(updatedTask);
    setDismissedClaimId(null);
    setClaimingId(null);
    onTaskClaimed?.(updatedTask);
  };

  const openCaptureForTask = (task: MaintenanceTask) => {
    if (onOpenCamera) {
      onOpenCamera(task);
      return;
    }
    if (typeof window !== 'undefined') {
      const target = `/camera?node_id=${encodeURIComponent(task.node_id)}&task_id=${encodeURIComponent(task.id)}`;
      window.location.assign(target);
    }
  };

  const openCount = tasks.filter((t) => t.status === 'open').length;

  return (
    <aside
      role="dialog"
      aria-label="Civic Maintenance Task Dispatcher"
      aria-modal="false"
      aria-hidden={!isOpen}
      data-testid="node-task-drawer"
      className={className}
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: 'min(420px, 100vw)',
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#0B132B',
        borderLeft: '1px solid #4A90E2',
        borderRadius: 0,
        color: '#F8FAFC',
        transform: isOpen ? 'translateX(0)' : 'translateX(100%)',
        transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        pointerEvents: isOpen ? 'auto' : 'none',
        boxShadow: isOpen ? '-8px 0 32px rgba(0, 0, 0, 0.55)' : 'none',
        fontFamily: "'Inter', 'SF Pro', system-ui, sans-serif",
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px 20px',
          borderBottom: '1px solid #4A90E2',
          backgroundColor: '#0B132B',
        }}
      >
        <div>
          <div
            style={{
              fontFamily: "'Roboto Mono', 'Courier', monospace",
              fontSize: 10,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color: '#00E5FF',
            }}
          >
            DISPATCH // {openCount} OPEN
          </div>
          <h2
            style={{
              margin: '4px 0 0',
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: '#FFFFFF',
            }}
          >
            Maintenance Task Router
          </h2>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            onClick={() => void loadTasksForBbox(normalizedBbox, true)}
            disabled={loading || !normalizedBbox}
            data-testid="task-drawer-refresh"
            style={{
              border: '1px solid #4A90E2',
              backgroundColor: 'transparent',
              color: '#00E5FF',
              padding: '6px 10px',
              fontSize: 11,
              fontFamily: "'Roboto Mono', 'Courier', monospace",
              textTransform: 'uppercase',
              borderRadius: 0,
              cursor: loading || !normalizedBbox ? 'not-allowed' : 'pointer',
              opacity: loading || !normalizedBbox ? 0.5 : 1,
            }}
          >
            {loading ? 'SYNC...' : 'SYNC'}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task drawer"
            data-testid="task-drawer-close"
            style={{
              border: '1px solid #4A90E2',
              backgroundColor: 'transparent',
              color: '#E2E8F0',
              width: 32,
              height: 32,
              fontSize: 14,
              lineHeight: 1,
              borderRadius: 0,
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Viewport Telemetry Strip */}
      <div
        style={{
          padding: '8px 20px',
          borderBottom: '1px solid rgba(74, 144, 226, 0.35)',
          fontFamily: "'Roboto Mono', 'Courier', monospace",
          fontSize: 10,
          color: '#4A90E2',
          letterSpacing: '0.04em',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        BBOX // {normalizedBbox ?? 'UNSET'}
      </div>

      {/* Active Claim Banner */}
      {activeClaim && (
        <div
          role="status"
          data-testid="active-claim-banner"
          style={{
            margin: '16px 20px 0',
            padding: 14,
            border: '1px solid #00E5FF',
            backgroundColor: 'rgba(0, 229, 255, 0.08)',
            borderRadius: 0,
          }}
        >
          <div
            style={{
              fontFamily: "'Roboto Mono', 'Courier', monospace",
              fontSize: 10,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#00E5FF',
              marginBottom: 4,
            }}
          >
            ACTIVE CLAIM // {formatTaskCategory(activeClaim.task_type).toUpperCase()}
          </div>
          <div style={{ fontSize: 12, color: '#E2E8F0', marginBottom: 10, lineHeight: 1.4 }}>
            Task{' '}
            <span style={{ fontFamily: "'Roboto Mono', 'Courier', monospace", color: '#FFFFFF' }}>
              {activeClaim.id.slice(0, 8)}
            </span>{' '}
            locked to your queue. Open the camera capture flow to attest field remediation.
          </div>
          <button
            type="button"
            onClick={() => openCaptureForTask(activeClaim)}
            data-testid="active-claim-open-camera"
            style={{
              width: '100%',
              border: '1px solid #00E5FF',
              backgroundColor: '#00E5FF',
              color: '#0B132B',
              padding: '9px 12px',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              borderRadius: 0,
              cursor: 'pointer',
            }}
          >
            Open Camera Capture Flow
          </button>
        </div>
      )}

      {/* Error Alerts */}
      {(error || claimError) && (
        <div
          role="alert"
          data-testid="task-drawer-error"
          style={{
            margin: '12px 20px 0',
            padding: 12,
            border: '1px solid #EF4444',
            backgroundColor: 'rgba(239, 68, 68, 0.12)',
            color: '#FCA5A5',
            fontFamily: "'Roboto Mono', 'Courier', monospace",
            fontSize: 11,
            borderRadius: 0,
          }}
        >
          {claimError || error}
        </div>
      )}

      {/* Scrollable Task List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        {loading && tasks.length === 0 ? (
          <div
            data-testid="task-drawer-loading"
            style={{
              border: '1px solid rgba(74, 144, 226, 0.4)',
              padding: 24,
              textAlign: 'center',
              fontFamily: "'Roboto Mono', 'Courier', monospace",
              fontSize: 11,
              color: '#4A90E2',
              borderRadius: 0,
            }}
          >
            SCANNING VIEWPORT NODES...
          </div>
        ) : tasks.length === 0 ? (
          <div
            data-testid="task-drawer-empty"
            style={{
              border: '1px solid rgba(74, 144, 226, 0.5)',
              backgroundColor: 'rgba(11, 19, 43, 0.85)',
              padding: 24,
              textAlign: 'center',
              borderRadius: 0,
            }}
          >
            <div
              style={{
                fontFamily: "'Roboto Mono', 'Courier', monospace",
                fontSize: 10,
                letterSpacing: '0.14em',
                color: '#4A90E2',
                textTransform: 'uppercase',
              }}
            >
              [ 0 OPEN TASKS ]
            </div>
            <div style={{ marginTop: 8, fontSize: 13, fontWeight: 600, color: '#FFFFFF' }}>
              No maintenance tasks in viewport
            </div>
            <div style={{ marginTop: 4, fontSize: 12, color: '#94A3B8' }}>
              Pan or zoom the map to inspect another civic infrastructure corridor.
            </div>
          </div>
        ) : (
          tasks.map((task) => {
            const decay = DECAY_BADGE_STYLES[task.decay_state] ?? DECAY_BADGE_STYLES.unknown;
            const urgencyColor = URGENCY_COLORS[task.urgency] ?? '#4A90E2';
            const isClaimed = task.status === 'claimed';
            const isResolved = task.status === 'resolved';
            const isBusy = claimingId === task.id;

            return (
              <article
                key={task.id}
                data-testid={`task-card-${task.id}`}
                data-task-status={task.status}
                style={{
                  border: `1px solid ${isClaimed ? '#00E5FF' : '#4A90E2'}`,
                  backgroundColor: isClaimed ? 'rgba(0, 229, 255, 0.05)' : '#0D1733',
                  padding: 14,
                  borderRadius: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                {/* Row 1: Category + Distance */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span
                    data-testid="task-card-category"
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      color: '#FFFFFF',
                    }}
                  >
                    {formatTaskCategory(task.task_type)}
                  </span>
                  <span
                    data-testid="task-card-distance"
                    style={{
                      fontFamily: "'Roboto Mono', 'Courier', monospace",
                      fontSize: 11,
                      color: '#00E5FF',
                    }}
                  >
                    {formatDistanceMeters(task.distance_meters)}
                  </span>
                </div>

                {/* Row 2: Decay Badge + Urgency */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <span
                    data-testid="task-card-decay-badge"
                    style={{
                      fontFamily: "'Roboto Mono', 'Courier', monospace",
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '2px 6px',
                      border: `1px solid ${decay.border}`,
                      color: decay.text,
                      backgroundColor: decay.bg,
                      borderRadius: 0,
                    }}
                  >
                    {decay.label}
                  </span>
                  <span
                    style={{
                      fontFamily: "'Roboto Mono', 'Courier', monospace",
                      fontSize: 10,
                      padding: '2px 6px',
                      border: `1px solid ${urgencyColor}`,
                      color: urgencyColor,
                      borderRadius: 0,
                    }}
                  >
                    {task.urgency}
                  </span>
                  <span
                    data-testid="task-card-status"
                    style={{
                      marginLeft: 'auto',
                      fontFamily: "'Roboto Mono', 'Courier', monospace",
                      fontSize: 10,
                      textTransform: 'uppercase',
                      color: isClaimed ? '#00E5FF' : isResolved ? '#10B981' : '#94A3B8',
                    }}
                  >
                    {task.status}
                  </span>
                </div>

                {/* Row 3: Node Coordinates & H3 */}
                <div
                  style={{
                    fontFamily: "'Roboto Mono', 'Courier', monospace",
                    fontSize: 10,
                    color: '#93C5FD',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span>
                    {Number(task.latitude).toFixed(5)}, {Number(task.longitude).toFixed(5)}
                  </span>
                  {task.h3_index ? <span>{task.h3_index}</span> : null}
                </div>

                {/* Row 4: Action Button */}
                <button
                  type="button"
                  disabled={task.status !== 'open' || isBusy}
                  onClick={() => void handleClaim(task)}
                  data-testid={`claim-task-btn-${task.id}`}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    border: `1px solid ${task.status === 'open' ? '#00E5FF' : '#4A90E2'}`,
                    backgroundColor: task.status === 'open' ? '#00E5FF' : 'transparent',
                    color: task.status === 'open' ? '#0B132B' : '#93C5FD',
                    fontSize: 11,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    borderRadius: 0,
                    cursor: task.status === 'open' && !isBusy ? 'pointer' : 'not-allowed',
                    opacity: isBusy ? 0.65 : 1,
                  }}
                >
                  {isBusy
                    ? 'Claiming...'
                    : isClaimed
                      ? 'Claimed'
                      : isResolved
                        ? 'Resolved'
                        : 'Claim Task'}
                </button>
              </article>
            );
          })
        )}
      </div>
    </aside>
  );
};

export default NodeTaskDrawer;
