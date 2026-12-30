import type { Socket } from 'node:net'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { pack, unpack, OWNER_LIMITS, PluginSupervisorError } from '../supervisor/protocol'

const Packet = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('call'), id: z.uuid(), value: z.unknown() }),
  z.strictObject({ kind: z.literal('reply'), id: z.uuid(), ok: z.boolean(), value: z.unknown() }),
  z.strictObject({ kind: z.literal('progress'), id: z.uuid(), value: z.unknown() }),
])
const Frame = z.strictObject({
  challenge: z.string(),
  sequence: z.number().int().positive().safe(),
  packet: Packet,
})
// On Windows a first plugin start opens the job keeper, which can take two minutes on a cold machine.
const ANSWER_WITHIN = {
  client: 180_000,
  server: process.platform === 'win32' ? 180_000 : 30_000,
} as const
/** Private person-control transport carrying failure codes and actual error messages. */
export class PersonChannel {
  private input = ''
  private sent = 0
  private received = 0
  private closed = false
  private readonly pending = new Map<
    string,
    {
      resolve(value: unknown): void
      reject(error: Error): void
      timer: ReturnType<typeof setTimeout>
      progress?(value: unknown): boolean
      within: number
    }
  >()
  private readonly work = new Set<Promise<unknown>>()
  async settled(): Promise<void> {
    await Promise.allSettled([...this.work])
  }
  private incoming = 0
  private readonly lost = new Set<() => void>()
  constructor(
    private readonly socket: Socket,
    private readonly challenge: string,
    private readonly side: 'server' | 'client',
    private readonly handle: (
      input: unknown,
      progress?: (value: unknown) => void,
    ) => Promise<unknown>,
    private readonly reportRefusals: () => boolean = () => false,
  ) {
    socket.setEncoding('utf8')
    socket.on('data', (bytes) => this.read(String(bytes)))
    socket.on('error', () => this.close())
    socket.on('close', () => this.close())
  }
  get open(): boolean {
    return !this.closed
  }
  onClose(callback: () => void): () => void {
    this.lost.add(callback)
    return () => this.lost.delete(callback)
  }
  private send(packet: z.infer<typeof Packet>): void {
    if (this.socket.writableLength > OWNER_LIMITS.personPacket * 4) this.close()
    if (this.closed) throw new PluginSupervisorError('unavailable')
    const frame = pack(
      { challenge: this.challenge, sequence: this.sent + 1, packet },
      OWNER_LIMITS.personPacket,
    )
    this.sent++
    this.socket.write(frame)
  }
  private read(bytes: string): void {
    this.input += bytes
    // Deliberately bound a batch as well as individual frames: no unbounded buffered callers.
    if (Buffer.byteLength(this.input) > OWNER_LIMITS.personPacket * 4) return this.close()
    let newline: number
    while ((newline = this.input.indexOf('\n')) !== -1) {
      const line = this.input.slice(0, newline + 1)
      this.input = this.input.slice(newline + 1)
      try {
        if (Buffer.byteLength(line) > OWNER_LIMITS.personPacket) throw new Error('unavailable')
        const frame = Frame.parse(unpack(line))
        if (frame.sequence !== ++this.received) throw new Error('unavailable')
        const packet = frame.packet
        if (packet.kind === 'progress') {
          const waiter = this.pending.get(packet.id)
          if (!waiter?.progress) throw new Error('unavailable')
          // The caller validates correlation and increasing real byte counts before extending liveness.
          if (waiter.progress(packet.value)) {
            clearTimeout(waiter.timer)
            waiter.timer = setTimeout(() => this.close(), waiter.within)
          }
        } else if (packet.kind === 'reply') {
          const waiter = this.pending.get(packet.id)
          if (!waiter) throw new Error('unavailable')
          this.pending.delete(packet.id)
          clearTimeout(waiter.timer)
          if (packet.ok) waiter.resolve(packet.value)
          else {
            const cause = z
              .strictObject({
                pluginRefusal: z
                  .enum([
                    'policy-refused',
                    'source-mismatch',
                    'incompatible',
                    'network',
                    'download-stalled',
                    'package-invalid',
                  ])
                  .optional(),
                message: z.string().optional(),
              })
              .safeParse(packet.value)
            const error = new PluginSupervisorError(
              cause.success ? (cause.data.pluginRefusal ?? 'unavailable') : 'unavailable',
            )
            if (cause.success && cause.data.message !== undefined)
              error.message = cause.data.message
            waiter.reject(error)
          }
        } else {
          if (++this.incoming > 8) throw new Error('unavailable')
          let finished = false
          const work = Promise.resolve()
            .then(() =>
              this.handle(packet.value, (value) => {
                if (!finished) this.send({ kind: 'progress', id: packet.id, value })
              }),
            )
            .then(
              (value) => {
                finished = true
                this.send({ kind: 'reply', id: packet.id, ok: true, value: value ?? null })
              },
              (error) => {
                finished = true
                this.send({
                  kind: 'reply',
                  id: packet.id,
                  ok: false,
                  value:
                    this.reportRefusals() &&
                    error instanceof PluginSupervisorError &&
                    [
                      'policy-refused',
                      'source-mismatch',
                      'incompatible',
                      'network',
                      'download-stalled',
                      'package-invalid',
                    ].includes(error.code)
                      ? { pluginRefusal: error.code }
                      : error instanceof PluginSupervisorError
                        ? null
                        : { message: error instanceof Error ? error.message : String(error) },
                })
              },
            )
            // An answer too large to send fails its own call; the line stays for the others.
            .catch(() => this.send({ kind: 'reply', id: packet.id, ok: false, value: null }))
            .catch(() => this.close())
            .finally(() => {
              this.incoming--
              this.work.delete(work)
            })
          this.work.add(work)
        }
      } catch {
        this.close()
        return
      }
    }
    if (Buffer.byteLength(this.input) > OWNER_LIMITS.personPacket) this.close()
  }
  call(
    value: unknown,
    within: number = ANSWER_WITHIN[this.side],
    progress?: (value: unknown) => boolean,
  ): Promise<unknown> {
    if (this.closed || this.pending.size >= 8)
      return Promise.reject(new PluginSupervisorError('unavailable'))
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close()
      }, within)
      this.pending.set(id, { resolve, reject, timer, progress, within })
      try {
        this.send({ kind: 'call', id, value })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.socket.destroy()
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer)
      waiter.reject(new PluginSupervisorError('unavailable'))
    }
    this.pending.clear()
    for (const callback of this.lost) {
      try {
        callback()
      } catch {
        /* Denial remains in place. */
      }
    }
    this.lost.clear()
  }
}
