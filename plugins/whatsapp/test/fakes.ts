import {
  BridgeNotRunning,
  type Bridge,
  type BridgeGroup,
  type BridgeReply,
  type BridgeState,
  type BridgeStatus,
} from '../src/bridge.js'

export const ROWING = { jid: '120363000000000001@g.us', name: 'Harbour Rowing Club' }
export const ALLOTMENT = { jid: '120363000000000002@g.us', name: 'Allotment Society' }
export const ALTOS = { jid: '120363000000000003@g.us', name: 'Choir Altos' }
const ALTOS_TWO = { jid: '120363000000000004@g.us', name: 'choir altos' }
export const INES = '15550000001@s.whatsapp.net'
const TOMAS = '15550000002@s.whatsapp.net'

interface FakeMessage {
  id: string
  chat: string
  chatName: string
  time: number
  sender: string
  senderName: string
  fromMe: boolean
  text: string
  media?: string
  fileName?: string
  sentByAgent?: boolean
}

/** Stands in for the Go bridge: made-up chats, no WhatsApp account, every request recorded. */
export class FakeBridge implements Bridge {
  state: BridgeState = 'linked'
  expired = false
  account = 'Fictional Phone'
  groupList: BridgeGroup[] = [ROWING, ALLOTMENT, ALTOS, ALTOS_TWO]
  messages: FakeMessage[] = [
    {
      id: 'MSG00001',
      chat: ROWING.jid,
      chatName: ROWING.name,
      time: 1_800_000_000,
      sender: INES,
      senderName: 'Ines Calder',
      fromMe: false,
      text: 'Training moves to Thursday',
    },
    {
      id: 'MSG00002',
      chat: ROWING.jid,
      chatName: ROWING.name,
      time: 1_800_000_060,
      sender: '15550000009@s.whatsapp.net',
      senderName: '',
      fromMe: true,
      text: '🤖 Boats are booked',
      sentByAgent: true,
    },
    {
      id: 'MSG00003',
      chat: INES,
      chatName: 'Ines Calder',
      time: 1_800_000_120,
      sender: INES,
      senderName: 'Ines Calder',
      fromMe: false,
      text: '',
      media: 'image',
    },
  ]
  /** The computer's clock, in seconds from UTC: a time sent as text is read on it. */
  clock = 0
  requests: Array<{ route: string; body: unknown }> = []
  /** An error code the next send answers with, as the bridge would. */
  sendError: string | undefined
  /** A send waits for this before it answers, like a slow phone. */
  sendHeld: Promise<void> | undefined
  mediaError: string | undefined
  /** False while the bridge program is down, as after a crash until its restart. */
  running = true
  unlinked = 0

  private listeners = new Set<() => void>()
  onMessages(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  receive(message: FakeMessage) {
    const index = this.messages.findIndex(
      (one) => one.id === message.id && one.chat === message.chat,
    )
    if (index < 0) this.messages.push(message)
    else this.messages[index] = message
    for (const listener of this.listeners) listener()
  }
  status(): BridgeStatus {
    return {
      state: this.state,
      expired: this.expired,
      account: this.state === 'linked' ? this.account : '',
      qr:
        this.state === 'pairing'
          ? { size: 21, bits: '01'.repeat(220) + '1', expiresAt: 1_900_000_000_000 }
          : null,
      removeOnPhone: false,
    }
  }
  /** False for the first moments after linking, before the bridge has read the groups. */
  groupsKnown = true
  groups(): readonly BridgeGroup[] {
    return this.groupsRead() ? this.groupList : []
  }
  groupsRead(): boolean {
    return this.state === 'linked' && this.groupsKnown
  }
  reading = { refreshing: false, groupsFailed: false }
  groupsReading() {
    return this.reading
  }
  async refreshGroups(): Promise<void> {
    await this.call('/groups', { refresh: true })
  }
  async call(route: string, body: unknown): Promise<BridgeReply> {
    if (!this.running) throw new BridgeNotRunning()
    this.requests.push({ route, body })
    const asked = (body ?? {}) as Record<string, unknown>
    const visible = (chat: string) =>
      asked.chats === undefined || (asked.chats as string[]).includes(chat)
    const ok = (value: unknown): BridgeReply => ({ status: 200, body: value })
    const refused = (error: string): BridgeReply => ({ status: 400, body: { error } })
    switch (route) {
      case '/message-events': {
        const events = this.messages
          .map((one, index) => ({
            cursor: index + 1,
            id: one.id,
            chat: one.chat,
            name: one.chatName,
          }))
          .filter((one) => one.chat === asked.chat)
        return ok({
          cursor: events.at(-1)?.cursor ?? 0,
          messages: asked.head
            ? []
            : events.filter((one) => one.cursor > Number(asked.after ?? 0)).slice(0, 100),
        })
      }
      case '/groups':
        return ok({ groups: this.groups() })
      case '/chats':
        return ok({
          chats: [
            {
              jid: ROWING.jid,
              name: ROWING.name,
              group: true,
              lastTime: 1_800_000_060,
              lastText: '🤖 Boats are booked',
              lastFromMe: true,
            },
            {
              jid: INES,
              name: 'Ines Calder',
              group: false,
              lastTime: 1_800_000_120,
              lastText: '',
              lastFromMe: false,
            },
          ]
            .filter((one) => visible(one.jid))
            .filter(
              (one) =>
                !asked.query || one.name.toLowerCase().includes(String(asked.query).toLowerCase()),
            ),
        })
      case '/messages': {
        const [before, after] = [asked.before, asked.after].map((time) =>
          typeof time === 'string' ? Date.parse(`${time}Z`) / 1000 - this.clock : Number(time ?? 0),
        )
        return ok({
          before,
          after,
          messages: this.messages
            .filter((one) => visible(one.chat))
            .filter((one) => !asked.chat || one.chat === asked.chat)
            .filter(
              (one) =>
                !asked.query || one.text.toLowerCase().includes(String(asked.query).toLowerCase()),
            )
            .filter((one) => !before || one.time < before)
            .filter((one) => !after || one.time > after)
            .sort((a, b) => b.time - a.time),
        })
      }
      case '/contacts':
        return ok({
          contacts: [
            { jid: INES, name: 'Ines Calder' },
            { jid: TOMAS, name: 'Tomas Reyes' },
          ],
        })
      case '/media':
        if (this.mediaError) return refused(this.mediaError)
        return ok({
          kind: 'image',
          mime: 'image/jpeg',
          size: 4,
          path: asked.out,
          preview: '/9j/AA==',
        })
      case '/send': {
        await this.sendHeld
        const error = this.sendError
        this.sendError = undefined
        return error ? refused(error) : ok({})
      }
    }
    return { status: 404, body: { error: 'not_found' } }
  }
  async pair(): Promise<boolean> {
    if (this.state !== 'unlinked') return false
    this.state = 'pairing'
    return true
  }
  async unlink(): Promise<void> {
    this.unlinked++
    this.state = 'unlinked'
  }
  async close(): Promise<void> {}
  sends() {
    return this.requests
      .filter((one) => one.route === '/send')
      .map(
        (one) =>
          one.body as {
            group: string
            text: string
            file?: { path: string; name: string; size: number }
          },
      )
  }
}
