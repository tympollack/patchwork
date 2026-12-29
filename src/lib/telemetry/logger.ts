/**
 * Structured telemetry logger for PatchWork runtime diagnostics.
 *
 * Captures camera initialization failures, offline Ghost Node queue depth,
 * and R2 upload latency and forwards events to the configured analytics client.
 */

export interface PatchworkTelemetrySink {
  track?: (eventName: string, properties?: Record<string, unknown>) => void;
}

export type PatchworkLogEvent =
  | 'camera_init_error'
  | 'offline_queue_depth'
  | 'r2_upload_latency'
  | 'attestation_mismatch'
  | 'dossier_exported';

class PatchworkLogger {
  private sink: PatchworkTelemetrySink | null = null;

  setSink(sink: PatchworkTelemetrySink | null): void {
    this.sink = sink;
  }

  private emit(level: 'info' | 'warn' | 'error', event: PatchworkLogEvent, metadata: Record<string, unknown>): void {
    const payload = {
      app: 'patchwork',
      event,
      level,
      timestamp: new Date().toISOString(),
      ...metadata,
    };

    try {
      this.sink?.track?.(`patchwork.${event}`, payload);
    } catch {
      // Never allow telemetry errors to interrupt field capture flows
    }

    if (level === 'error') {
      console.error(`[PW_TELEMETRY] ${event}`, metadata);
    } else if (level === 'warn') {
      console.warn(`[PW_TELEMETRY] ${event}`, metadata);
    }
  }

  logCameraInitError(error: unknown, platform: string): void {
    const message = error instanceof Error ? error.message : String(error);
    this.emit('error', 'camera_init_error', { message, platform });
  }

  logOfflineQueueDepth(depth: number, trigger: string): void {
    this.emit(depth > 20 ? 'warn' : 'info', 'offline_queue_depth', { depth, trigger });
  }

  logR2UploadLatency(durationMs: number, statusCode: number, bytes?: number): void {
    this.emit(statusCode >= 500 ? 'error' : 'info', 'r2_upload_latency', {
      duration_ms: Math.max(0, Math.round(durationMs)),
      status_code: statusCode,
      bytes: bytes ?? null,
    });
  }

  logDossierExported(format: 'csv' | 'json', verifiedCount: number): void {
    this.emit('info', 'dossier_exported', { format, verified_count: verifiedCount });
  }
}

export const patchworkLogger = new PatchworkLogger();
