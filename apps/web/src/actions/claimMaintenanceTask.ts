import { supabase } from '../../../../src/lib/supabase';
import { isValidUuid, type MaintenanceTask } from '../../../../src/types/tasks';

export interface ClaimMaintenanceTaskResult {
  success: boolean;
  task?: MaintenanceTask;
  error?: string;
}

/**
 * Server Action: claimMaintenanceTask
 * Atomically claims an open civic maintenance task for the authenticated verifier
 * via patchwork.claim_maintenance_task(p_task_id).
 */
export async function claimMaintenanceTask(taskId: string): Promise<ClaimMaintenanceTaskResult> {
  const trimmedId = typeof taskId === 'string' ? taskId.trim() : '';
  if (!trimmedId || !isValidUuid(trimmedId)) {
    return {
      success: false,
      error: 'A valid maintenance task UUID is required.',
    };
  }

  try {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData?.user) {
      return {
        success: false,
        error: 'Authentication required to claim a maintenance task.',
      };
    }

    const { data, error } = await supabase
      .schema('patchwork')
      .rpc('claim_maintenance_task', { p_task_id: trimmedId });

    if (error) {
      return {
        success: false,
        error: error.message || 'Unable to claim maintenance task.',
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
      return {
        success: false,
        error: 'Maintenance task was not returned after claim update.',
      };
    }

    return {
      success: true,
      task: row as MaintenanceTask,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Unexpected error claiming task.',
    };
  }
}
