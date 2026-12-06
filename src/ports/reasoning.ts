export interface ModelToolCall {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
}

export interface ModelToolSpec {
  readonly name: string;
  readonly description: string;
  readonly jsonSchema: Readonly<Record<string, unknown>>;
}

export type ModelMessage =
  | { readonly role: "system"; readonly text: string; readonly cacheBreakpoint?: boolean }
  | { readonly role: "user"; readonly text: string; readonly cacheBreakpoint?: boolean }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly toolCalls?: readonly ModelToolCall[];
    }
  | { readonly role: "tool"; readonly toolCallId: string; readonly text: string };

export type ReasoningResponseFormat =
  | { readonly type: "text" }
  | {
      readonly type: "json_schema";
      readonly name: string;
      readonly schema: Readonly<Record<string, unknown>>;
    };

export interface ReasoningRequest {
  readonly requestId: string;
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ModelToolSpec[];
  readonly responseFormat?: ReasoningResponseFormat;
  readonly maxOutputTokens: number;
  readonly temperature?: number;
  readonly reasoningEffort?: "none" | "low" | "medium" | "high";
  readonly zeroDataRetention: boolean;
}

export interface ReasoningUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens?: number | null;
  readonly cacheReadTokens?: number | null;
  readonly cacheWriteTokens?: number | null;
  readonly costMicros: bigint | null;
  readonly costSource: "provider-reported" | "estimated" | "unknown";
}

export type ReasoningFinishReason = "stop" | "tool_calls" | "length";

export type ReasoningStreamEvent =
  | { readonly kind: "text"; readonly delta: string }
  | { readonly kind: "tool_call"; readonly call: ModelToolCall }
  | {
      readonly kind: "finish";
      readonly reason: ReasoningFinishReason;
      readonly usage: ReasoningUsage;
      readonly providerCallId: string | null;
      readonly modelId: string;
    };

export interface ReasoningCompletion {
  readonly text: string;
  readonly toolCalls: readonly ModelToolCall[];
  readonly reason: ReasoningFinishReason;
  readonly usage: ReasoningUsage;
  readonly providerCallId: string | null;
  readonly modelId: string;
}

export interface ReasoningModelPort {
  readonly provider: string;
  readonly modelId: string;
  boundMicros(request: ReasoningRequest): bigint;
  stream(request: ReasoningRequest, signal?: AbortSignal): AsyncIterable<ReasoningStreamEvent>;
  complete(request: ReasoningRequest, signal?: AbortSignal): Promise<ReasoningCompletion>;
  reconcileUsage?(
    providerCallId: string,
    signal?: AbortSignal,
  ): Promise<{ readonly terminated: boolean; readonly usage: ReasoningUsage } | null>;
}

export interface EvidenceRerankPort {
  readonly provider: string;
  readonly modelId: string;
  rerank(
    query: string,
    candidates: readonly { readonly id: string; readonly text: string }[],
    opts?: { readonly topK?: number; readonly signal?: AbortSignal },
  ): Promise<readonly { readonly id: string; readonly score: number }[]>;
}
