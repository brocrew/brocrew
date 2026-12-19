/** The message a refused host action fails with; an action that succeeds fails the test. */
export async function refusalOf(act: () => unknown): Promise<string> {
  try {
    await act()
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('the gesture was allowed')
}
