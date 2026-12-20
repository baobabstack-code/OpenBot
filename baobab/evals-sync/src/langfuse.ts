/**
 * Sends runs to Langfuse as traces, over OpenTelemetry through Langfuse's own SDK. Langfuse then
 * grades them with the evaluators set up in its UI (see ../README.md).
 *
 * One trace per run, its id derived from the conversation and the reply, so a run sent twice lands
 * on the same trace rather than making a second one.
 */
import { LangfuseSpanProcessor } from "@langfuse/otel";
import {
  createTraceId,
  setLangfuseTracerProvider,
  startObservation,
} from "@langfuse/tracing";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import type { Run } from "./runs";

export type LangfuseConfig = {
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  environment?: string;
};

export class LangfuseSink {
  readonly #provider: BasicTracerProvider;

  constructor(config: LangfuseConfig) {
    this.#provider = new BasicTracerProvider({
      spanProcessors: [
        new LangfuseSpanProcessor({
          baseUrl: config.baseUrl,
          publicKey: config.publicKey,
          secretKey: config.secretKey,
          environment: config.environment,
        }),
      ],
    });
    setLangfuseTracerProvider(this.#provider);
  }

  async send(run: Run, botName: string): Promise<void> {
    const seed = `openbot:${run.conversationId}:${run.messageId}`;
    const traceId = await createTraceId(seed);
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
          steps: run.steps,
        },
      },
      {
        asType: "agent",
        startTime: run.startedAt ?? run.endedAt ?? undefined,
        parentSpanContext: {
          traceId,
          // The trace's root, named by the run, so it is the same on every send.
          spanId: traceId.slice(0, 16),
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
    observation.end(run.endedAt ?? undefined);
  }

  /** Sends everything queued. Call after each pass, and before exit. */
  flush(): Promise<void> {
    return this.#provider.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.#provider.shutdown();
  }
}
