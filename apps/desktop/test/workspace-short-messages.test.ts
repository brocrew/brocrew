import { expect, it, vi } from 'vitest'
import { workspaceLaunchMessage } from '../src/main/workspace-routing'
import { WorkspaceRoutingError } from '../src/main/workspace-routing-store'
import { WorkspaceUnavailable } from '../src/main/workspace-startup'

it.each([
  [
    new WorkspaceUnavailable('/fictional/missing/data.sqlite', new Error('test missing file')),
    "BroCrew couldn't open this workspace. Choose another workspace.",
  ],
  [
    new WorkspaceRoutingError(
      'invalid-json',
      '/fictional/workspaces.json',
      undefined,
      new Error('test invalid JSON'),
    ),
    "BroCrew couldn't read its list of workspaces. Try again.",
  ],
])('keeps the native launch message short and its complete error in logs', (error, expected) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(workspaceLaunchMessage(error)).toBe(expected)
    expect(workspaceLaunchMessage(error)).not.toContain('/fictional/')
    expect(log).toHaveBeenCalledWith(error)
    expect((error as Error).cause).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('/fictional/')
  } finally {
    log.mockRestore()
  }
})
