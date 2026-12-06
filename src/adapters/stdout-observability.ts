import type { ObservabilityEvent, ObservabilityPort } from "../ports/platform.js";

export class StdoutObservabilityAdapter implements ObservabilityPort {
  readonly provider = "stdout-json";

  emit(event: ObservabilityEvent): void {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level: event.level ?? "info",
      event: event.name,
      ...(event.accountId ? { accountId: event.accountId } : {}),
      ...(event.workspaceId ? { workspaceId: event.workspaceId } : {}),
      ...(event.traceId ? { traceId: event.traceId } : {}),
      ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      ...(event.attributes ?? {}),
    });
    if (event.level === "error") console.error(line);
    else if (event.level === "warn") console.warn(line);
    else console.info(line);
  }

  recordError(error: unknown, context?: Readonly<Record<string, unknown>>): void {
    const message = error instanceof Error ? error.message : String(error);
    const name = error instanceof Error ? error.name : "Error";
    this.emit({
      name: "error.recorded",
      level: "error",
      attributes: { errorName: name, errorMessage: message, ...(context ?? {}) },
    });
  }
}
