import type { AgentState } from '../../shared/agent-state-contracts'
import { agentStateWords } from '../../shared/agent-state'
import { unavailableLink, type LinkResolution } from '../../shared/link-resolution'
import {
  type LimitsWriterStamp,
  type WindowWriterStamp,
  sameWindowContent,
  type WindowContentStamp,
} from '../database/index'

export const LINK_ANSWER_LIMIT = 512

export interface ReadLinkAnswer {
  readonly answer: LinkResolution
  readonly state?: AgentState
  readonly cacheable?: boolean
}

type Kept = ReadLinkAnswer & { capturedAt: number }

function copy(answer: LinkResolution): LinkResolution {
  return { ...answer, opens: answer.opens === null ? null : { ...answer.opens } }
}

/** Retains target answers only while both routing and content writers are unchanged. */
export class LinkAnswers {
  private readonly answers = new Map<string, Kept>()
  private stamp: WindowContentStamp | null = null
  private epoch = 0

  constructor(
    private readonly window: () => WindowWriterStamp | null,
    private readonly content: () => LimitsWriterStamp | null,
    private readonly now: () => number,
  ) {}

  invalidate(): void {
    this.answers.clear()
    this.stamp = null
    this.epoch++
  }

  private sample(): WindowContentStamp | null {
    try {
      const window = this.window()
      const content = this.content()
      return window === null || content === null ? null : { window, content }
    } catch {
      return null
    }
  }

  read(target: string, read: (current: () => boolean) => ReadLinkAnswer): LinkResolution
  read(
    target: string,
    read: (current: () => boolean) => ReadLinkAnswer | Promise<ReadLinkAnswer>,
  ): LinkResolution | Promise<LinkResolution>
  read(
    target: string,
    read: (current: () => boolean) => ReadLinkAnswer | Promise<ReadLinkAnswer>,
  ): LinkResolution | Promise<LinkResolution> {
    const before = this.sample()
    if (!sameWindowContent(this.stamp, before)) this.invalidate()
    this.stamp = before
    const kept = this.answers.get(target)
    const now = this.now()
    if (
      kept !== undefined &&
      Number.isFinite(now) &&
      now >= kept.capturedAt &&
      !(kept.state?.is === 'scheduled' && kept.state.dueAt !== null && now >= kept.state.dueAt)
    ) {
      this.answers.delete(target)
      this.answers.set(target, kept)
      return copy({
        ...kept.answer,
        status: kept.state === undefined ? kept.answer.status : agentStateWords(kept.state),
      })
    }
    this.answers.delete(target)
    const epoch = this.epoch
    const isCurrent = () => epoch === this.epoch && sameWindowContent(before, this.sample())
    const publish = (current: ReadLinkAnswer, asynchronous = false): LinkResolution => {
      const after = this.sample()
      const valid = epoch === this.epoch && sameWindowContent(before, after)
      if (asynchronous && !valid) return unavailableLink(current.answer.kind)
      if (valid && current.cacheable !== false && Number.isFinite(now)) {
        this.stamp = after
        this.answers.set(target, { ...current, capturedAt: now, answer: copy(current.answer) })
        if (this.answers.size > LINK_ANSWER_LIMIT)
          this.answers.delete(this.answers.keys().next().value!)
      }
      return copy(current.answer)
    }
    const current = read(isCurrent)
    return current instanceof Promise
      ? current.then((answer) => publish(answer, true))
      : publish(current)
  }
}
