/**
 * Sends runs to Langfuse as traces, over OpenTelemetry through Langfuse's own SDK. Langfuse then
 * grades them with the evaluators set up in its UI (see ../README.md).
 *
 * A run's trace id and its observation's id are both derived from the conversation and the reply,
 * so a run sent twice (a pass retried, a lost state file, a second worker) lands on the same
 * observation in Langfuse rather than adding one to grade again.
 */
import { createHash } from "node:crypto";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import {
  createTraceId,
  setLangfuseTracerProvider,
  startObservation,
} from "@langfuse/tracing";
import { type ExportResult, ExportResultCode } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import {
  BasicTracerProvider,
  type IdGenerator,
  type ReadableSpan,
  RandomIdGenerator,
  type SpanExporter,
} from "@opentelemetry/sdk-trace-base";
import type { Run } from "./runs";

export type LangfuseConfig = {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  environment?: string;
};

/** Hands out the span id set for the next span, and random ids otherwise. */
class SeededIds implements IdGenerator {
  next: string | null = null;
  readonly #random = new RandomIdGenerator();
  generateTraceId(): string {
    return this.#random.generateTraceId();
  }
  generateSpanId(): string {
    const id = this.next ?? this.#random.generateSpanId();
    this.next = null;
    return id;
  }
}

/** Langfuse's own OTLP exporter, counting the exports that failed so a pass can tell. */
class CountingExporter implements SpanExporter {
  failures = 0;
  readonly #inner: OTLPTraceExporter;
  constructor(config: LangfuseConfig) {
    // As LangfuseSpanProcessor builds its default exporter (@langfuse/otel 6.2.0).
    this.#inner = new OTLPTraceExporter({
      url: `${config.baseUrl.replace(/\/+$/, "")}/api/public/otel/v1/traces`,
      headers: {
        Authorization: `Basic ${btoa(`${config.publicKey}:${config.secretKey}`)}`,
        "x-langfuse-sdk-name": "javascript",
        "x-langfuse-public-key": config.publicKey,
        "x-langfuse-ingestion-version": "4",
      },
      compression: "gzip" as never,
    });
  }
  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    this.#inner.export(spans, (result) => {
      if (result.code !== ExportResultCode.SUCCESS) this.failures++;
      done(result);
    });
  }
  shutdown(): Promise<void> {
    return this.#inner.shutdown();
  }
  forceFlush(): Promise<void> {
    return this.#inner.forceFlush();
  }
}

const hex16 = (seed: string) =>
  createHash("sha256").update(seed).digest("hex").slice(0, 16);

export class LangfuseSink {
  readonly #provider: BasicTracerProvider;
  readonly #ids = new SeededIds();
  readonly #exporter: CountingExporter;

  constructor(config: LangfuseConfig) {
    this.#exporter = new CountingExporter(config);
    this.#provider = new BasicTracerProvider({
      idGenerator: this.#ids,
      spanProcessors: [
        new LangfuseSpanProcessor({
          exporter: this.#exporter,
          publicKey: config.publicKey,
          secretKey: config.secretKey,
          baseUrl: config.baseUrl,
          environment: config.environment,
          mediaUploadEnabled: false,
        }),
      ],
    });
    setLangfuseTracerProvider(this.#provider);
  }

  async send(run: Run, botName: string): Promise<void> {
    const seed = `openbot:${run.conversationId}:${run.messageId}`;
    const traceId = await createTraceId(seed);
    this.#ids.next = hex16(`observation:${seed}`);
    const observation = startObservation(
      botName,
      {
        input: run.input,
        output: run.output,
        level: run.status === "completed" ? "DEFAULT" : "ERROR",
        statusMessage: run.status === "completed" ? undefined : run.status,
        metadata: {
          botId: run.botId,
          conversationId: run.conversationId,
          messageId: run.messageId,
          status: run.status,
          origin: run.origin,
          steps: run.steps,
        },
      },
      {
        asType: "agent",
        startTime: run.startedAt ?? run.endedAt,
        parentSpanContext: {
          traceId,
          spanId: hex16(`root:${seed}`),
          traceFlags: 1,
        },
      },
    );
    const span = observation.otelSpan;
    span.setAttribute("langfuse.trace.name", botName);
    span.setAttribute("session.id", run.conversationId);
    if (run.personId) span.setAttribute("user.id", run.personId);
    span.setAttribute("langfuse.trace.tags", [`bot:${run.botId}`]);
    span.setAttribute("langfuse.trace.input", JSON.stringify(run.input));
    span.setAttribute("langfuse.trace.output", JSON.stringify(run.output));
    observation.end(run.endedAt);
  }

  /**
   * Sends everything queued, and fails if any of it, this pass or before, didn't reach Langfuse,
   * so the pass isn't recorded as sent.
   */
  async flush(): Promise<void> {
    const before = this.#exporter.failures;
    await this.#provider.forceFlush();
    if (this.#exporter.failures > before)
      throw new Error("Langfuse refused or didn't answer an export");
  }

  shutdown(): Promise<void> {
    return this.#provider.shutdown();
  }
}
