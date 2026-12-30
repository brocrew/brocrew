import { waitFor } from './cdp.mjs'
import { bounded } from './processes.mjs'

export async function createProviderTurn(run, cwd, { deadline = 60000, wait = waitFor } = {}) {
  const evaluate = (body) => bounded(run.cdp.evaluate(body), deadline)
  const sessionId = await evaluate(`
    const created = await window.api.runtime.createSession({provider:'claude', connectionId:'claude:sign-in', approvalMode:'auto',
      model:'fake-claude-a', cwd:${JSON.stringify(cwd)}});
    return created.sessionId;
  `)
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('Fixture session absent')
  return {
    async turn(text, expected) {
      // Use the normal window-owned person-turn command and verify the earned transcript reply.
      await evaluate(
        `await window.api.runtime.send({sessionId:${JSON.stringify(sessionId)}, text:${JSON.stringify(text)}}); return true`,
      )
      await bounded(
        wait(
          () =>
            evaluate(`
            const history = await window.api.runtime.latestHistory({sessionId:${JSON.stringify(sessionId)}});
            return history.entries.some(entry => entry.event.type === 'assistant_message' &&
              entry.event.text === ${JSON.stringify('echo: ' + expected)});
          `),
          20000,
        ),
        deadline,
      )
    },
    close: () =>
      bounded(
        evaluate(
          `await window.api.runtime.close({sessionId:${JSON.stringify(sessionId)}});return true`,
        ),
        5000,
      ),
  }
}
