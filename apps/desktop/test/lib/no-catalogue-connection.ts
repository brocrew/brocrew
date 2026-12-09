import { catalogueConnections } from '../../src/main/runtime/host-connections'
import { aDoor, agentDoorFor } from '../helpers/a-door'

/** The product's answers to a model list, over a door with no connection saved. */
export const noCatalogueConnection = catalogueConnections(() => ({
  door: agentDoorFor(
    aDoor(() => '', []),
    {},
  ),
  apiKeys: undefined,
}))
