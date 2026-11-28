import { expect, it } from 'vitest'
import {
  elicitationContent,
  elicitationQuestions,
  mcpElicitation,
  type McpElicitation,
} from '../src/mcp-elicitation'
import { answerToForward } from '../src/permission'

it('preserves the old Codex form exports as the same functions and constants', async () => {
  const neutral = await import('../src/mcp-elicitation')
  const codex = await import('../src/codex/external-mcp')
  expect(codex.codexElicitation).toBe(neutral.mcpElicitation)
  for (const name of [
    'elicitationContent',
    'elicitationQuestions',
    'elicitationWords',
    'opensALink',
    'serverAsks',
    'SKIPPED',
    'BOOLEAN_CHOICES',
    'MAX_ELICITATION_URL',
  ] as const) {
    expect(codex[name]).toBe(neutral[name])
  }
})

function legacyReportForm(choices: readonly [value: string, label: string][], required = true) {
  const form = mcpElicitation({
    serverName: 'reports',
    mode: 'form',
    requestedSchema: {
      type: 'object',
      properties: {
        report: {
          type: 'string',
          enum: choices.map(([value]) => value),
          enumNames: choices.map(([, label]) => label),
        },
      },
      required: required ? ['report'] : [],
    },
  })
  if (!form) throw new Error('Expected a report form')
  return form
}

function submitReport(form: McpElicitation, index: number) {
  const questions = elicitationQuestions(form)
  const label = questions[0]!.options[index]!.label
  const forward = answerToForward(questions, { report: label })
  if (!forward.forwardable) throw new Error(forward.why)
  return { label, response: elicitationContent(form, forward.values) }
}

it('keeps both choices answerable when a legacy titled enum repeats a label', () => {
  const form = legacyReportForm([
    ['weekly-sales', 'Weekly report'],
    ['weekly-stock', 'Weekly report'],
  ])

  const labels = elicitationQuestions(form)[0]!.options.map((choice) => choice.label)
  expect(labels).toHaveLength(2)
  const { response } = submitReport(form, 1)
  expect(response).toEqual({ content: { report: 'weekly-stock' } })
  expect(new Set(labels).size).toBe(2)
})

it.each([
  { value: 'Leave this one out', required: false },
  { value: '', required: true },
  { value: '  ', required: true },
])('keeps an unrelated title answerable when the raw value is "$value"', ({ value, required }) => {
  const form = legacyReportForm(
    [
      [value, 'Other'],
      ['weekly-sales', 'Weekly report'],
      ['weekly-stock', 'Weekly report'],
    ],
    required,
  )
  const { label, response } = submitReport(form, required ? 0 : 1)
  expect(label).toBe('Other')
  expect(response).toEqual({ content: { report: value } })
})

it.each(['Leave this one out', '', '  '])(
  'gives the second repeated title an answerable label when its raw value is "%s"',
  (value) => {
    const form = legacyReportForm(
      [
        ['weekly-sales', 'Weekly report'],
        [value, 'Weekly report'],
      ],
      false,
    )
    expect(submitReport(form, 0).response).toEqual({ content: {} })
    expect(submitReport(form, 2).response).toEqual({ content: { report: value } })
  },
)

it('keeps generated labels visually distinct from titles with repeated spaces', () => {
  const form = legacyReportForm([
    ['other-report', 'weekly  stock'],
    ['weekly-sales', 'Weekly report'],
    ['weekly stock', 'Weekly report'],
  ])
  expect(submitReport(form, 0)).toEqual({
    label: 'weekly  stock',
    response: { content: { report: 'other-report' } },
  })
  const third = submitReport(form, 2)
  expect(third.label.replace(/ +/g, ' ')).not.toBe('weekly stock')
  expect(third.response).toEqual({ content: { report: 'weekly stock' } })
})

it('preserves the image allow-list and settings bound across compatibility exports', async () => {
  const neutral = await import('../src/image-media-type')
  const images = await import('../src/codex/generated-image')
  const settings = await import('../src/settings-limits')
  const rules = await import('../src/claude/persisted-rules')
  expect(images.IMAGE_MEDIA_TYPES).toBe(neutral.IMAGE_MEDIA_TYPES)
  expect(images.imageMediaType).toBe(neutral.imageMediaType)
  expect(rules.MAX_SETTINGS_BYTES).toBe(settings.MAX_SETTINGS_BYTES)
  expect(neutral.imageMediaType('sample.PNG')).toBe('image/png')
  expect(neutral.imageMediaType('sample.svg')).toBeNull()
})
