import type { RuntimeEvent } from '../../src/events'

export const publishedCodeChange = {
  type: 'code_change_published',
  provider: 'github',
  url: 'https://github.com/fictional-bakery/checkout/pull/42',
  repo: 'fictional-bakery/checkout',
  identifier: '42',
  action: 'edited',
} satisfies Extract<RuntimeEvent, { type: 'code_change_published' }>
