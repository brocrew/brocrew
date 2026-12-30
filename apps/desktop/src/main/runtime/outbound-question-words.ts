import type { UserInputQuestion } from '@brobot2/runtime'
import { anAgents, putTogether, type WordsPutTogether } from './agents-words'

export function outboundQuestionText(
  asker: { readonly called: string; readonly address: string; readonly line: string },
  request: {
    readonly id: string
    readonly prompt: WordsPutTogether
    readonly questions: readonly UserInputQuestion[]
    readonly label?: string | null
    readonly taskTitle?: string | null
  },
  receiverLine: string,
): WordsPutTogether {
  const lines: (string | WordsPutTogether)[] = [
    `${asker.called} (${asker.line}) asks you ${request.id} in your ${receiverLine}.`,
    `Use asked_by ${asker.address} with this question id.`,
  ]
  if (request.label != null) {
    const title = request.taskTitle == null ? '' : ` · ${request.taskTitle}`
    lines.push(`About task ${request.label}${title}.`)
  }
  lines.push(request.prompt)
  lines.push(...questionPartWords(request.questions, true), ANSWER_QUESTION_INSTRUCTION)
  return putTogether(lines, '\n')
}

export const ANSWER_QUESTION_INSTRUCTION =
  'Answer with answer_question, one entry per part id: answers: [{ part: "id", answer: ["…"] }]. If you can’t, use cannot_answer and say why.'

export function questionPartWords(
  questions: readonly UserInputQuestion[],
  appQuestion: boolean,
): readonly WordsPutTogether[] {
  return questions.map((part) => {
    const header = part.header === undefined ? '' : anAgents(` · ${part.header}`)
    const soleAsk = appQuestion && questions.length === 1 && part.id === 'answer'
    const prompt = soleAsk
      ? part.options.length === 0
        ? 'answer in your own words.'
        : 'choose one:'
      : anAgents(part.prompt)
    const lines: (string | WordsPutTogether)[] = [
      putTogether([`Part id "${part.id}"`, header, ': ', prompt]),
    ]
    for (const option of part.options) lines.push(putTogether(['    - ', anAgents(option.label)]))
    if (!appQuestion && part.options.length === 0) lines.push('    (answer in your own words)')
    if (part.allowOther === true) lines.push('    (or an answer of your own)')
    if (part.multiSelect === true) lines.push('    (this part takes more than one)')
    return putTogether(lines, '\n')
  })
}
