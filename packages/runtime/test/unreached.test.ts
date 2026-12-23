import { expect, it } from 'vitest'
import { hasNoNetwork } from '../src/internal/unreached'

type Interfaces = Exclude<Parameters<typeof hasNoNetwork>[0], undefined>

const at = (address: string, internal = false): Interfaces[string] =>
  [{ address, internal }] as Interfaces[string]

it.each<[string, Interfaces, boolean]>([
  ['nothing but itself', { lo0: at('127.0.0.1', true) }, true],
  [
    'Wi-Fi off, with what a Mac keeps up',
    { lo0: at('::1', true), utun0: at('fe80::1'), awdl0: at('fe80::2'), en0: at('169.254.7.7') },
    true,
  ],
  ['Wi-Fi on', { lo0: at('127.0.0.1', true), en0: at('192.168.1.7') }, false],
  ['only a wide IPv6 address', { en0: at('2001:db8::7') }, false],
])('%s', (_, interfaces, none) => {
  expect(hasNoNetwork(interfaces)).toBe(none)
})
