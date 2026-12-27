/**
 * What a web page or an SVG picture that an agent made may do where a person looks at it, sent with
 * it as the `Content-Security-Policy` header: be read, and have its links opened in a new tab. The
 * sandbox gives it no scripts, no forms and an origin of its own, so neither the app nor its server
 * takes it for the person. Another page or a player inside it would open the browser unasked.
 */
export const AGENT_PAGE_POLICY =
  "sandbox allow-popups allow-popups-to-escape-sandbox; frame-src 'none'; object-src 'none'"
