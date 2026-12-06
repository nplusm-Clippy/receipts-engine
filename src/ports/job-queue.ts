export type WorkClass =
  | "cpu_media"
  | "async_provider"
  | "llm_agent"
  | "io_light"
  | "maintenance";

export interface EnqueueWorkInput<TPayload = unknown> {
  readonly workClass: WorkClass;
  readonly kind: string;
  readonly deduplicationKey?: string;
  readonly workspaceId?: string;
  readonly resourceKey?: string;
  readonly availableAt?: Date;
  readonly maxAttempts?: number;
  readonly payload: TPayload;
}

export interface WorkLease<TPayload = unknown> {
  readonly id: string;
  readonly workClass: WorkClass;
  readonly kind: string;
  readonly workspaceId: string | null;
  readonly resourceKey: string | null;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly fence: number;
  readonly leaseUntil: Date;
  readonly payload: TPayload;
}

export interface JobQueuePort {
  readonly provider: string;

  enqueue<TPayload = unknown>(item: EnqueueWorkInput<TPayload>): Promise<string>;

  claim<TPayload = unknown>(opts: {
    readonly workClass: WorkClass;
    readonly workerId: string;
    readonly limit: number;
    readonly leaseMs: number;
    readonly maxPerResource?: number;
  }): Promise<readonly WorkLease<TPayload>[]>;

  heartbeat(
    lease: Pick<WorkLease, "id" | "fence">,
    workerId: string,
    extendMs: number,
  ): Promise<boolean>;

  reschedule<TPayload = unknown>(
    lease: Pick<WorkLease, "id" | "fence">,
    nextAvailableAt: Date,
    updatedPayload?: TPayload,
  ): Promise<boolean>;

  complete(lease: Pick<WorkLease, "id" | "fence">): Promise<boolean>;

  fail(
    lease: Pick<WorkLease, "id" | "fence">,
    errorCode: string,
    retryAfterMs?: number,
  ): Promise<boolean>;

  subscribeWakeup?(
    workClasses: readonly WorkClass[],
    onWake: (workClass: WorkClass) => void,
  ): Promise<() => Promise<void>>;
}
