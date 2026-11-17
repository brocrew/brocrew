import { discoverSessionsIn, type Discovery } from '../../src/main/adopt/discover-sessions'
import { listProviderHomes } from '../../src/main/connections/homes'

/** Every recorded conversation in every provider home under `userData`, as one discovery. */
export async function discoverEveryHomeIn(userData: string): Promise<Discovery> {
  let all: Discovery = { found: [], skipped: [] }
  for (const home of listProviderHomes(userData)) {
    const part = await discoverSessionsIn(home.provider, home.path, home.profileId)
    all = {
      found: [...all.found, ...part.found],
      skipped: [...all.skipped, ...part.skipped],
    }
  }
  return all
}
