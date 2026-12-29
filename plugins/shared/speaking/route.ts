import { readFile } from 'node:fs/promises'
import type { speechService } from './speech.js'

export const nonBlank = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

interface Request {
  body?: unknown
}
interface Response {
  headersSent: boolean
  once(event: 'close', heard: () => void): unknown
  writeHead(status: number, headers: Record<string, string>): unknown
  write(text: string): unknown
  end(): unknown
  status(code: number): { json(body: unknown): unknown }
  json(body: unknown): unknown
}

/** `/speak`, as docs/plugins/read-aloud.md has it. `failure` says to the person why it failed. */
export function readAloud(
  speech: Pick<ReturnType<typeof speechService>, 'read' | 'used'>,
  failure: (error: unknown) => string,
) {
  return {
    standing: (_req: Request, res: Response) => void res.json({ used: speech.used() }),
    /** One request for the whole reading, a line for each step; closing it stops the sound. */
    async read(req: Request, res: Response) {
      const request = new AbortController()
      res.once('close', () => request.abort())
      const { file, agent } = (req.body ?? {}) as {
        file?: unknown
        agent?: { slug?: unknown; name?: unknown }
      }
      const say = (line: object) => {
        if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        res.write(JSON.stringify(line) + '\n')
      }
      try {
        const { slug, name } = agent ?? {}
        if (!nonBlank(slug) || !nonBlank(name)) throw new Error()
        const text = await readFile(String(file), 'utf8')
        if (!text.trim()) throw new Error()
        const { ahead, outcome } = await speech.read({ slug, name }, text, request.signal, () =>
          say({ state: 'playing' }),
        )
        if (ahead > 0) say({ state: 'waiting' })
        await outcome
        say({ state: 'played' })
      } catch (error) {
        if (!res.headersSent) return void res.status(502).json({ error: failure(error) })
        say({ error: failure(error) })
      }
      res.end()
    },
  }
}
