import type { DocumentPlace } from '../../src/main/documents-here'
import { PersonDocuments } from '../../src/main/runtime/person-documents'

type Over = ConstructorParameters<typeof PersonDocuments>[0]

const KEY = 'RESOURCE_RAILS|resource-unreadable'

/** Why show_to_person showed nothing, asked of the code that says it. */
async function whyNotShown(
  target: string,
  on: { readonly cwd?: string; readonly look?: DocumentPlace['look'] | 'removed' } = {},
): Promise<string> {
  const { cwd = '', look = () => Promise.reject(new Error('timed out')) } = on
  const server =
    look === 'removed' ? null : { host: 'oven', name: 'Oven', files: { look } as DocumentPlace }
  const over: Partial<Over> = { worksIn: () => ({ cwd, server: 'oven' }), server: () => server }
  const done = await new PersonDocuments(over as Over).show('menu', target)
  if (done.did !== 'not-shown') throw new Error(`${target} was shown`)
  return done.why
}

/**
 * A path or an address stands before the act and has no longest one. Each is as long here as it may
 * be with its act still inside a person's row; past that only the agent, which reads the row whole,
 * is told the act.
 */
const aPath = (length: number): string => `/${'a'.repeat(length - 1)}`
const anAddress = (start: string, length: number): string => start.padEnd(length, 'a')

const SAID = [
  {
    arm: 'not-an-address-for-a-browser',
    sentence: await whyNotShown('ftp://bakery.example/menu'),
    act: 'For a file or folder, give its path',
  },
  {
    arm: 'half-an-address',
    sentence: await whyNotShown(anAddress('https://[', 94)),
    act: 'Give the full address',
  },
  {
    arm: 'an-address-only-its-server-has',
    sentence: await whyNotShown(anAddress('http://localhost/', 65)),
    act: 'Show an address the person can open, or the file itself',
  },
  {
    arm: 'its-server-was-removed',
    sentence: await whyNotShown('menu.md', { look: 'removed' }),
    noAct: 'the server is gone from this app, so nothing on it can be shown again',
  },
  {
    arm: 'no-folder-to-start-from',
    sentence: await whyNotShown('menu.md'),
    act: 'Give the full path',
  },
  {
    arm: 'its-server-is-away',
    sentence: await whyNotShown('/menu.md'),
    act: 'Make the same call again in a minute or two',
  },
  {
    arm: 'nothing-there',
    sentence: await whyNotShown(aPath(93), { look: () => Promise.resolve(['gone']) }),
    act: 'Save it first, or check the path',
  },
  {
    arm: 'not-readable',
    sentence: await whyNotShown(aPath(93), {
      look: () => Promise.resolve([{ why: 'Permission denied' }]),
    }),
    noAct: 'the machine’s own words say what stands in the way',
  },
]

export const COULD_NOT_BE_SHOWN = SAID.map(({ arm, sentence }) => ({
  key: `${KEY}/${arm}`,
  rail: 'resource-unreadable',
  spreadAs: 'done',
  sentence,
}))

const by = (which: 'act' | 'noAct'): Record<string, string> =>
  Object.fromEntries(
    SAID.flatMap((one) =>
      one[which] === undefined ? [] : [[`${KEY}/${one.arm}`, one[which]] as const],
    ),
  )

export const ACTS_WHEN_NOT_SHOWN = by('act')
export const NO_ACTS_WHEN_NOT_SHOWN = by('noAct')
