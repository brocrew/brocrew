import { expect } from 'vitest'
import type { AuthState, Provider } from '../../src/shared/runtime-ipc'
import type { OfferedConnection, ProviderLaunchChoices } from '../../src/shared/provider-launch'
import type { mount } from './harness'

/** The launch read as the host answers it for the connection named, judged on its sign-in answer. */
export function launchChoicesOn(
  provider: Provider,
  named: string,
  auth: AuthState,
  connections: readonly OfferedConnection[],
): ProviderLaunchChoices {
  const usable = auth.state === 'usable'
  const pair = { model: 'fictional-model', effort: 'fictional-low' }
  return {
    list: {
      provider,
      standIn: null,
      lastPicked: null,
      notAsked: usable ? null : { ok: false, reason: 'refused', detail: 'No fictional login.' },
      models: usable
        ? [{ id: pair.model, label: 'Fictional model', isDefault: true, addedBy: 'the-provider' }]
        : [],
      startsOn: usable ? { ...pair, from: 'the-providers-default' } : null,
    },
    auth,
    ready: usable,
    ...(usable ? {} : { reason: 'No fictional login.' }),
    connections,
    defaultConnectionId: named,
    defaultModel: usable ? pair : null,
    defaultModelToSend: null,
  }
}

/** Picks a provider's connection and its one model in the New conversation picker, as a person does. */
export async function pickOn(
  screen: ReturnType<typeof mount>,
  provider: Provider,
  connectionId: string,
): Promise<void> {
  screen.q('model-picker-face').click()
  await expect.poll(() => screen.all(`model-picker-choose-${provider}`).length).toBe(1)
  screen.q(`model-picker-choose-${provider}`).click()
  const row = () =>
    screen.host.querySelector<HTMLInputElement>(
      `[data-cy="model-picker-connection"][data-connection="${connectionId}"] input`,
    )
  await expect.poll(row).not.toBeNull()
  row()!.click()
  await expect.poll(() => screen.all('model-picker-row').length).toBe(1)
  screen.q('model-picker-row').querySelector('input')!.click()
  await expect.poll(() => (screen.q('model-picker-take') as HTMLButtonElement).disabled).toBe(false)
  screen.q('model-picker-take').click()
}

/** Types a prompt in the New conversation composer. */
export function typeAPrompt(screen: ReturnType<typeof mount>): void {
  const composer = screen.q('prompt-input') as HTMLTextAreaElement
  composer.value = 'Review the fictional project.'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
}
