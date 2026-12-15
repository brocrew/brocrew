import { isRecord, readString } from '../../wire-values'
import { CommandTails, type CommandTail } from '../../command-output'
import { ToolAnswers, type ToolAnswer } from '../../tool-answer'
import type { RuntimeEvent } from '../../events'
import { codexToolAnswerParts } from '../normalize'

/** What a Codex session keeps of its commands' output and its tools' answers, for later readers. */
export class CodexToolOutputs {
  private readonly commandTails = new CommandTails()
  // Answers survive close for later readers; live command tails are swept during close.
  private readonly toolAnswers = new ToolAnswers()

  itemCompleted(params: unknown): void {
    this.noteToolAnswer(params)
    this.closeCommandOutput(params)
  }

  // Feed tails above the turn gate: detached commands print after completion and belong to this thread.
  noteCommandOutput(params: unknown): void {
    this.commandTails.write(readString(params, 'itemId'), readString(params, 'delta'))
  }

  // A detached command may never emit item/completed; background-work endings also close its tail.
  private closeCommandOutput(params: unknown): void {
    const item = isRecord(params) ? params['item'] : undefined
    this.commandTails.close(readString(item, 'id'))
  }

  closeEndedCommandOutput(event: RuntimeEvent): void {
    if (event.type !== 'background_work') return
    const toolCallId = event.ended?.toolCallId
    if (toolCallId !== undefined) this.commandTails.close(toolCallId)
  }

  commandOutput(toolCallId: string): CommandTail | null {
    return this.commandTails.read(toolCallId)
  }

  private noteToolAnswer(params: unknown): void {
    const item = isRecord(params) ? params['item'] : undefined
    const parts = codexToolAnswerParts(item)
    if (parts === null) return
    this.toolAnswers.write(readString(item, 'id'), parts)
  }

  toolAnswer(toolCallId: string): ToolAnswer | null {
    return this.toolAnswers.read(toolCallId)
  }

  clear(): void {
    this.commandTails.clear()
  }
}
