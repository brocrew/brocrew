import { expect, it } from 'vitest'
import { adminToken, boot, KEY, token } from './fixture.js'

const ready = { dictation: { ready: true }, speaking: { ready: true } }
const missing = {
  dictation: { ready: false, reason: 'Add your ElevenLabs key in Settings → Plugins.' },
  speaking: { ready: false, reason: 'Add your ElevenLabs key in Settings → Plugins.' },
}

it('reads the live key for both directions without asking ElevenLabs', async () => {
  const one = await boot({ withKey: false })
  const read = () => one.request('/v1/speech-readiness', adminToken)
  expect(await read()).toMatchObject({ status: 200, body: missing })
  expect(one.provider.requests).toEqual([])
  await one.apply({ action: 'save-key', key: KEY })
  const asked = [...one.provider.requests]
  expect(await read()).toMatchObject({ status: 200, body: ready })
  expect(one.provider.requests).toEqual(asked)
  await one.apply({ action: 'remove-key' })
  expect(await read()).toMatchObject({ status: 200, body: missing })
  expect(one.provider.requests).toEqual(asked)
})

it('keeps the local readiness of separate plugin homes separate', async () => {
  const first = await boot()
  const second = await boot({ withKey: false })
  expect((await first.request('/v1/speech-readiness', adminToken)).body).toEqual(ready)
  expect((await second.request('/v1/speech-readiness', adminToken)).body).toEqual(missing)
})

it('allows only the app admin channel to read setup', async () => {
  const one = await boot({ withKey: false })
  for (const credential of [undefined, token])
    expect((await one.request('/v1/speech-readiness', credential)).status).toBe(401)
  expect(one.provider.requests).toEqual([])
})
