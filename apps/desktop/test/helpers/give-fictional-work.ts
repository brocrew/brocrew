import type { filesLibraryFixture } from './files-library-fixture'

/** The giver gives the holder one more piece under its root, numbered `number`. */
export function give(
  f: ReturnType<typeof filesLibraryFixture>,
  piece: string,
  number: number,
  title: string,
  owner = 'holder',
  giver = 'giver',
) {
  const root = f.store.ensurePersonalRoot(giver, 1)
  f.store.recordGive(
    {
      piece,
      parent: root.piece,
      number,
      owner,
      givenBy: giver,
      title,
      brief: 'Report the result',
      folder: null,
      inputs: [],
    },
    f.store.nextOrdinal(owner),
    {
      type: 'work_given',
      piece,
      label: `${root.label}.${String(number)}`,
      parent: root.piece,
      givenBy: giver,
      title,
      brief: 'Report the result',
    },
    1 + number,
  )
}
