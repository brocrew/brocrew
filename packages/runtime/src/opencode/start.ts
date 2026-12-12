/** What an OpenCode program is started with: a connection fills it, the runtime reads it. */
export interface OpencodeStart {
  /**
   * The OpenAI-compatible root of the endpoint or model server, which `/models` and
   * `/chat/completions` follow, with no trailing slash. Only its models are listed or used.
   */
  readonly baseUrl: string
  /** Keyed connections only. */
  readonly apiKey?: string
}
