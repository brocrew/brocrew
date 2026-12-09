import { describe, expect, it } from 'vitest'
import { proseSpans, proseText, type ProseSpan } from './lib/prose-spans'

describe('the prose reader', () => {
  const spansOf = (source: string, name = 'x.ts'): ProseSpan[] => proseSpans(name, source)

  it('🔴 it sees a docblock and a line comment, and NOT a comment-opener inside a string', () => {
    const planted = [
      "const decoy = '/* this is a string, not a comment */'",
      '/** a docblock */',
      'const also = "// nor is this"',
      '// a real line comment',
    ].join('\n')
    expect(spansOf(planted).map((one) => one.text)).toEqual([
      '/** a docblock */',
      '// a real line comment',
    ])
  })

  it('⛔ a phrase WRAPPED across a docblock’s lines is still found — the first way this was blind', () => {
    // 🔴 **Measured at `555`, on the sentence this dispatch exists for.** `instructions.ts` shipped
    // *"that is a safety property rather than an omission"* and at 100 columns the bytes are
    // `a safety` + newline + ` * ` + `property`. ⛔ **The first draft of this census was GREEN on a
    // tree that plainly carried the sentence**, and nothing said so.
    const wrapped = [
      '/**',
      ' * … and that is a safety',
      ' * property rather than an omission.',
      ' */',
    ].join('\n')
    const [span] = spansOf(wrapped)
    expect(span, 'the reader found no span at all').toBeDefined()
    expect(/\bsafety propert\w+/i.test((span as ProseSpan).text), 'the RAW span matched').toBe(
      false,
    )
    expect(/\bsafety propert\w+/i.test(proseText(span as ProseSpan))).toBe(true)
  })

  it('joins consecutive line comments into one span', () => {
    const source = '// A sentence split across\n// two lines.\nconst x = 1\n// A separate remark.'
    expect(spansOf(source).map(proseText)).toEqual([
      'A sentence split across two lines.',
      'A separate remark.',
    ])
  })

  it('⚠️ …and a blank line ENDS a run, so a span never swallows an unrelated remark', () => {
    const apart = ['// first', '', '// second'].join('\n')
    expect(spansOf(apart).map((one) => proseText(one))).toEqual(['first', 'second'])
  })

  it('⛔ two BLOCK comments never merge, however adjacent — a span is one author’s thought', () => {
    // ⚠️ **The fold is for `//` runs only.** Joining two docblocks would produce a span neither
    // author wrote, and every §3 assertion below asks whether ONE span says a thing.
    const two = ['/** first */', '/** second */', 'const x = 1'].join('\n')
    expect(spansOf(two).map((one) => proseText(one))).toEqual(['first', 'second'])
  })

  it('⚠️ a comment after the LAST statement is found — it leads the EOF token and nothing else', () => {
    // 🔴 This repo ends several files with a trailing note; a walk that stops at the last statement
    // reads none of them and says nothing about it (standing rule 27).
    expect(spansOf('const x = 1\n// the last word\n').map((one) => proseText(one))).toEqual([
      'the last word',
    ])
  })

  it('⚑ it reads a `.vue` file’s script AND its template comments, with the FILE’s line numbers', () => {
    const sfc = [
      '<template>',
      '  <!-- a template remark -->',
      '  <p>hello</p>',
      '</template>',
      '<script setup lang="ts">',
      '// a script remark',
      'const n = 1',
      '</script>',
    ].join('\n')
    const spans = proseSpans('x.vue', sfc)
    expect(spans.map((one) => one.kind).sort()).toEqual(['html', 'line'])
    const script = spans.find((one) => one.kind === 'line') as ProseSpan
    // ⛔ **6, not 2**: the offset is the block's own position in the FILE, which is the number a
    // finding has to quote.
    expect(script.line).toBe(6)
  })

  it('⛔ it THROWS on a template it cannot see, rather than answering with nothing', () => {
    // 🔴 Standing rule 27 — an instrument that can go quiet without saying so is not an instrument.
    expect(() => proseSpans('x.vue', '<template src="./elsewhere.html"></template>')).toThrow(
      /a <template> this reader cannot see/,
    )
  })

  it.each([
    {
      file: 'fixture.ts',
      source: [
        "const literal = '/* only a string */'",
        '/** A real docblock. */',
        'export const value = 12',
        '// A real line note.',
      ].join('\n'),
      expected: ['A real docblock.', 'A real line note.'],
    },
    {
      file: 'fixture.vue',
      source: [
        '<template>',
        '  <p>Rendered text is not a comment.</p>',
        '  <!-- A real template note. -->',
        '</template>',
        '<script setup lang="ts">',
        'const literal = "// only a string"',
        '// A real script note.',
        '</script>',
      ].join('\n'),
      expected: ['A real script note.', 'A real template note.'],
    },
    {
      file: 'no-comments.ts',
      source: "export const value = '<!-- only a string -->'\nexport const size = 12",
      expected: [],
    },
  ])('finds the known prose in $file and skips its non-prose', ({ file, source, expected }) => {
    expect(proseSpans(file, source).map((span) => proseText(span))).toEqual(expected)
  })
})
