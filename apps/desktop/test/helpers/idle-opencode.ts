/** OpenCode's inputs for a test that is about another provider: no program and no saved key. */
export const idleOpencode = {
  runtime: {
    command: (): never => {
      throw new Error('This test starts no OpenCode')
    },
  },
  home: {},
  connection: { keyFor: async () => null },
}
