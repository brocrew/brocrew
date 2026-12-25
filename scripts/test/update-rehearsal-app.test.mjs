import assert from 'node:assert/strict'
import { describe, expect, it, test } from 'vitest'
import {
  aScriptedModel,
  devToolsCalls,
  connectDevTools,
  openTheUpdatesMenu,
  press,
  saveRehearsalCodexKey,
} from '../lib/update-rehearsal-app.mjs'

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

test('opens Updates with the version button and leaves an already open menu alone', async () => {
  let open = false
  let clicks = 0
  const document = {
    querySelector(selector) {
      if (selector === '[data-cy="updates-menu"]') return open ? { textContent: 'Updates' } : null
      assert.equal(selector, '[data-cy="rail-version"]')
      return {
        scrollIntoView() {},
        getBoundingClientRect: () => ({ x: 10, y: 20, width: 40, height: 20 }),
      }
    },
  }
  const cdp = {
    evaluate: (body) => new AsyncFunction('document', body)(document),
    send: async (method, event) => {
      assert.equal(method, 'Input.dispatchMouseEvent')
      if (event.type === 'mouseReleased') {
        assert.equal(event.x, 30)
        assert.equal(event.y, 30)
        clicks += 1
        open = !open
      }
    },
  }
  await openTheUpdatesMenu(cdp)
  assert.equal(open, true)
  assert.equal(clicks, 1)
  await openTheUpdatesMenu(cdp)
  assert.equal(open, true)
  assert.equal(clicks, 1)
})

function keyWindow(result) {
  return {
    evaluate: (body) =>
      new AsyncFunction('window', body)({
        api: {
          runtime: {
            setApiKey: async ({ provider }) => {
              assert.equal(provider, 'codex')
              if (result instanceof Error) throw result
              return result
            },
          },
        },
      }),
  }
}

test('the shared fictional key setup keeps only a successful usable status', async () => {
  const facts = await saveRehearsalCodexKey(
    keyWindow({ provider: 'codex', set: true, inUse: true, unexpected: 'discard-this-field' }),
  )
  assert.equal(facts.set, true)
  assert.equal(facts.inUse, true)
  assert.equal(facts.refused, false)
  assert.equal(JSON.stringify(facts).includes('discard-this-field'), false)
})

test('a resolved key refusal or unreadable save cannot proceed to a fixture turn', async () => {
  for (const status of [
    { provider: 'codex', set: false, inUse: false, refused: 'discard-refusal-detail' },
    { provider: 'codex', set: true, inUse: false },
    { provider: 'codex', set: true, inUse: true, readState: 'unreadable' },
    { provider: 'claude', set: true, inUse: true },
    new Error('discard-thrown-detail'),
  ]) {
    await assert.rejects(saveRehearsalCodexKey(keyWindow(status)), (error) => {
      assert.match(error.message, /not saved and usable/)
      assert.equal(error.message.includes('discard-'), false)
      return true
    })
  }
})

test('the shared model records response ids and completion without headers or request bodies', async () => {
  const model = await aScriptedModel(null, () => 'test')
  try {
    const expected = model.nextResponseId()
    const response = await fetch(`http://127.0.0.1:${model.port}/v1/responses?discard-query`, {
      method: 'POST',
      headers: { 'x-test-private': 'discard-header' },
      body: 'discard-body',
    })
    assert.equal(response.status, 200)
    assert.match(await response.text(), new RegExp(expected))
    assert.deepEqual(model.requests, [
      {
        received: true,
        post: true,
        responsesRoute: true,
        modelsRoute: false,
        responseId: expected,
        held: false,
        completed: true,
      },
    ])
    assert.equal(JSON.stringify(model.requests).includes('discard-'), false)
    assert.notEqual(model.nextResponseId(), expected)
  } finally {
    model.closeAllConnections()
    await new Promise((done) => model.close(done))
  }
})

test('the shared model still holds and releases the Windows refusal turn', async () => {
  const model = await aScriptedModel('fictional-hold', () => 'test')
  try {
    const response = await fetch(`http://127.0.0.1:${model.port}/v1/responses`, {
      method: 'POST',
      body: 'fictional-hold',
    })
    assert.equal(model.isHolding(), true)
    assert.equal(model.requests[0].completed, false)
    model.release()
    assert.match(await response.text(), /response.completed/)
    assert.equal(model.requests[0].completed, true)
  } finally {
    model.closeAllConnections()
    await new Promise((done) => model.close(done))
  }
})

/**
 * The checks' DevTools calls, held on a socket made here: each call is answered, refused or
 * failed in bounded time, so a window that stops answering ends the lane with its method named.
 */

/** A DevTools socket that answers only when told to. */
function aSocket() {
  const target = new EventTarget()
  const sent = []
  return {
    sent,
    addEventListener: (...args) => target.addEventListener(...args),
    send: (text) => sent.push(JSON.parse(text)),
    answer: (message) =>
      target.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(message) })),
    close: () => target.dispatchEvent(new Event('close')),
  }
}

describe('devToolsCalls', () => {
  it('answers a call with its result, and refuses one with the window’s error', async () => {
    const socket = aSocket()
    const send = devToolsCalls(socket, { answerWithin: 1_000 })
    const answered = send('Runtime.evaluate', { expression: '1' })
    const refused = send('Page.captureScreenshot')
    expect(socket.sent.map((one) => one.method)).toEqual([
      'Runtime.evaluate',
      'Page.captureScreenshot',
    ])
    socket.answer({ id: socket.sent[1].id, error: { message: 'Not attached' } })
    socket.answer({ id: socket.sent[0].id, result: { result: { value: 1 } } })
    await expect(answered).resolves.toEqual({ result: { value: 1 } })
    await expect(refused).rejects.toThrow('Page.captureScreenshot: Not attached')
  })

  it('fails a call the window never answers, naming its method', async () => {
    const socket = aSocket()
    const send = devToolsCalls(socket, { answerWithin: 50 })
    const started = Date.now()
    await expect(send('Page.captureScreenshot', { format: 'png' })).rejects.toThrow(
      'Page.captureScreenshot: the window did not answer in 0.05 s',
    )
    expect(Date.now() - started).toBeLessThan(1_000)
    // ⚑ A late answer to a call already failed is dropped, and a later call still works.
    socket.answer({ id: socket.sent[0].id, result: {} })
    const next = send('Runtime.evaluate')
    socket.answer({ id: socket.sent[1].id, result: { ok: true } })
    await expect(next).resolves.toEqual({ ok: true })
  })

  it('fails every waiting call, and each later one, once the connection closes', async () => {
    const socket = aSocket()
    const send = devToolsCalls(socket, { answerWithin: 60_000 })
    const waiting = [send('Runtime.evaluate'), send('Input.dispatchMouseEvent')]
    socket.close()
    await expect(waiting[0]).rejects.toThrow(
      'Runtime.evaluate: the window’s DevTools connection closed',
    )
    await expect(waiting[1]).rejects.toThrow(
      'Input.dispatchMouseEvent: the window’s DevTools connection closed',
    )
    await expect(send('Runtime.evaluate')).rejects.toThrow('connection closed')
    expect(socket.sent).toHaveLength(2)
  })
})

describe('shared pointer and connection guards', () => {
  it('refuses a non-loopback DevTools endpoint before opening any connection', async () => {
    await expect(connectDevTools('ws://example.invalid/page')).rejects.toThrow('loopback')
  })
  for (const mode of ['visible', 'hidden', 'disabled'])
    it(`keeps actual pointer input bound to a ${mode} control`, async () => {
      const sent = []
      const one = {
        disabled: mode === 'disabled',
        scrollIntoView() {},
        getBoundingClientRect: () => ({
          x: 10,
          y: 20,
          width: mode === 'hidden' ? 0 : 100,
          height: 40,
        }),
      }
      const cdp = {
        evaluate: (body) => new AsyncFunction('document', body)({ querySelector: () => one }),
        send: async (method, value) => sent.push({ method, value }),
      }
      if (mode !== 'visible') {
        await expect(press(cdp, '[data-cy=fixture]', { wait: 0 })).rejects.toThrow()
        expect(sent).toEqual([])
      } else {
        await press(cdp, '[data-cy=fixture]', { wait: 0 })
        expect(sent.map((one) => one.value.type)).toEqual([
          'mouseMoved',
          'mousePressed',
          'mouseReleased',
        ])
        expect(sent.every((one) => one.value.x === 60 && one.value.y === 40)).toBe(true)
      }
    })
})
