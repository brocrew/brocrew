const TORN = 'database disk image is malformed'

/**
 * Reads a copy of a database the app is writing, again when SQLite says the copy was torn. The next
 * copy is whole; any other failure is the read's own and is not tried again.
 */
export function whileTorn(read, tries = 5) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read()
    } catch (error) {
      const said = `${error?.stderr ?? ''}${error?.message ?? ''}`
      if (attempt >= tries || !said.includes(TORN)) throw error
    }
  }
}
