export interface LlmRequest {
  system: string;
  user: string;
  maxTokens: number;
}

export interface LlmResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

export interface LlmClient {
  complete(input: LlmRequest): Promise<LlmResult>;
}

export class LlmNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmNotConfiguredError";
  }
}

export function createStubLlm(): LlmClient {
  return {
    async complete() {
      return {
        text: "Teks ini hanya merapikan kalimat. Angka dan keputusan tetap dari kode.",
        promptTokens: 1,
        completionTokens: 1,
      };
    },
  };
}

/**
 * OpenAI-compatible chat completions. Any host that speaks that API works:
 * set LLM_BASE_URL and LLM_MODEL. The affiliate loop never reads a verdict
 * out of the response, only the text.
 */
export function createLlmClient(options: {
  mode: "stub" | "live";
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
}): LlmClient {
  if (options.mode !== "live" || !options.apiKey || !options.baseUrl || !options.model) {
    return createStubLlm();
  }
  return {
    async complete(input) {
      const response = await (options.fetchImpl ?? fetch)(`${options.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: options.model,
          temperature: 0.3,
          max_tokens: input.maxTokens,
          messages: [
            { role: "system", content: input.system },
            { role: "user", content: input.user },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await response.json()) as {
        error?: { message?: string };
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (!response.ok) {
        throw new LlmNotConfiguredError(body.error?.message ?? `LLM HTTP ${response.status}`);
      }
      const text = body.choices?.[0]?.message?.content ?? "";
      return {
        text,
        promptTokens: body.usage?.prompt_tokens ?? 0,
        completionTokens: body.usage?.completion_tokens ?? 0,
      };
    },
  };
}
