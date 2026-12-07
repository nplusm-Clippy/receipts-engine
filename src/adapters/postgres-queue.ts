import { randomUUID } from "node:crypto";
import type { EnqueueWorkInput, JobQueuePort, WorkClass, WorkLease } from "../ports/job-queue.js";

export interface PgQueryable {
  query<TRow = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ readonly rows: TRow[]; readonly rowCount: number | null }>;
}

export interface PgListenerClient extends PgQueryable {
  connect(): Promise<void>;
  end(): Promise<void>;
  on(event: "notification", listener: (msg: { readonly channel: string; readonly payload?: string }) => void): void;
  on(event: "error", listener: (err: Error) => void): void;
  on(event: "end", listener: () => void): void;
}

const WORK_CLASS_TO_ENUM: Record<WorkClass, string> = {
  cpu_media: "CPU_MEDIA",
  async_provider: "ASYNC_PROVIDER",
  llm_agent: "LLM_AGENT",
  io_light: "IO_LIGHT",
  maintenance: "MAINTENANCE",
};

const ENUM_TO_WORK_CLASS: Record<string, WorkClass> = {
  CPU_MEDIA: "cpu_media",
  ASYNC_PROVIDER: "async_provider",
  LLM_AGENT: "llm_agent",
  IO_LIGHT: "io_light",
  MAINTENANCE: "maintenance",
};

interface RawWorkRow {
  id: string;
  workClass: string;
  kind: string;
  workspaceId: string | null;
  resourceKey: string | null;
  attempt: number;
  maxAttempts: number;
  fence: number;
  leaseUntil: Date;
  payloadJson: unknown;
}

/**
 * Pure PostgreSQL FOR UPDATE SKIP LOCKED + LISTEN/NOTIFY JobQueuePort.
 * Eliminates SQS/Outbox/DLQ cloud lock-in while supporting non-blocking async
 * reschedule(), fence-token safety, and per-resource concurrency bounds.
 */
export class PostgresSkipLockedQueue implements JobQueuePort {
  readonly provider = "postgres-skip-locked";
  readonly #pool: PgQueryable;
  readonly #createListener?: () => PgListenerClient;

  constructor(opts: {
    readonly pool: PgQueryable;
    readonly createListener?: () => PgListenerClient;
  }) {
    this.#pool = opts.pool;
    this.#createListener = opts.createListener;
  }

  async enqueue<TPayload = unknown>(item: EnqueueWorkInput<TPayload>): Promise<string> {
    const id = randomUUID();
    const workClassEnum = WORK_CLASS_TO_ENUM[item.workClass];
    const availableAt = item.availableAt ?? new Date();
    const maxAttempts = item.maxAttempts ?? 5;
    const payloadJson = JSON.stringify(item.payload ?? {});

    if (item.deduplicationKey) {
      const res = await this.#pool.query<{ id: string }>(
        `INSERT INTO "WorkItem" (
           "id", "workClass", "kind", "deduplicationKey", "workspaceId", "resourceKey",
           "status", "availableAt", "maxAttempts", "payloadJson", "updatedAt"
         )
         VALUES ($1::uuid, $2::"WorkClass", $3, $4, $5::uuid, $6, 'QUEUED'::"WorkStatus", $7, $8, $9::jsonb, NOW())
         ON CONFLICT ("deduplicationKey") WHERE "status" IN ('QUEUED'::"WorkStatus", 'LEASED'::"WorkStatus") DO UPDATE
           SET "updatedAt" = "WorkItem"."updatedAt"
         RETURNING "id"`,
        [
          id,
          workClassEnum,
          item.kind,
          item.deduplicationKey,
          item.workspaceId ?? null,
          item.resourceKey ?? null,
          availableAt,
          maxAttempts,
          payloadJson,
        ],
      );
      return res.rows[0]!.id;
    }

    const res = await this.#pool.query<{ id: string }>(
      `INSERT INTO "WorkItem" (
         "id", "workClass", "kind", "workspaceId", "resourceKey",
         "status", "availableAt", "maxAttempts", "payloadJson", "updatedAt"
       )
       VALUES ($1::uuid, $2::"WorkClass", $3, $4::uuid, $5, 'QUEUED'::"WorkStatus", $6, $7, $8::jsonb, NOW())
       RETURNING "id"`,
      [
        id,
        workClassEnum,
        item.kind,
        item.workspaceId ?? null,
        item.resourceKey ?? null,
        availableAt,
        maxAttempts,
        payloadJson,
      ],
    );
    return res.rows[0]!.id;
  }

  async claim<TPayload = unknown>(opts: {
    readonly workClass: WorkClass;
    readonly workerId: string;
    readonly limit: number;
    readonly leaseMs: number;
    readonly maxPerResource?: number;
  }): Promise<readonly WorkLease<TPayload>[]> {
    const workClassEnum = WORK_CLASS_TO_ENUM[opts.workClass];
    const limit = Math.max(1, Math.min(opts.limit, 100));
    const leaseMs = Math.max(1000, opts.leaseMs);
    const maxPerResource = opts.maxPerResource ?? 0;

    // Also reclaims expired leases automatically in the same atomic statement.
    const sql =
      maxPerResource > 0
        ? `WITH active_by_resource AS (
             SELECT "resourceKey", COUNT(*)::int AS active_count
             FROM "WorkItem"
             WHERE "status" = 'LEASED'::"WorkStatus"
               AND "leaseUntil" > NOW()
               AND "resourceKey" IS NOT NULL
             GROUP BY "resourceKey"
           ),
           ranked AS (
             SELECT w."id", ROW_NUMBER() OVER (PARTITION BY w."resourceKey" ORDER BY w."availableAt" ASC, w."createdAt" ASC) AS rn
             FROM "WorkItem" w
             WHERE w."workClass" = $1::"WorkClass"
               AND (
                 (w."status" = 'QUEUED'::"WorkStatus" AND w."availableAt" <= NOW())
                 OR (w."status" = 'LEASED'::"WorkStatus" AND w."leaseUntil" <= NOW())
               )
           ),
           candidates AS (
             SELECT w."id"
             FROM "WorkItem" w
             JOIN ranked ON ranked."id" = w."id"
             LEFT JOIN active_by_resource a ON a."resourceKey" = w."resourceKey"
             WHERE w."resourceKey" IS NULL OR (COALESCE(a.active_count, 0) + ranked.rn <= $5)
             ORDER BY w."availableAt" ASC, w."createdAt" ASC
             LIMIT $2
             FOR UPDATE OF w SKIP LOCKED
           )
           UPDATE "WorkItem" w
           SET "status" = 'LEASED'::"WorkStatus",
               "leaseOwner" = $3,
               "leaseUntil" = NOW() + ($4::bigint * INTERVAL '1 millisecond'),
               "attempt" = w."attempt" + 1,
               "fence" = w."fence" + 1,
               "updatedAt" = NOW()
           FROM candidates c
           WHERE w."id" = c."id"
           RETURNING w."id", w."workClass"::text AS "workClass", w."kind",
                     w."workspaceId", w."resourceKey", w."attempt", w."maxAttempts",
                     w."fence", w."leaseUntil", w."payloadJson"`
        : `WITH candidates AS (
             SELECT w."id"
             FROM "WorkItem" w
             WHERE w."workClass" = $1::"WorkClass"
               AND (
                 (w."status" = 'QUEUED'::"WorkStatus" AND w."availableAt" <= NOW())
                 OR (w."status" = 'LEASED'::"WorkStatus" AND w."leaseUntil" <= NOW())
               )
             ORDER BY w."availableAt" ASC, w."createdAt" ASC
             LIMIT $2
             FOR UPDATE SKIP LOCKED
           )
           UPDATE "WorkItem" w
           SET "status" = 'LEASED'::"WorkStatus",
               "leaseOwner" = $3,
               "leaseUntil" = NOW() + ($4::bigint * INTERVAL '1 millisecond'),
               "attempt" = w."attempt" + 1,
               "fence" = w."fence" + 1,
               "updatedAt" = NOW()
           FROM candidates c
           WHERE w."id" = c."id"
           RETURNING w."id", w."workClass"::text AS "workClass", w."kind",
                     w."workspaceId", w."resourceKey", w."attempt", w."maxAttempts",
                     w."fence", w."leaseUntil", w."payloadJson"`;

    const params =
      maxPerResource > 0
        ? [workClassEnum, limit, opts.workerId, leaseMs, maxPerResource]
        : [workClassEnum, limit, opts.workerId, leaseMs];

    const res = await this.#pool.query<RawWorkRow>(sql, params);
    return res.rows.map((row) => ({
      id: row.id,
      workClass: ENUM_TO_WORK_CLASS[row.workClass] ?? opts.workClass,
      kind: row.kind,
      workspaceId: row.workspaceId,
      resourceKey: row.resourceKey,
      attempt: row.attempt,
      maxAttempts: row.maxAttempts,
      fence: row.fence,
      leaseUntil: new Date(row.leaseUntil),
      payload: row.payloadJson as TPayload,
    }));
  }

  async heartbeat(
    lease: Pick<WorkLease, "id" | "fence">,
    workerId: string,
    extendMs: number,
  ): Promise<boolean> {
    const res = await this.#pool.query(
      `UPDATE "WorkItem"
       SET "leaseUntil" = NOW() + ($4::bigint * INTERVAL '1 millisecond'),
           "updatedAt" = NOW()
       WHERE "id" = $1::uuid
         AND "fence" = $2
         AND "leaseOwner" = $3
         AND "status" = 'LEASED'::"WorkStatus"`,
      [lease.id, lease.fence, workerId, Math.max(1000, extendMs)],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async reschedule<TPayload = unknown>(
    lease: Pick<WorkLease, "id" | "fence">,
    nextAvailableAt: Date,
    updatedPayload?: TPayload,
  ): Promise<boolean> {
    const hasPayload = updatedPayload !== undefined;
    const res = await this.#pool.query(
      hasPayload
        ? `UPDATE "WorkItem"
           SET "status" = 'QUEUED'::"WorkStatus",
               "availableAt" = $3,
               "leaseOwner" = NULL,
               "leaseUntil" = NULL,
               "attempt" = GREATEST(0, "attempt" - 1),
               "payloadJson" = $4::jsonb,
               "updatedAt" = NOW()
           WHERE "id" = $1::uuid AND "fence" = $2 AND "status" = 'LEASED'::"WorkStatus"`
        : `UPDATE "WorkItem"
           SET "status" = 'QUEUED'::"WorkStatus",
               "availableAt" = $3,
               "leaseOwner" = NULL,
               "leaseUntil" = NULL,
               "attempt" = GREATEST(0, "attempt" - 1),
               "updatedAt" = NOW()
           WHERE "id" = $1::uuid AND "fence" = $2 AND "status" = 'LEASED'::"WorkStatus"`,
      hasPayload
        ? [lease.id, lease.fence, nextAvailableAt, JSON.stringify(updatedPayload)]
        : [lease.id, lease.fence, nextAvailableAt],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async complete(lease: Pick<WorkLease, "id" | "fence">): Promise<boolean> {
    const res = await this.#pool.query(
      `UPDATE "WorkItem"
       SET "status" = 'SUCCEEDED'::"WorkStatus",
           "leaseOwner" = NULL,
           "leaseUntil" = NULL,
           "completedAt" = NOW(),
           "updatedAt" = NOW()
       WHERE "id" = $1::uuid AND "fence" = $2 AND "status" = 'LEASED'::"WorkStatus"`,
      [lease.id, lease.fence],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async fail(
    lease: Pick<WorkLease, "id" | "fence">,
    errorCode: string,
    retryAfterMs?: number,
    opts?: { readonly permanent?: boolean },
  ): Promise<boolean> {
    const res = await this.#pool.query(
      `UPDATE "WorkItem"
       SET "status" = CASE
             WHEN $4::bigint IS NOT NULL AND "attempt" < "maxAttempts" THEN 'QUEUED'::"WorkStatus"
             ELSE 'DEAD'::"WorkStatus"
           END,
           "availableAt" = CASE
             WHEN $4::bigint IS NOT NULL AND "attempt" < "maxAttempts"
               THEN NOW() + ($4::bigint * INTERVAL '1 millisecond')
             ELSE "availableAt"
           END,
           "leaseOwner" = NULL,
           "leaseUntil" = NULL,
           "lastErrorCode" = $3,
           "updatedAt" = NOW()
       WHERE "id" = $1::uuid AND "fence" = $2 AND "status" = 'LEASED'::"WorkStatus"`,
      [lease.id, lease.fence, errorCode.slice(0, 120), opts?.permanent ? null : retryAfterMs ?? null],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async subscribeWakeup(
    workClasses: readonly WorkClass[],
    onWake: (workClass: WorkClass) => void,
  ): Promise<() => Promise<void>> {
    if (!this.#createListener) {
      return async () => {};
    }
    const interested = new Set(workClasses);
    let stopped = false;
    let client: PgListenerClient | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let backoffMs = 1000;
    let connecting: Promise<void> | undefined;

    const scheduleReconnect = () => {
      if (stopped || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        connecting = connect();
      }, backoffMs);
      timer.unref?.();
      backoffMs = Math.min(30_000, backoffMs * 2);
    };
    const connect = async () => {
      if (stopped) return;
      let next: PgListenerClient | undefined;
      try {
        next = this.#createListener!();
        client = next;
        const disconnected = () => {
          if (client !== next) return;
          client = undefined;
          void next!.end().catch(() => {});
          scheduleReconnect();
        };
        next.on("error", disconnected);
        next.on("end", disconnected);
        next.on("notification", (msg) => {
          if (stopped || client !== next || msg.channel !== "receipts_work" || !msg.payload) return;
          const wc = ENUM_TO_WORK_CLASS[msg.payload] ?? (msg.payload as WorkClass);
          if (interested.has(wc)) onWake(wc);
        });
        await next.connect();
        if (stopped || client !== next) return;
        await next.query("LISTEN receipts_work");
        if (client === next) backoffMs = 1000;
      } catch {
        if (client === next) client = undefined;
        await next?.end().catch(() => {});
        scheduleReconnect();
      }
    };
    connecting = connect();
    await connecting;
    return async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      const current = client;
      client = undefined;
      await current?.end().catch(() => {});
      await connecting;
    };
  }
}
