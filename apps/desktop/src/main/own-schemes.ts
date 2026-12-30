import { ASSET_SCHEME_PRIVILEGES } from './asset-protocol'
import { PAGE_SCHEME_PRIVILEGES } from './page-protocol'
import { PLUGIN_SCHEME } from './plugins/ui/assets'
import { THEME_SCHEME_PRIVILEGES } from './themes/asset-protocol'

/** Every address scheme of the app's own, to be set before the app is ready. */
export const OWN_SCHEMES = [
  ASSET_SCHEME_PRIVILEGES,
  PAGE_SCHEME_PRIVILEGES,
  THEME_SCHEME_PRIVILEGES,
  PLUGIN_SCHEME,
]
