import type { AgentsStretch } from '../../shared/human-answer-contracts'

/** Words this app puts together, with the stretches of them that another agent wrote. */
export interface WordsPutTogether {
  readonly text: string
  readonly agents: readonly AgentsStretch[]
}

export const anAgents = (text: string): WordsPutTogether => ({ text, agents: [[0, text.length]] })

export function putTogether(
  parts: readonly (string | WordsPutTogether)[],
  between = '',
): WordsPutTogether {
  let text = ''
  const agents: AgentsStretch[] = []
  parts.forEach((part, at) => {
    if (at > 0) text += between
    const one = typeof part === 'string' ? { text: part, agents: [] } : part
    for (const [from, to] of one.agents) agents.push([text.length + from, text.length + to])
    text += one.text
  })
  return { text, agents }
}

const A_BREAK = /\r\n|[\r\n\u2028\u2029\u0085\v\f]/g

/** Every line with an agent's words in it begins with `> `; nothing else changes. */
export function withAgentsLinesMarked({ text, agents }: WordsPutTogether): string {
  const breaks = [...text.matchAll(A_BREAK)].map((one) => [one.index, one.index + one[0].length])
  let marked = ''
  let from = 0
  for (const [end, next] of [...breaks, [text.length, text.length]] as [number, number][]) {
    if (agents.some(([first, last]) => first <= end && last >= from)) marked += '> '
    marked += text.slice(from, next)
    from = next
  }
  return marked
}
