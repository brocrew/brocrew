import { execFile, type ExecFileException } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, onTestFailed, vi } from 'vitest'
import { bootWitness, laterBoot, readBootWitness } from '../resources/plugin-host/boot-witness.mjs'

type NativeResult = {
  elapsedMs: number
  code: string | number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

let nativeChildren: { startedAt: number; result?: NativeResult }[] | undefined

vi.mock(import('node:child_process'), async (importOriginal) => {
  const original = await importOriginal()
  const { promisify } = await import('node:util')
  const run = promisify(original.execFile)
  const observe = (...args: unknown[]) => {
    const children = nativeChildren
    if (!children) return Reflect.apply(run, undefined, args)

    const child: (typeof children)[number] = { startedAt: performance.now() }
    children.push(child)
    const pending = Reflect.apply(run, undefined, args) as ReturnType<typeof run>
    void pending.then(
      ({ stdout, stderr }) => {
        child.result = {
          elapsedMs: Math.round(performance.now() - child.startedAt),
          code: 0,
          signal: null,
          stdout: stdout.toString(),
          stderr: stderr.toString(),
        }
      },
      (error: ExecFileException & { stdout?: string; stderr?: string }) => {
        child.result = {
          elapsedMs: Math.round(performance.now() - child.startedAt),
          code: error.code ?? null,
          signal: error.signal ?? null,
          stdout: error.stdout ?? '',
          stderr: error.stderr ?? '',
        }
      },
    )
    return pending
  }
  return {
    ...original,
    // Observe the original promise without replacing the native reader or its options.
    execFile: Object.defineProperty(original.execFile.bind(undefined), promisify.custom, {
      value: observe,
    }),
  }
})

describe('native boot witnesses', () => {
  afterEach(() => {
    nativeChildren = undefined
    vi.unstubAllEnvs()
  })
  it('reads the macOS boot-session property with the system executable', async () => {
    const read = vi.fn(async () => 'ABCDEFAB-1234-1234-1234-ABCDEFABCDEF\n')
    expect(await readBootWitness({ platform: 'darwin', read })).toEqual({
      kind: 'darwin-boot-session-v1',
      value: 'abcdefab-1234-1234-1234-abcdefabcdef',
    })
    expect(read).toHaveBeenCalledExactlyOnceWith('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'])
  })
  it('invokes exact native Windows UInt64 ticks without a floating-point conversion', async () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows')
    const read = vi.fn(async () => '18446744073709551615\r\n')
    expect(await readBootWitness({ platform: 'win32', read })).toEqual({
      kind: 'windows-tick64-v1',
      value: '18446744073709551615',
    })
    const [program, args] = read.mock.calls[0] as unknown as [string, string[]]
    expect(program).toMatch(/powershell.exe$/)
    const command = Buffer.from(args.at(-1)!, 'base64').toString('utf16le')
    expect(command).toContain('kernel32.dll')
    expect(command).toContain('extern UInt64 GetTickCount64()')
    expect(command).not.toContain('Environment.TickCount')
  })
  it.each(['-1', '1.5', '01', '18446744073709551616', '1\n2'])(
    'refuses malformed Windows ticks %s',
    (value) => {
      expect(bootWitness({ kind: 'windows-tick64-v1', value })).toBeNull()
    },
  )
  it('keeps 32-bit wrap, sleep and later uptime from becoming a reboot', () => {
    const before = { kind: 'windows-tick64-v1', value: '4294967295' }
    expect(laterBoot(before, { ...before, value: '4294967296' })).toBe(false)
    expect(laterBoot(before, before)).toBe(false)
    expect(laterBoot(before, { ...before, value: '4000' })).toBe(true)
  })
  it('fails closed on reader errors and unsupported platforms', async () => {
    expect(
      await readBootWitness({
        platform: 'darwin',
        read: async () => {
          throw new Error('fictional denied')
        },
      }),
    ).toBeNull()
    expect(await readBootWitness({ platform: 'linux' })).toBeNull()
  })
  it.runIf(process.platform === 'darwin' || process.platform === 'win32')(
    'obtains two well-formed native same-boot observations',
    async () => {
      if (process.platform === 'win32') {
        const children: NonNullable<typeof nativeChildren> = []
        nativeChildren = children
        onTestFailed(() => {
          const observations = children.map(
            ({ startedAt, result }) =>
              result ?? { elapsedMs: Math.round(performance.now() - startedAt), pending: true },
          )
          console.error('Windows boot witness children', JSON.stringify(observations))
        })
      }
      const a = await readBootWitness(),
        b = await readBootWitness()
      expect(a).not.toBeNull()
      expect(b).not.toBeNull()
      expect(laterBoot(a, b)).toBe(false)
    },
  )
  it.runIf(process.platform === 'win32')(
    'gets native Windows ticks with no error stream from a fresh PowerShell process',
    async () => {
      let diagnostic: { code: string | number | null; stderr: string } = {
        code: 'not-started',
        stderr: '',
      }
      const value = await readBootWitness({
        read: async (program, args) => {
          try {
            const result = await promisify(execFile)(program, args, {
              timeout: 10_000,
              maxBuffer: 4096,
              windowsHide: true,
              encoding: 'utf8',
            })
            diagnostic = { code: null, stderr: result.stderr }
            if (result.stderr.trim()) throw new Error('Unexpected native error stream')
            return result.stdout
          } catch (error) {
            const failure = error as NodeJS.ErrnoException & { stderr?: string }
            if (diagnostic.code === 'not-started')
              diagnostic = { code: failure.code ?? 'unknown', stderr: failure.stderr ?? '' }
            throw error
          }
        },
      })
      expect({ diagnostic, nativeWitness: value?.kind }).toEqual({
        diagnostic: { code: null, stderr: '' },
        nativeWitness: 'windows-tick64-v1',
      })
    },
  )
})
