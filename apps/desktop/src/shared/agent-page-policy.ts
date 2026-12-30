import { PAGE_SCHEME } from './page-url'

/**
 * What a web page or an SVG picture that an agent made may do where a person looks at it, sent with it
 * as the `Content-Security-Policy` header: run its own scripts and forms, and have its links opened in
 * a new tab. The sandbox gives it an origin of its own, so neither the app nor its server takes it
 * for the person. Another page or a player inside it would open the browser unasked. Scripts run
 * when they stand in the page or beside it, never from the web, and can't fetch. Pictures, styles
 * and fonts from the web load as in a browser; naming only `beside` in a `default-src` here would
 * keep them out.
 */
const agentPagePolicy = (beside: string): string =>
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; ' +
  "frame-src 'none'; object-src 'none'; " +
  `script-src ${beside} 'unsafe-inline' 'unsafe-eval'; connect-src 'none'`

export const WINDOW_PAGE_POLICY = agentPagePolicy(`${PAGE_SCHEME}:`)

/**
 * The same on a phone, from the phone page's own address. A form sent there would lose the page: its
 * lock brings no pairing along. So a form without an address leaves the page as it is.
 */
export const PHONE_PAGE_POLICY = `${agentPagePolicy("'self'")}; form-action https:`
