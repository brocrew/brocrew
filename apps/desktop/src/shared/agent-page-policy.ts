import { PAGE_SCHEME } from './page-url'

/**
 * What a web page or an SVG picture that an agent made may do in the app's window, sent with it as
 * the `Content-Security-Policy` header: run its own scripts and forms, and have its links opened in
 * a new tab. The sandbox gives it an origin of its own, so neither the app nor its server takes it
 * for the person. Another page or a player inside it would open the browser unasked. Scripts run
 * when they stand in the page or beside it, never from the web, and can't fetch. Pictures, styles
 * and fonts from the web load as in a browser; naming only this scheme in a `default-src` here would
 * keep them out.
 */
export const WINDOW_PAGE_POLICY =
  'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; ' +
  "frame-src 'none'; object-src 'none'; " +
  `script-src ${PAGE_SCHEME}: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'`

/** The same for a phone: be read, and have its links opened in a new tab. No scripts, no forms. */
export const AGENT_PAGE_POLICY =
  "sandbox allow-popups allow-popups-to-escape-sandbox; frame-src 'none'; object-src 'none'"
