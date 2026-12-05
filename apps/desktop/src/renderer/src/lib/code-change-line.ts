import type { RuntimeEvent } from '../../../shared/runtime-ipc'

export function codeChangeLine(
  change: Omit<Extract<RuntimeEvent, { type: 'code_change_published' }>, 'type'>,
): string {
  const url = new URL(change.url)
  const identifier =
    url.hostname === 'github.com' &&
    /\/pull\/[^/]+/.test(url.pathname) &&
    /^\d+$/.test(change.identifier)
      ? `PR #${change.identifier}`
      : change.identifier
  return `${identifier} ${change.action} · ${change.repo.slice(change.repo.lastIndexOf('/') + 1)}`
}
