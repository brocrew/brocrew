import { deriveProviderHome } from '../../src/main/connections/homes'
import { SharedSkillLibrary } from '../../src/main/skills/shared-library'

/** The provider-home lookup the composition root hands a shared library, for a scratch data folder. */
export const homesIn =
  (userData: string) =>
  (provider: Parameters<typeof deriveProviderHome>[1]['provider'], profileId: string): string =>
    deriveProviderHome(userData, { profileId, provider })

/** A shared library over a scratch data folder, with the real home lookup. */
export const libraryIn = (userData: string): SharedSkillLibrary =>
  new SharedSkillLibrary(userData, homesIn(userData))
