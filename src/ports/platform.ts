export interface VerifiedIdentity {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly displayName?: string;
  readonly verifiedAt: Date;
}

export interface IdentityProviderPort {
  readonly provider: string;

  startEmailChallenge(
    email: string,
    signal?: AbortSignal,
  ): Promise<{ readonly status: "code-required" | "failed"; readonly expiresAt?: Date }>;

  verifyEmailChallenge(
    email: string,
    code: string,
    signal?: AbortSignal,
  ): Promise<
    | { readonly status: "verified"; readonly identity: VerifiedIdentity }
    | { readonly status: "invalid-code" | "expired" | "locked" | "failed" }
  >;

  buildOAuthRedirect?(
    provider: "google",
    input: {
      readonly state: string;
      readonly nonce: string;
      readonly codeChallenge: string;
      readonly redirectUri: string;
    },
  ): Promise<string>;

  exchangeOAuthCode?(
    provider: "google",
    input: {
      readonly code: string;
      readonly codeVerifier: string;
      readonly nonce: string;
      readonly redirectUri: string;
    },
    signal?: AbortSignal,
  ): Promise<VerifiedIdentity>;
}

export interface EmailMessage {
  readonly idempotencyKey: string;
  readonly from: string;
  readonly to: string;
  readonly replyTo?: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly tags?: Readonly<Record<string, string>>;
}

export interface TransactionalEmailPort {
  readonly provider: string;
  send(message: EmailMessage, signal?: AbortSignal): Promise<{ readonly messageId: string }>;
}

export interface SecretProviderPort {
  readonly provider: string;
  getSecret(name: string, signal?: AbortSignal): Promise<string | null>;
  requireSecret(name: string, signal?: AbortSignal): Promise<string>;
}

export interface ObservabilityEvent {
  readonly name: string;
  readonly level?: "debug" | "info" | "warn" | "error";
  readonly accountId?: string;
  readonly workspaceId?: string;
  readonly traceId?: string;
  readonly durationMs?: number;
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface ObservabilityPort {
  readonly provider: string;
  emit(event: ObservabilityEvent): void;
  recordError(error: unknown, context?: Readonly<Record<string, unknown>>): void;
  flush?(): Promise<void>;
}

export interface AuditJournalEntry {
  readonly eventId: string;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string;
  readonly actorId: string | null;
  readonly occurredAt: string;
  readonly payloadSha256Hex: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface AuditJournalPort {
  readonly provider: string;
  append(entry: AuditJournalEntry, signal?: AbortSignal): Promise<{ readonly receiptId: string }>;
}
