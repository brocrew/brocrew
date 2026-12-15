import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { servePhone } from '../../src/main/phone/phone-access'
import { themeAssetResponse } from '../../src/main/themes/asset-protocol'
import { PHONE_LINK_HEADER, type PhoneThemeCommand } from '../../src/shared/phone-commands'
import type { ThemeRefused } from '../../src/shared/theme-library'
import { themeAssetUrl } from '../../src/shared/themes/css'
import { childTheme, createHostFixture, putTheme, RED_PNG } from './host-fixtures'
import { DEFINED } from './fixtures'

it('reads the Mac theme, carries its changes and serves its pictures on the current phone link', async () => {
  const fixture = await createHostFixture()
  await putTheme(
    fixture.builtIns,
    'defined',
    { ...DEFINED, brand: { mark: { layers: [{ image: 'assets/red.png', size: 'contain' }] } } },
    { 'assets/red.png': RED_PNG },
  )
  await putTheme(fixture.library, 'mine', childTheme('mine'))
  const store = fixture.store()
  expect(await store.start()).toMatchObject({
    active: 'defined',
    themes: expect.arrayContaining([expect.objectContaining({ id: 'defined', status: 'ok' })]),
  })
  const command = vi.fn(async () => null)
  const access = await servePhone({
    host: '127.0.0.1',
    assets: fixture.root,
    themes: store,
    command,
    localZone: () => null,
    beat: 60_000,
  })
  const stopChanges = store.onChanged((message) => access.publish({ kind: 'theme', message }))
  let socket: WebSocket | undefined
  try {
    const origin = new URL(access.scanUrl).origin
    const readCommand = { kind: 'theme' } satisfies PhoneThemeCommand
    const send = (body: unknown, cookie = '', link = '') =>
      fetch(`${origin}/api/command`, {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: cookie,
          'Content-Type': 'application/json',
          [PHONE_LINK_HEADER]: link,
        },
        body: JSON.stringify(body),
      })
    expect((await send(readCommand)).status).toBe(401)
    const pair = await fetch(`${origin}/api/pair`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scan: new URL(access.scanUrl).hash.slice(1) }),
    })
    expect(pair.status).toBe(204)
    const cookie = pair.headers.getSetCookie()[0]!.split(';')[0]!
    expect((await send(readCommand, cookie)).status).toBe(410)
    socket = new WebSocket(`${origin.replace('http:', 'ws:')}/events`, {
      headers: { Origin: origin, Cookie: cookie },
    })
    const [first] = await once(socket, 'message', { signal: AbortSignal.timeout(5_000) })
    const link = (JSON.parse(String(first)) as { id: string }).id
    expect(await (await send(readCommand, cookie, link)).json()).toEqual({ value: store.reading() })
    expect(command).not.toHaveBeenCalled()

    const reading = vi.spyOn(store, 'reading')
    const refused: ThemeRefused = { outcome: 'refused', rail: 'theme-unknown', problems: [] }
    reading.mockReturnValueOnce(refused)
    expect(await (await send(readCommand, cookie, link)).json()).toEqual({ value: refused })
    reading.mockRestore()
    // A long message reaches the dispatcher whole, as from the window: the phone sets no cap.
    const long = { kind: 'send', text: 'A fictional long message. '.repeat(10_000) }
    expect((await send(long, cookie, link)).status).toBe(200)
    expect(command).toHaveBeenCalledWith(long)

    const change = once(socket, 'message', { signal: AbortSignal.timeout(5_000) })
    expect(await store.set('mine')).toMatchObject({ outcome: 'ok' })
    const [notice] = await change
    expect(JSON.parse(String(notice))).toMatchObject({
      kind: 'theme',
      message: { active: 'mine', previous: 'defined' },
    })
    expect(await (await send(readCommand, cookie, link)).json()).toEqual({ value: store.reading() })

    const admitted = store.asset('defined', 'assets/red.png')!
    const picture = `${origin}/theme/defined/assets/red.png?v=${admitted.version}&link=${link}`
    const unpaired = await fetch(picture)
    expect(unpaired.status).toBe(401)
    expect(unpaired.headers.get('Cache-Control')).toBe('no-store')
    expect(
      (await fetch(picture.replace(link, 'old-link'), { headers: { Cookie: cookie } })).status,
    ).toBe(410)
    // CSS image requests carry cookies and the URL, without Origin or custom headers.
    const response = await fetch(picture, { headers: { Cookie: cookie } })
    const desktop = await themeAssetResponse(
      themeAssetUrl('defined', 'assets/red.png', admitted.version),
      store,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe(desktop!.contentType)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(desktop!.bytes)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(
      (
        await fetch(picture.replace(admitted.version, '0'.repeat(64)), {
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(404)
    const head = await fetch(picture, { method: 'HEAD', headers: { Cookie: cookie } })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    socket.close()
    await once(socket, 'close')
    expect((await send(readCommand, cookie, link)).status).toBe(410)
    expect((await fetch(picture, { headers: { Cookie: cookie } })).status).toBe(410)
  } finally {
    socket?.terminate()
    stopChanges()
    await access.stop()
    await fixture.cleanup()
  }
})
