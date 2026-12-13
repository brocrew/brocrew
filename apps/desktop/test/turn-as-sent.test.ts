import { describe, expect, it } from 'vitest'
import {
  FIRST,
  NOTE,
  isJson,
  lines,
  read,
  rewritten,
  sentIn,
  type Json,
} from './lib/turn-as-sent-fixture'

/**
 * 🔴 **W4.164 · F093 R1 — one turn as the model got it, from the provider's own file.**
 *
 *  - §1 · Claude Code's transcript: the message as handed over, and each reminder and context
 *    record as it rendered it, in the role it sent it in.
 *  - §2 · Codex's rollout: its developer messages and its own user messages beside the message, and
 *    its base prompt in front of every request.
 *  - §2b · ⛔ W4.172 · found by the exact text BroBot handed over (`user_turn.sent`), never by words
 *    inside a message, and in its own provider conversation only.
 *  - §3 · ⛔ never dropped: a record this build does not know is kept raw, under its own name.
 *  - §4 · the host: a ledger message read from the provider's file, the archive's copy when it is
 *    gone, and the same text twice found in turn.
 *  - §5 · ⛔ W4.172 · reading a conversation from a person's own `~/.codex` writes nothing there.
 *
 * ⚑ **The fixtures are a scratch probe's** (the F093 map's capture, scratch folders spelled
 * `/scratch/probe`), never a person's conversation.
 */

describe('§1 · Claude Code’s transcript', () => {
  const claude = lines('claude-transcript.jsonl')
  const first = sentIn('claude', claude, FIRST)

  it('🔴 the first message as handed over, and every reminder as Claude Code rendered it', () => {
    const turn = read('claude', claude, { by: 'handed-over', text: first, before: [], life: null })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.version).toBe('2.1.287')
    expect(turn.message).toBe(first)
    expect(turn.message.startsWith('Sent by a person, typed into this app.')).toBe(true)
    expect(turn.message.endsWith(FIRST)).toBe(true)
    // ⚑ In the order the model got them: the reminders in the user's role at the head of the
    // message, the message, then the context message's records.
    expect(turn.parts.map((part) => [part.author, part.label, part.role])).toEqual([
      ['the-provider', 'instructions', 'user'],
      ['the-provider', 'remote_session_change', 'user'],
      ['the-message', 'user', 'user'],
      ['the-provider', 'environment', 'system'],
      ['the-provider', 'model', 'system'],
      ['the-provider', 'deferred_tools_delta', 'system'],
      ['the-provider', 'agent_listing_delta', 'system'],
      ['the-provider', 'mcp_instructions_delta', 'system'],
      ['the-provider', 'skill_listing', 'system'],
      ['the-provider', 'total_tokens_reminder', 'system'],
      ['the-provider', 'date', 'system'],
    ])
    expect(turn.parts[2]?.text).toBe(turn.message)
    expect(turn.whole).toBe(true)
    const text = (label: string): string =>
      turn.parts.find((part) => part.label === label)?.text ?? ''
    // ⚑ Exactly as sent: the reminders' own wrappers, the agent's memory index inside its own.
    expect(text('instructions')).toMatch(/^<system-reminder>\nCodebase and user instructions/)
    expect(text('instructions')).toContain('- [Release notes style](release-notes-style.md)')
    expect(text('remote_session_change')).toContain('Co-Authored-By: Claude Opus 5.5')
    expect(text('date')).toBe("<system-reminder>\nToday's date is 2026-10-05.\n</system-reminder>")
    // ⚑ What Claude Code keeps for itself is named, never shown as sent.
    expect(turn.records.filter((one) => one.kind === 'not-sent').map((one) => one.label)).toEqual([
      'atis-latch',
      'attachment: session_context',
    ])
    expect(turn.standing).toEqual([])
    // ⚑ What reached the model that this record holds none of: Claude Code's transcript keeps no
    // system prompt, and the turn is read only up to the model's first answer.
    expect(turn.leavesOut).toEqual(['the-system-prompt', 'after-its-first-answer'])
  })

  it('⚑ a later message: its text, and Claude Code’s one line beside it', () => {
    const turn = read('claude', claude, {
      by: 'handed-over',
      text: sentIn('claude', claude, NOTE),
      before: [],
      life: null,
    })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.message).toMatch(/^Sent by Ada \(worker\), another agent/)
    expect(turn.message.endsWith(NOTE)).toBe(true)
    expect(turn.parts.map((part) => part.label)).toEqual(['user', 'total_tokens_reminder'])
  })

  it('⛔ a text it never got: said so', () => {
    expect(
      read('claude', claude, { by: 'handed-over', text: 'never sent', before: [], life: null }),
    ).toEqual({
      found: false,
      why: 'No message in Claude Code’s own record of the conversation has exactly the text this app handed over.',
    })
    expect(
      read('claude', claude, {
        by: 'handed-over',
        text: first,
        before: ['handed-over'],
        life: null,
      }).found,
    ).toBe(false)
  })
})

describe('§2 · Codex’s rollout', () => {
  const codex = lines('codex-rollout.jsonl')

  it.each(['# AGENTS.md instructions for /scratch/probe', '# AGENTS.md instructions'])(
    'titles the AGENTS part headed %s',
    (heading) => {
      for (const changed of [false, true]) {
        const text =
          heading +
          '\n\n<INSTRUCTIONS>\n' +
          (changed ? 'These AGENTS.md instructions replace all previously provided\n' : '') +
          'Use the workspace rules.\n</INSTRUCTIONS>'
        const records = rewritten('codex', codex, '# AGENTS.md instructions for ', () => text)
        const sent = sentIn('codex', records, FIRST)
        const turn = read('codex', records, {
          by: 'handed-over',
          text: sent,
          before: [],
          life: null,
        })
        if (!turn.found) throw new Error(turn.why)
        expect(turn.parts.find((part) => part.text === text)).toMatchObject({
          author: 'the-provider',
          role: 'user',
          title: changed
            ? 'The AGENTS files Codex read, sent again because they changed'
            : 'The AGENTS files Codex read, as it sent them',
        })
      }
    },
  )

  it('keeps a different heading that only shares the AGENTS prefix untitled', () => {
    const text = '# AGENTS.md instructions elsewhere\n\nOther context.'
    const records = rewritten('codex', codex, '# AGENTS.md instructions for ', () => text)
    const turn = read('codex', records, {
      by: 'handed-over',
      text: sentIn('codex', records, FIRST),
      before: [],
      life: null,
    })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.parts.find((part) => part.text === text)?.title).toBeUndefined()
  })

  it.each(['BroBot', 'BroCrew'])(
    'labels recorded conversation headers from %s without rewriting them',
    (name) => {
      for (const [header, title] of [
        [
          `Composed by ${name} for this conversation at this launch:`,
          'What is true of this conversation, then the message',
        ],
        [
          `Composed by ${name} for this conversation at this launch. These sections replace the ones of the same name you were given earlier in this conversation:`,
          'What changed in what is true of this conversation, then the message',
        ],
      ]) {
        const records = rewritten(
          'codex',
          codex,
          FIRST,
          (text) => header + text.slice(text.indexOf('\n\n')),
        )
        const sent = sentIn('codex', records, FIRST)
        const turn = read('codex', records, {
          by: 'handed-over',
          text: sent,
          before: [],
          life: null,
        })
        if (!turn.found) throw new Error(turn.why)
        expect(turn.message).toBe(sent)
        expect(turn.parts.find((part) => part.author === 'the-message')).toMatchObject({
          text: sent,
          title,
        })
      }
    },
  )

  it.each([
    'Composed by AnotherApp for this conversation at this launch:\n\n',
    'Quoted: Composed by BroBot for this conversation at this launch:\n\n',
    'Composed by BroCrew for this conversation at this launch:\n',
  ])('keeps unrecognized or quoted framing under the message title: %s', (prefix) => {
    const records = rewritten('codex', codex, FIRST, () => prefix + FIRST)
    const sent = sentIn('codex', records, FIRST)
    const turn = read('codex', records, { by: 'handed-over', text: sent, before: [], life: null })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.message).toBe(sent)
    expect(turn.parts.find((part) => part.author === 'the-message')).toMatchObject({
      text: sent,
      title: 'The message',
    })
  })

  it('🔴 the first message, Codex’s developer messages and its own user messages, and its base prompt', () => {
    const sent = sentIn('codex', codex, FIRST)
    const turn = read('codex', codex, { by: 'handed-over', text: sent, before: [], life: null })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.version).toBe('0.160.0')
    // ⚑ This conversation's lead rides in front of the first message, in the same block.
    expect(turn.message).toBe(sent)
    expect(turn.message).toMatch(/^Composed by BroCrew for this conversation at this launch:/)
    expect(turn.message.endsWith(FIRST)).toBe(true)
    // ⚑ Each block of each message, as sent.
    expect(turn.parts.map((part) => [part.author, part.role])).toEqual([
      ['the-provider', 'developer'],
      ['the-provider', 'developer'],
      ['the-provider', 'developer'],
      ['the-provider', 'user'],
      ['the-provider', 'user'],
      ['the-message', 'user'],
    ])
    expect(turn.parts[0]?.text).toMatch(/^## Memory\n/)
    expect(turn.parts[1]?.text).toMatch(/^<skills_instructions>/)
    expect(turn.parts[2]?.text).toMatch(/^<permissions instructions>/)
    expect(turn.parts[3]?.text).toMatch(/^# AGENTS\.md instructions for \/scratch\/probe/)
    expect(turn.parts[4]?.text).toMatch(/^<environment_context>/)
    expect(turn.standing).toHaveLength(1)
    expect(turn.standing[0]?.label).toBe('base_instructions')
    expect(turn.standing[0]?.text).toMatch(/^You are Codex, a coding agent based on GPT-5\./)
    // ⚑ Its base prompt is kept: only what came after the model's first answer is left out.
    expect(turn.leavesOut).toEqual(['after-its-first-answer'])
    expect(turn.records.map((one) => one.label)).toContain('world_state')
    expect(turn.records.map((one) => one.label)).toContain('turn_context')
    expect(turn.records.every((one) => one.kind === 'not-sent')).toBe(true)
  })

  it('⚑ a later message: only its text was sent that turn', () => {
    const turn = read('codex', codex, {
      by: 'handed-over',
      text: sentIn('codex', codex, NOTE),
      before: [],
      life: null,
    })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.message).toMatch(/^Sent by Ada \(worker\), another agent/)
    expect(turn.parts.map((part) => part.author)).toEqual(['the-message'])
    // ⚑ The base prompt stands in front of every request of the conversation.
    expect(turn.standing[0]?.label).toBe('base_instructions')
  })
})

describe('§2b · ⛔ the exact text handed over, in one provider conversation', () => {
  const claude = lines('claude-transcript.jsonl')
  const codex = lines('codex-rollout.jsonl')

  it('🔴 words inside a message are not it, nor is its text with a character more or less', () => {
    const sent = sentIn('claude', claude, FIRST)
    expect(
      read('claude', claude, { by: 'handed-over', text: sent, before: [], life: null }).found,
    ).toBe(true)
    expect(
      read('claude', claude, { by: 'handed-over', text: FIRST, before: [], life: null }).found,
    ).toBe(false)
    expect(
      read('claude', claude, { by: 'handed-over', text: `${sent}\n`, before: [], life: null })
        .found,
    ).toBe(false)
    expect(
      read('claude', claude, { by: 'handed-over', text: sent.slice(1), before: [], life: null })
        .found,
    ).toBe(false)
    const theirs = sentIn('codex', codex, FIRST)
    expect(
      read('codex', codex, { by: 'handed-over', text: theirs, before: [], life: null }).found,
    ).toBe(true)
    expect(
      read('codex', codex, { by: 'handed-over', text: FIRST, before: [], life: null }).found,
    ).toBe(false)
    expect(
      read('codex', codex, { by: 'handed-over', text: `${theirs} `, before: [], life: null }).found,
    ).toBe(false)
  })

  it('🔴 a message with an image: found by its text, and the image named beside it', () => {
    const sent = sentIn('claude', claude, NOTE)
    const withAnImage = claude.map((line) => {
      const record = JSON.parse(line) as Json
      const message = record['message']
      if (record['type'] !== 'user' || !isJson(message) || message['content'] !== sent) return line
      const image = {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'AA' },
      }
      return JSON.stringify({
        ...record,
        message: { ...message, content: [image, { type: 'text', text: sent }] },
      })
    })
    const turn = read('claude', withAnImage, {
      by: 'handed-over',
      text: sent,
      before: [],
      life: null,
    })
    expect(turn.found && turn.message).toBe(`[an image]\n\n${sent}`)
    const theirs = sentIn('codex', codex, NOTE)
    const codexImage = codex.map((line) => {
      const record = JSON.parse(line) as Json
      const payload = record['payload']
      if (record['type'] !== 'response_item' || !isJson(payload)) return line
      const content = Array.isArray(payload['content']) ? (payload['content'] as unknown[]) : []
      const carries = content.some((block) => isJson(block) && block['text'] === theirs)
      if (!carries) return line
      const image = { type: 'input_image', image_url: 'data:,' }
      return JSON.stringify({ ...record, payload: { ...payload, content: [image, ...content] } })
    })
    const codexTurn = read('codex', codexImage, {
      by: 'handed-over',
      text: theirs,
      before: [],
      life: null,
    })
    expect(codexTurn.found && codexTurn.message).toBe(theirs)
    expect(codexTurn.found && codexTurn.parts.map((part) => part.text)).toEqual([
      '[an image]',
      theirs,
    ])
  })

  it('⚑ only in the provider conversation it was in', () => {
    const sent = sentIn('claude', claude, FIRST)
    const own = /"sessionId":"([^"]+)"/.exec(claude.join('\n'))?.[1] ?? ''
    expect(
      read('claude', claude, { by: 'handed-over', text: sent, before: [], life: own }).found,
    ).toBe(true)
    expect(
      read('claude', claude, { by: 'handed-over', text: sent, before: [], life: 'another' }).found,
    ).toBe(false)
    const theirs = sentIn('codex', codex, FIRST)
    const thread = /"id":"([^"]+)"/.exec(codex[0] ?? '')?.[1] ?? ''
    expect(
      read('codex', codex, { by: 'handed-over', text: theirs, before: [], life: thread }).found,
    ).toBe(true)
    expect(
      read('codex', codex, { by: 'handed-over', text: theirs, before: [], life: 'another' }).found,
    ).toBe(false)
  })
})

describe('§3 · ⛔ never dropped: what this build does not know is kept raw', () => {
  it('🔴 Claude Code: a record of a kind not known, inside the turn', () => {
    const claude = lines('claude-transcript.jsonl')
    const sent = sentIn('claude', claude, FIRST)
    const at = claude.findIndex((line) => line.includes(FIRST) && line.includes('"type":"user"'))
    const future = JSON.stringify({ type: 'brand_new_record', note: 'from a later version' })
    const turn = read('claude', [...claude.slice(0, at + 1), future, ...claude.slice(at + 1)], {
      by: 'handed-over',
      text: sent,
      before: [],
      life: null,
    })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.records).toContainEqual({
      label: 'brand_new_record',
      kind: 'unknown',
      raw: { type: 'brand_new_record', note: 'from a later version' },
    })
    // ⚑ …and an attachment of a kind not known, with its rendered text, is still shown as sent.
    const attachment = JSON.stringify({
      type: 'attachment',
      attachment: { type: 'a_new_reminder' },
      rendered: [{ content: '<system-reminder>\nNew.\n</system-reminder>' }],
      renderedRole: 'system',
    })
    const withIt = read('claude', [...claude.slice(0, at + 1), attachment], {
      by: 'handed-over',
      text: sent,
      before: [],
      life: null,
    })
    expect(withIt.found && withIt.parts.at(-1)).toEqual({
      author: 'the-provider',
      label: 'a_new_reminder',
      role: 'system',
      text: '<system-reminder>\nNew.\n</system-reminder>',
    })
  })

  it('🔴 Codex: a record of a kind not known, and a line that is not JSON', () => {
    const codex = lines('codex-rollout.jsonl')
    const at = codex.findIndex((line) => line.includes(NOTE))
    const future = JSON.stringify({ type: 'future_thing', payload: { type: 'x', n: 1 } })
    const turn = read('codex', [...codex.slice(0, at), future, '{torn', ...codex.slice(at)], {
      by: 'handed-over',
      text: sentIn('codex', codex, NOTE),
      before: [],
      life: null,
    })
    if (!turn.found) throw new Error(turn.why)
    expect(turn.records).toContainEqual({
      label: 'future_thing: x',
      kind: 'unknown',
      raw: { type: 'future_thing', payload: { type: 'x', n: 1 } },
    })
    expect(turn.records).toContainEqual({
      label: 'a line that is not JSON',
      kind: 'unknown',
      raw: '{torn',
    })
  })
})
