import type * as z from "zod";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * "read" transcribes a photo or a scanned document into text, before any brief is made from it.
 * "edit" turns a change the owner asks for in words into editor actions.
 */
export type Task = "read" | "brief" | "edit" | "plan" | "critique" | "fix";

/** An image or document sent with the request: a rendered page for the vision critique, or a photo or scan to read. */
export interface RequestImage {
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  /** Base64, without a data: prefix. */
  data: string;
}

export interface GenerateRequest<T> {
  /** Which component is asking, for logs, usage accounting and scripted test models. */
  task: Task;
  /** Stable instructions; cached across calls. */
  system: string;
  /** This call's input. Retries send a new single-turn request with the errors included. */
  user: string;
  schema: z.ZodType<T>;
  effort?: Effort;
  /** Sent before the text, so the text can refer to them. */
  images?: RequestImage[];
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface GenerateResult<T> {
  output: T;
  usage: Usage;
  /** The model that answered: differs from the requested one when a fallback ran. */
  model: string;
}

/** Structured output from a model. The pipeline depends on this, not on an SDK, so tests can script it. */
export interface StructuredModel {
  readonly name: string;
  generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>>;
}

export class ModelError extends Error {
  constructor(
    message: string,
    readonly reason: "refusal" | "max_tokens" | "unparsed",
  ) {
    super(message);
    this.name = "ModelError";
  }
}

/**
 * Replays scripted outputs, in order per task, and records every request. For tests,
 * and for re-running the pipeline on outputs captured from a live run.
 */
export class ScriptedModel implements StructuredModel {
  readonly name = "scripted";
  readonly requests: GenerateRequest<unknown>[] = [];
  private readonly queues: Map<string, unknown[]>;

  constructor(script: Partial<Record<Task, unknown[]>>) {
    this.queues = new Map(Object.entries(script).map(([k, v]) => [k, [...(v ?? [])]]));
  }

  /** Adds outputs for a task, for a test that scripts as it goes. */
  queue(task: Task, ...outputs: unknown[]): void {
    this.queues.set(task, [...(this.queues.get(task) ?? []), ...outputs]);
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    this.requests.push(req as GenerateRequest<unknown>);
    const next = this.queues.get(req.task)?.shift();
    if (next === undefined) throw new Error(`No scripted ${req.task} output left`);
    if (next instanceof Error) throw next;
    const parsed = req.schema.safeParse(next);
    if (!parsed.success) throw new ModelError(`Scripted ${req.task} output does not match its schema`, "unparsed");
    return { output: parsed.data, model: this.name, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}

/** Passes calls through and keeps every output, so a live run can be replayed with ScriptedModel. */
export class RecordingModel implements StructuredModel {
  readonly name: string;
  readonly recorded: Record<Task, unknown[]> = { read: [], brief: [], edit: [], plan: [], critique: [], fix: [] };

  constructor(private readonly inner: StructuredModel) {
    this.name = inner.name;
  }

  async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
    const result = await this.inner.generate(req);
    this.recorded[req.task].push(result.output);
    return result;
  }
}

/** No API key was found, or the server refused it. */
export class CredentialsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CredentialsError";
  }
}

/** Every model this task may use is out of free-tier quota until the daily reset. */
export class QuotaExhaustedError extends Error {
  constructor(
    message: string,
    readonly models: string[],
  ) {
    super(message);
    this.name = "QuotaExhaustedError";
  }
}

/** True when no API key is available, or the server refused it. */
export function isCredentialsError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { status?: unknown }).status;
  return err.name === "CredentialsError" || status === 401 || status === 403;
}

export function isQuotaExhausted(err: unknown): err is QuotaExhaustedError {
  return err instanceof Error && err.name === "QuotaExhaustedError";
}

/** Errors a retry cannot fix: the caller stops instead of spending attempts (and quota) on them. */
export function isFatalModelError(err: unknown): boolean {
  return isCredentialsError(err) || isQuotaExhausted(err);
}

export const SIGN_IN_HELP = `No Gemini API key was found, or it was refused. Put your key in engine/.env:
  GEMINI_API_KEY=your-key        # from Google AI Studio (aistudio.google.com), free tier
then run this again. engine/.env.example lists the other settings.`;
