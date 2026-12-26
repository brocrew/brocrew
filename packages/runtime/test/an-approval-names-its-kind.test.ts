import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { beyondTheCard, codexToolApproval } from '../src/codex/external-mcp'
import { approvalDetails } from '../src/codex/runtime-parts/request-cards'
import { permissionCard } from '../src/opencode/requests'
import { firstOfType, has, init, sdkToolCall, startFake, toolOpts } from './fake-claude-query'

/** An approval names what it surely lets the agent do, and nothing where that isn't certain. */

describe('Claude Code', () => {
  it.each([
    ['Bash', { command: 'cat notes.txt > copy.txt' }, 'run-a-command'],
    ['PowerShell', { command: 'Get-Location' }, 'run-a-command'],
    ['Read', { file_path: '/tmp/x/a.txt' }, 'read-a-file'],
    ['Write', { file_path: '/tmp/x/a.txt', content: 'hello' }, 'write-a-file'],
    ['Edit', { file_path: '/tmp/x/a.txt' }, 'change-files'],
    ['WebFetch', { url: 'https://example.com' }, 'read-a-web-page'],
    ['mcp__mail__send', { to: 'Ines' }, undefined],
    ['ToolOfTomorrow', { command: 'ls' }, undefined],
  ])('%s', async (tool, input, asks) => {
    const { fq, events, sdkOptions } = await startFake()
    fq.emit(init('sess_1', '/tmp/x'))
    await vi.waitFor(has(events, (e) => e.type === 'session'))
    void sdkToolCall(sdkOptions(), tool, input, toolOpts('tu_1'))
    await vi.waitFor(has(events, (e) => e.type === 'permission_request'))
    const card = firstOfType(events, 'permission_request')
    expect(card.asks).toBe(asks)
    // Told of a Deny, Claude Code goes on.
    expect(card.denyEndsTheTurn).toBeUndefined()
    // A shell may have moved since, so only the conversation's folder is sure for a command.
    const shell = tool === 'Bash' || tool === 'PowerShell'
    expect(card.scope.cwd).toBe(shell ? undefined : '/tmp/x')
    expect(card.scope.agentFolder).toBe(shell ? '/tmp/x' : undefined)
  })
})

describe('Codex', () => {
  const asks = (kind: 'command' | 'file', params: Record<string, unknown>) =>
    approvalDetails(kind, params, [], '/tmp/home', '/tmp/x').asks

  it('a command, whatever it does with files', () => {
    expect(asks('command', { command: 'rm notes.txt' })).toBe('run-a-command')
  })
  it('a patch', () => {
    expect(asks('file', {})).toBe('change-files')
  })
  it('names the folder it runs in, or else the conversation’s', () => {
    const scope = (kind: 'command' | 'file', params: Record<string, unknown>) =>
      approvalDetails(kind, params, [], '/tmp/home', '/tmp/x').scope
    expect(scope('command', { command: 'ls', cwd: '/tmp/y' })).toMatchObject({ cwd: '/tmp/y' })
    expect(scope('command', { command: 'ls', cwd: '/tmp/y' }).agentFolder).toBeUndefined()
    expect(scope('command', { command: 'ls' }).agentFolder).toBe('/tmp/x')
    expect(scope('file', {}).agentFolder).toBe('/tmp/x')
  })
  it('neither a question about a host nor one that names no command', () => {
    const networkApprovalContext = { host: 'example.com', protocol: 'https' }
    expect(asks('command', { command: 'curl', networkApprovalContext })).toBeUndefined()
    expect(asks('command', {})).toBeUndefined()
  })
})

describe('Codex says which parameters of a tool to show', () => {
  const read = (sent: unknown, listed: unknown, serverName = 'mail') =>
    codexToolApproval({
      serverName,
      mode: 'form',
      message: 'Allow it?',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        tool_name: 'send',
        ...(sent === undefined ? {} : { tool_params: sent }),
        tool_params_display: listed,
      },
    })
  const whole = (sent: unknown, listed: unknown) => read(sent, listed)?.listsTheWholeCall
  const to = { name: 'to', value: 'Ines', display_name: 'Recipient' }

  it.each([
    [
      'every parameter, with its line breaks',
      { to: 'Ines', text: 'a\n\nb' },
      [to, { name: 'text', value: 'a\n\nb' }],
      true,
    ],
    ['no parameter, where there is none', {}, [], true],
    ['none of them', { to: 'Ines' }, [], false],
    ['only some', { to: 'Ines', text: 'a' }, [to], false],
    ['another value', { to: 'Ada' }, [to], false],
    ['one of them twice', { to: 'Ines', text: 'a' }, [to, to], false],
    [
      'a value with a hidden mark',
      { to: 'In\u202Ees' },
      [{ name: 'to', value: 'In\u202Ees' }],
      false,
    ],
    ['nothing at all', undefined, undefined, false],
  ])('%s', (_, sent, listed, says) => {
    expect(whole(sent, listed)).toBe(says)
  })

  it('keeps a value as it is, so that a second line never joins a comment above it', () => {
    const script = 'echo ok # note\n\trm -rf x\r\n'
    const listed = [{ name: 'script', value: script }]
    expect(read({ script }, listed)).toMatchObject({
      parameters: [{ name: 'script', value: script }],
      listsTheWholeCall: true,
    })
    // Another line break than the one that is sent is not the same call.
    expect(whole({ script }, [{ name: 'script', value: 'echo ok # note rm -rf x' }])).toBe(false)
  })

  it.each([
    ['a call shown in rows', { to: 'Ines' }, [to], 'mail', { underDisclosed: false }],
    ['a call shown as it was sent', { to: 'Ines' }, [], 'mail', { underDisclosed: false }],
    ['a call without its contents', undefined, undefined, 'mail', { underDisclosed: true }],
    [
      'a call to an app of ChatGPT, for which Codex uploads the files it names',
      { to: 'Ines' },
      [to],
      'codex_apps',
      { underDisclosed: true, uploadsFilesTo: 'OpenAI' },
    ],
  ])('what a yes covers beyond the card: %s', (_, sent, listed, server, covers) => {
    expect(beyondTheCard(read(sent, listed, server)!)).toEqual(covers)
  })
})

describe('OpenCode', () => {
  const asks = (toolCall: Record<string, unknown>, ofAServer = false) => {
    const card = permissionCard('req_1', { toolCall }, '/tmp/x', () =>
      ofAServer ? { server: 'mail', tool: 'send' } : undefined,
    )
    return card.type === 'permission_request' ? card.asks : 'no permission'
  }

  it.each([
    ['execute', { command: 'ls' }, 'run-a-command'],
    ['execute', {}, undefined],
    ['edit', { filePath: '/tmp/x/a.txt' }, 'change-files'],
    ['fetch', { url: 'https://example.com' }, 'read-a-web-page'],
    ['fetch', { query: 'news' }, undefined],
    ['other', { command: 'ls' }, undefined],
  ])('%s with %j', (kind, rawInput, says) => {
    expect(asks({ kind, name: 'tool', rawInput })).toBe(says)
  })
  it('says that a Deny ends the turn', () => {
    const card = permissionCard('r', { toolCall: {} }, '/tmp/x', () => undefined)
    expect(card).toMatchObject({ denyEndsTheTurn: true })
  })
  it('a command runs where OpenCode says, or in the conversation’s folder', () => {
    const folder = (rawInput: Record<string, unknown>) => {
      const card = permissionCard('r', { toolCall: { rawInput } }, '/tmp/x', () => undefined)
      return card.type === 'permission_request' ? card.scope.cwd : undefined
    }
    expect(folder({ command: 'ls' })).toBe(resolve('/tmp/x'))
    expect(folder({ command: 'ls', workdir: 'sub' })).toBe(resolve('/tmp/x/sub'))
    expect(folder({ command: 'ls', workdir: '/tmp/y' })).toBe(resolve('/tmp/y'))
  })
  it("a server's tool stays a tool", () => {
    expect(asks({ kind: 'execute', name: 'send', rawInput: { command: 'ls' } }, true)).toBe(
      undefined,
    )
  })
})
