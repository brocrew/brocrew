import { readFile, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { systemPlayer } from '../src/player.js'
import { A, B, boot, KEY, temporary } from './fixture.js'

const choose = (voice_id: string) => ({ voice_id })
const saved = (slug: string, name: string, voiceId: string) => ({ slug, name, voiceId })
// The saved choices as stored; the page's voice names depend on the list having loaded.
const savedRows = async (f: Awaited<ReturnType<typeof boot>>) =>
  (await f.view()).assignments.map(
    ({ slug, name, voiceId }: { slug: string; name: string; voiceId: string }) => ({
      slug,
      name,
      voiceId,
    }),
  )
const PLAYED = 'Played to the end on the person’s computer.'
const PLAYER_FAILED =
  'Not played: the computer’s audio player failed. ElevenLabs made the speech. The person can check the sound on their computer.'
const intro = (template = '{agent-name} the {agent-slug} is talking') => ({
  action: 'save-intro',
  enabled: true,
  template,
})

it('1. keeps a separate choice for each agent', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'), A)
  await f.call('choose_voice', choose('voice-b'), B)
  expect(await savedRows(f)).toEqual([
    saved('lark', 'Lark', 'voice-a'),
    saved('wren', 'Wren', 'voice-b'),
  ])
  await f.call('speak', { text: 'Hello A' }, A)
  await f.call('speak', { text: 'Hello B' }, B)
  expect(f.provider.syntheses.map(({ voice }) => voice)).toEqual(['voice-a', 'voice-b'])
})

it('2. keeps voices in two new conversations after the plugin stops and starts', async () => {
  const first = await boot()
  await first.call('choose_voice', choose('voice-a'), A)
  await first.call('choose_voice', choose('voice-b'), B)
  await first.stop()
  const f = await boot({ home: first.home, provider: first.provider, withKey: false })
  for (const conversation of ['second', 'third']) {
    expect((await f.call('speak', { text: 'A' }, A, conversation)).voiceId).toBe('voice-a')
    expect((await f.call('speak', { text: 'B' }, B, conversation)).voiceId).toBe('voice-b')
  }
})

it('3. changing one voice leaves the other agent’s choice alone', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'), A)
  await f.call('choose_voice', choose('voice-b'), B)
  await f.call('choose_voice', choose('voice-c'), A)
  expect(await savedRows(f)).toEqual([
    saved('lark', 'Lark', 'voice-c'),
    saved('wren', 'Wren', 'voice-b'),
  ])
})

it('4. reports a vanished voice and keeps the assignment', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'))
  f.provider.displayed.delete('voice-a')
  expect(await f.refuse('speak', { text: 'Speech' })).toContain('This voice is unavailable')
  expect(f.provider.syntheses.map(({ voice }) => voice)).toEqual(['voice-a'])
  expect(await savedRows(f)).toEqual([saved('lark', 'Lark', 'voice-a')])
})

it('5. pages to a selectable unnamed voice and forwards voice search', async () => {
  const f = await boot()
  const voices = await f.call('list_voices')
  expect(voices.at(-1)).toEqual({
    id: 'voice-d',
    name: '(unnamed voice)',
    labels: {},
    agents: 0,
    others: 0,
    usedBy: [],
  })
  expect(f.provider.lists.map(({ page }) => page)).toEqual([null, 'second'])
  expect(await f.call('choose_voice', choose('voice-d'))).toEqual({
    voiceId: 'voice-d',
    name: '(unnamed voice)',
  })
  expect(await f.call('list_voices', { search: 'ced' })).toEqual([
    { id: 'voice-c', name: 'Cedar', labels: {}, agents: 0, others: 0, usedBy: [] },
  ])
  expect(f.provider.lists.at(-1)?.search).toBe('ced')
})

it('6. refuses every tool without the host identity and makes no provider requests', async () => {
  const f = await boot()
  for (const [name, args] of [
    ['list_voices', {}],
    ['choose_voice', choose('voice-a')],
    ['speak', { text: 'Speech' }],
  ] as const)
    expect(await f.refuse(name, args, null)).toContain('did not identify the calling agent')
  expect(f.provider.lists).toEqual([])
  expect(f.provider.syntheses).toEqual([])
})

it.skipIf(process.platform === 'win32')(
  '7. keeps the made-up key in private storage and out of the real child launch, responses and logs',
  async () => {
    const folder = temporary()
    const record = join(folder, 'child.json')
    const command = join(folder, 'fixture-player')
    await writeFile(
      command,
      `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  argv: process.argv.slice(2), inheritedKey: Object.values(process.env).includes(${JSON.stringify(KEY)})
}))
`,
      { mode: 0o700 },
    )
    vi.stubEnv('FICTIONAL_ELEVENLABS_TEST', KEY)
    const f = await boot({ player: systemPlayer({ platform: 'darwin', macPlay: command }) })
    try {
      await f.call('choose_voice', choose('voice-a'))
      const reply = await f.call('speak', { text: 'Test' })
      await vi.waitFor(async () =>
        expect(JSON.parse(await readFile(record, 'utf8'))).toEqual({
          argv: [join(f.home, 'playing.mp3')],
          inheritedKey: false,
        }),
      )
      f.provider.deny()
      const error = await f.refuse('speak', { text: 'Refused' })
      expect(error).toContain('ElevenLabs refused this key')
      await f.apply({ action: 'save-key', key: KEY })
      expect(JSON.stringify([reply, error, await f.view(), f.logs])).not.toContain(KEY)
      expect((await f.view()).keyResult).toBe('refused')
      expect(statSync(join(f.home, 'api-key')).mode & 0o777).toBe(0o600)
    } finally {
      vi.unstubAllEnvs()
    }
  },
)

it('8. reports the voice used, synthesis and playback separately', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'))
  expect(await f.call('speak', { text: 'Test' })).toEqual({
    voiceId: 'voice-a',
    made: 'Speech made by ElevenLabs.',
    playback: PLAYED,
  })
})

it('says first that the key is missing, whatever an agent asks for', async () => {
  const f = await boot({ withKey: false })
  const missing =
    'The ElevenLabs key is missing. The person can add it in Settings → Plugins → ElevenLabs.'
  expect(await f.refuse('speak', { text: 'Test' })).toBe(missing)
  expect(await f.refuse('list_voices')).toBe(missing)
  expect(await f.refuse('choose_voice', choose('voice-a'))).toBe(missing)
})

it('9. speaks nothing before an agent chooses, then reuses its voice', async () => {
  const f = await boot()
  const refusal = await f.refuse('speak', { text: 'Test' })
  expect(refusal).toBe(
    'You are Lark (lark). No voice chosen yet. Call list_voices, pick a voice whose labels and description fit you (one no agent uses comes first), then call choose_voice with its id and, if you like, a speed.',
  )
  expect(refusal).not.toMatch(/\b(female|male|woman|man)\b/i)
  expect(f.provider.syntheses).toEqual([])
  await f.call('choose_voice', choose('voice-a'))
  for (const text of ['First', 'Second']) await f.call('speak', { text })
  expect(f.provider.syntheses.map(({ voice }) => voice)).toEqual(['voice-a', 'voice-a'])
})

it('10. lists how many agents use each voice, puts unused voices first, frees the old one, and resolves a race once', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'))
  expect((await f.call('list_voices')).slice(0, 2)).toEqual([
    {
      id: 'voice-a',
      name: 'Ash',
      labels: { gender: 'female', accent: 'british' },
      description: 'Warm and calm',
      agents: 1,
      others: 0,
      usedBy: [A],
    },
    {
      id: 'voice-b',
      name: 'Birch',
      labels: { gender: 'male', age: 'old' },
      agents: 0,
      others: 0,
      usedBy: [],
    },
  ])
  const refused = await f.refuse('choose_voice', choose('voice-a'), B)
  expect(refused).toContain('already used by Lark (lark)')
  expect(refused).toContain('whose others is 0')
  await f.call('choose_voice', choose('voice-b'), A)
  expect((await f.call('list_voices'))[0].agents).toBe(0)
  const other = await f.client()
  const replies = await Promise.all([
    f.raw('choose_voice', choose('voice-c'), A, 'one'),
    f.raw('choose_voice', choose('voice-c'), B, 'two', other),
  ])
  const assignments = (await f.view()).assignments.filter(
    ({ voiceId }: { voiceId: string }) => voiceId === 'voice-c',
  )
  expect(assignments).toHaveLength(1)
  const [owner] = assignments
  const winner = owner.slug === A.slug ? 0 : 1
  expect(replies[winner].isError).toBeFalsy()
  expect(JSON.parse(replies[winner].content[0].text)).toEqual({
    voiceId: 'voice-c',
    name: 'Cedar',
  })
  expect(replies[1 - winner].isError).toBe(true)
  expect(replies[1 - winner].content[0].text).toContain(
    `Voice Cedar (voice-c) is already used by ${owner.name} (${owner.slug})`,
  )
})

it('shares a voice only when none is free, and only one of the least used', async () => {
  const f = await boot()
  for (const id of ['voice-c', 'voice-d']) f.provider.displayed.delete(id)
  const C = { slug: 'finch', name: 'Finch' }
  const D = { slug: 'swift', name: 'Swift' }
  await f.call('choose_voice', choose('voice-a'), A)
  await f.call('choose_voice', choose('voice-b'), B)
  expect(await f.call('choose_voice', choose('voice-a'), C)).toEqual({
    voiceId: 'voice-a',
    name: 'Ash',
    sharedWithAgents: 1,
  })
  expect((await f.call('list_voices'))[0]).toMatchObject({ agents: 2, others: 1 })
  expect((await f.call('list_voices', {}, D))[0]).toMatchObject({ agents: 2, others: 2 })
  const refusal = await f.refuse('choose_voice', choose('voice-a'), D)
  expect(refusal).toContain('No voice is free')
  expect(refusal).toContain('used by 2 other agents')
  expect(refusal).toContain('whose others is 1, the fewest')
  expect(await f.call('choose_voice', choose('voice-b'), D)).toMatchObject({ voiceId: 'voice-b' })
  // An unused voice appears; changing only the speed on the shared voice adds no sharer.
  f.provider.displayed.set('voice-c', 'Cedar')
  expect(await f.call('choose_voice', { voice_id: 'voice-a', speed: 0.9 }, C)).toMatchObject({
    voiceId: 'voice-a',
    speed: 0.9,
  })
})

it('says so when the account has no voices', async () => {
  const f = await boot()
  f.provider.displayed.clear()
  expect(await f.refuse('choose_voice', choose('voice-a'))).toContain(
    'This ElevenLabs account has no voices. Tell the person to add voices to their ElevenLabs account.',
  )
})

it('keeps each agent’s speaking speed with its voice and sends it to ElevenLabs', async () => {
  const f = await boot()
  expect(await f.call('choose_voice', { voice_id: 'voice-a', speed: 1.1 })).toMatchObject({
    speed: 1.1,
  })
  await f.call('speak', { text: 'Quick' })
  await f.call('choose_voice', { voice_id: 'voice-b' }, B)
  await f.call('speak', { text: 'Normal' }, B)
  expect(f.provider.syntheses).toEqual([
    { voice: 'voice-a', text: 'Quick', speed: 1.1 },
    { voice: 'voice-b', text: 'Normal' },
  ])
  // Choosing the same voice again without a speed keeps the speed; a new voice resets it.
  await f.call('choose_voice', { voice_id: 'voice-a' })
  expect((await f.view()).assignments[0]).toMatchObject({ voiceId: 'voice-a', speed: 1.1 })
  await f.call('choose_voice', { voice_id: 'voice-c' })
  expect((await f.view()).assignments[0].speed).toBeUndefined()
  for (const speed of [0.5, 1.5, 'fast']) {
    expect(await f.refuse('choose_voice', { voice_id: 'voice-c', speed })).toMatch(/speed/i)
  }
})

it('11. falls back to the slug and refreshes a renamed agent in place', async () => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'), { slug: A.slug, name: '' })
  expect(await savedRows(f)).toEqual([saved('lark', 'lark', 'voice-a')])
  await f.call('list_voices', {}, { ...A, name: 'Skylark' })
  expect(await savedRows(f)).toEqual([saved('lark', 'Skylark', 'voice-a')])
})

it('12. fills and edits the intro on stdin and only makes the message at ElevenLabs', async () => {
  const commands: Array<{ file: string; args: string[]; stdin?: string }> = []
  const player = systemPlayer({
    platform: 'darwin',
    macSay: process.execPath,
    execute: async (command) => {
      commands.push(command)
    },
  })
  const f = await boot({ player })
  expect((await f.view()).intro.enabled).toBe(false)
  await f.call('choose_voice', choose('voice-a'))
  await f.apply(intro())
  await f.call('speak', { text: 'One' }, { ...A, name: '-Lark' })
  await vi.waitFor(() => expect(commands).toHaveLength(2))
  await f.apply(intro('From {agent-slug}'))
  await f.call('speak', { text: 'Two' })
  await vi.waitFor(() => expect(commands).toHaveLength(4))
  expect(commands.filter(({ stdin }) => stdin !== undefined)).toEqual([
    { file: process.execPath, args: ['-f', '-'], stdin: '-Lark the lark is talking' },
    { file: process.execPath, args: ['-f', '-'], stdin: 'From lark' },
  ])
  expect(f.provider.syntheses.map(({ text }) => text)).toEqual(['One', 'Two'])
})

it('13. reserves before synthesis and does not split an intro from its message', async () => {
  const events: string[] = []
  const finishFirst = Promise.withResolvers<void>()
  const f = await boot({
    player: {
      introAvailable: () => true,
      async intro(text) {
        events.push(text)
      },
      async play(file) {
        const audio = await readFile(file, 'utf8')
        events.push(audio)
        if (audio.endsWith('first')) await finishFirst.promise
      },
    },
  })
  const release = f.provider.hold('first')
  try {
    await f.call('choose_voice', choose('voice-a'))
    await f.call('choose_voice', choose('voice-b'), B)
    await f.apply(intro('Intro {agent-slug}'))
    const other = await f.client()
    const first = f.call('speak', { text: 'first' })
    await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(1))
    let firstAnswered = false
    void first.then(() => (firstAnswered = true))
    let answered = false
    const second = f.call('speak', { text: 'second' }, B, 'other', other).then((reply) => {
      answered = true
      return reply
    })
    await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(2))
    expect(events).toEqual([])
    release()
    await vi.waitFor(() => expect(events).toEqual(['Intro lark', 'fake-mp3:first']))
    // Neither is answered while its message has yet to finish.
    expect([firstAnswered, answered]).toEqual([false, false])
    finishFirst.resolve()
    expect((await first).waited).toBeUndefined()
    expect(await second).toMatchObject({
      playback: PLAYED,
      waited: 'It waited behind 1 message first.',
    })
    await vi.waitFor(() =>
      expect(events).toEqual(['Intro lark', 'fake-mp3:first', 'Intro wren', 'fake-mp3:second']),
    )
  } finally {
    release()
    finishFirst.resolve()
  }
})

it('14. says in its answer that the intro was not played, and why, and still plays the message', async () => {
  const play = vi.fn(async () => {})
  const builtIn = vi.fn(async () => {
    throw new Error(KEY)
  })
  const available = vi.fn(() => false)
  const f = await boot({ player: { introAvailable: available, intro: builtIn, play } })
  await f.call('choose_voice', choose('voice-a'))
  await f.apply(intro())
  expect(await f.call('speak', { text: 'One' })).toEqual({
    voiceId: 'voice-a',
    made: 'Speech made by ElevenLabs.',
    playback: PLAYED,
    intro: 'Intro not played. The built-in speech command is unavailable.',
  })
  expect(builtIn).not.toHaveBeenCalled()
  available.mockReturnValue(true)
  expect(await f.call('speak', { text: 'Two' })).toMatchObject({
    playback: PLAYED,
    intro: 'Intro not played. The built-in voice failed.',
  })
  expect(play).toHaveBeenCalledTimes(2)
  expect(f.logs.map((line) => JSON.parse(line).msg)).toEqual(['Built-in intro failed.'])
  expect(f.logs.join()).not.toContain(KEY)
})

it('advances after a failed synthesis, and says when the computer could not play', async () => {
  const play = vi.fn(async () => {})
  play.mockRejectedValueOnce(new Error('fictional player failed'))
  const f = await boot({ player: { introAvailable: () => true, intro: async () => {}, play } })
  await f.call('choose_voice', choose('voice-a'))
  await f.call('choose_voice', choose('voice-b'), B)
  f.provider.displayed.delete('voice-a')
  const release = f.provider.hold('first')
  try {
    const failed = f.refuse('speak', { text: 'first' })
    await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(1))
    const second = f.refuse('speak', { text: 'second' }, B)
    await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(2))
    release()
    expect(await failed).toContain('This voice is unavailable')
    expect(await second).toBe(PLAYER_FAILED)
    expect((await f.call('speak', { text: 'third' }, B)).playback).toBe(PLAYED)
    expect(play).toHaveBeenCalledTimes(2)
  } finally {
    release()
  }
})

/** A player that plays until it is told to stop, or until the test lets it end. */
function heldPlayer() {
  const played: string[] = []
  const stopped: string[] = []
  let finish = () => {}
  return {
    played,
    stopped,
    end: () => finish(),
    player: {
      introAvailable: () => true,
      intro: async () => {},
      async play(file: string, signal: AbortSignal) {
        const audio = await readFile(file, 'utf8')
        played.push(audio)
        await new Promise<void>((resolve, reject) => {
          finish = resolve
          signal.addEventListener('abort', () => {
            stopped.push(audio)
            reject(new Error('stopped'))
          })
        })
      },
    },
  }
}

it('gives up on a player that never finishes, says so, and plays the next message', async () => {
  const held = heldPlayer()
  const f = await boot({ player: held.player, spareMs: 100 })
  await f.call('choose_voice', choose('voice-a'))
  expect(await f.refuse('speak', { text: 'stuck' })).toBe(
    'Not played to the end: the computer’s audio player did not finish in time. ElevenLabs made the speech. The person can check the sound on their computer.',
  )
  expect(held.stopped).toEqual(['fake-mp3:stuck'])
  const next = f.call('speak', { text: 'next' })
  await vi.waitFor(() => expect(held.played).toHaveLength(2))
  held.end()
  expect((await next).playback).toBe(PLAYED)
})

it.skipIf(process.platform === 'win32')(
  'ends a real player that ignores being asked to stop, so the queue moves on',
  async () => {
    const stubborn = join(temporary(), 'stubborn-player')
    await writeFile(stubborn, "#!/bin/sh\ntrap '' TERM\nexec sleep 60\n", { mode: 0o700 })
    const f = await boot({
      player: systemPlayer({ platform: 'darwin', macPlay: stubborn }),
      spareMs: 200,
    })
    await f.call('choose_voice', choose('voice-a'))
    for (const text of ['first', 'second'])
      expect(await f.refuse('speak', { text })).toContain('did not finish in time')
  },
)

it('stops the sound of a call the person stopped, and never plays one stopped while waiting', async () => {
  const held = heldPlayer()
  const f = await boot({ player: held.player })
  await f.call('choose_voice', choose('voice-a'))
  await f.call('choose_voice', choose('voice-b'), B)
  const playing = new AbortController()
  const waiting = new AbortController()
  const call = (text: string, signal: AbortSignal, voiceOf = A) =>
    f.primary
      .callTool({ name: 'speak', arguments: { text }, _meta: f.meta(voiceOf) }, undefined, {
        signal,
      })
      .catch(() => 'stopped')
  const first = call('first', playing.signal)
  await vi.waitFor(() => expect(held.played).toHaveLength(1))
  const second = call('second', waiting.signal, B)
  const third = f.call('speak', { text: 'third' })
  await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(3))
  waiting.abort()
  await second
  playing.abort()
  await first
  await vi.waitFor(() => expect(held.stopped).toEqual(['fake-mp3:first']))
  await vi.waitFor(() => expect(held.played).toEqual(['fake-mp3:first', 'fake-mp3:third']), {
    timeout: 4000,
  })
  held.end()
  expect((await third).playback).toBe(PLAYED)
})

it('does not start a message whose call is cut off just after the one playing, as at quit', async () => {
  const held = heldPlayer()
  const f = await boot({ player: held.player })
  await f.call('choose_voice', choose('voice-a'))
  await f.call('choose_voice', choose('voice-b'), B)
  const stops = [new AbortController(), new AbortController()]
  const calls = [A, B].map((agent, n) =>
    f.primary
      .callTool(
        { name: 'speak', arguments: { text: agent.slug }, _meta: f.meta(agent) },
        undefined,
        { signal: stops[n]!.signal },
      )
      .catch(() => 'stopped'),
  )
  await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(2))
  await vi.waitFor(() => expect(held.played).toHaveLength(1))
  stops[0]!.abort()
  await vi.waitFor(() => expect(held.stopped).toHaveLength(1))
  stops[1]!.abort()
  await Promise.all(calls)
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(held.played).toHaveLength(1)
})

it('tells the calls still waiting that nothing more will be played when the plugin stops', async () => {
  const held = heldPlayer()
  const f = await boot({ player: held.player })
  await f.call('choose_voice', choose('voice-a'))
  await f.call('choose_voice', choose('voice-b'), B)
  const first = f.refuse('speak', { text: 'first' })
  await vi.waitFor(() => expect(held.played).toHaveLength(1))
  const second = f.refuse('speak', { text: 'second' }, B)
  await vi.waitFor(() => expect(f.provider.syntheses).toHaveLength(2))
  await f.shutDown()
  const why =
    'the ElevenLabs plugin was stopped (BroCrew closed, or the plugin was restarted, updated or turned off).'
  expect(await first).toBe(`Not played to the end: ${why}`)
  expect(await second).toBe(`Not played: ${why}`)
  expect(held.played).toEqual(['fake-mp3:first'])
})

it('keeps a waiting call alive by saying it is still there', async () => {
  const held = heldPlayer()
  const f = await boot({ player: held.player, progressMs: 100 })
  await f.call('choose_voice', choose('voice-a'))
  let heard = 0
  // Shorter than the wait, as BroCrew's own minute is for a long queue.
  const reply = f.primary.callTool(
    { name: 'speak', arguments: { text: 'long' }, _meta: f.meta(A) },
    undefined,
    { timeout: 500, resetTimeoutOnProgress: true, onprogress: () => heard++ },
  )
  await vi.waitFor(() => expect(heard).toBeGreaterThan(8), { timeout: 4000 })
  held.end()
  expect(JSON.stringify(await reply)).toContain(PLAYED)
})

it.each([
  [
    402,
    'insufficient_credits',
    'The ElevenLabs credits are used up. The person can add credits in their ElevenLabs account.',
  ],
  [
    401,
    'quota_exceeded',
    'The ElevenLabs credits are used up. The person can add credits in their ElevenLabs account.',
  ],
  [
    401,
    'invalid_api_key',
    'ElevenLabs refused this key. The person can save another key in Settings → Plugins → ElevenLabs.',
  ],
  [403, 'insufficient_permissions', 'ElevenLabs refused this key: a permission is missing.'],
  [
    403,
    'subscription_required',
    'ElevenLabs could not complete the request (subscription_required).',
  ],
  [400, 'text_too_long', 'ElevenLabs could not complete the request (text_too_long).'],
  [
    429,
    'concurrent_limit_exceeded',
    'ElevenLabs could not complete the request (concurrent_limit_exceeded).',
  ],
  [500, 'Not a name, but text', 'ElevenLabs could not complete the request.'],
  [
    402,
    'subscription_required',
    'ElevenLabs could not complete the request (subscription_required).',
  ],
])('tells an agent why ElevenLabs refused to speak: %i %s', async (status, code, says) => {
  const f = await boot()
  await f.call('choose_voice', choose('voice-a'))
  f.provider.refuseWith(status, code)
  expect(await f.refuse('speak', { text: 'Hello' })).toBe(says)
})

it('passes both Windows inputs on stdin with fixed PowerShell commands', async () => {
  const execute = vi.fn(async () => {})
  const player = systemPlayer({ platform: 'win32', windowsRoot: 'C:\\Windows', execute })
  await player.intro('-Lark; still text', AbortSignal.timeout(1000))
  await player.play('C:\\Private folder\\playing.mp3', AbortSignal.timeout(1000))
  expect(execute).toHaveBeenCalledTimes(2)
  for (const [index, stdin, library] of [
    [1, '-Lark; still text', 'System.Speech'],
    [2, 'C:\\Private folder\\playing.mp3', 'System.Windows.Media.MediaPlayer'],
  ] as const) {
    const [command, env] = execute.mock.calls[index - 1] as unknown as [
      { args: string[]; file: string; stdin: string },
      NodeJS.ProcessEnv,
    ]
    expect(command.file).toContain('powershell.exe')
    expect(command.stdin).toBe(stdin)
    expect(command.args).not.toContain(stdin)
    const script = Buffer.from(command.args.at(-1)!, 'base64').toString('utf16le')
    expect(script).toContain(library)
    // Before anything else, or PowerShell searches every module on the PC and starts very late.
    expect(script.split('\n')[0]).toBe('$env:PSModulePath = "$PSHOME\\Modules"')
    expect(env).toEqual({ SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows' })
  }
})
