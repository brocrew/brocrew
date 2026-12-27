import { randomBytes } from 'node:crypto'
import session from 'express-session'
import type { Request } from 'express'

declare module 'express-session' {
  interface SessionData {
    phone?: true
  }
}

// One session store and one invitation per enabled listener: every phone that scans pairs, until
// Stop discards both.
export function phoneSession() {
  const invitation = randomBytes(24).toString('base64url')
  const read = session({
    name: 'brocrew.phone',
    secret: randomBytes(32).toString('base64url'),
    resave: false,
    saveUninitialized: false,
    // Another website open in the phone's browser asks without the pairing.
    cookie: { sameSite: 'strict' },
  })
  return {
    scan: invitation,
    read,
    paired: (request: Request) => request.session?.phone === true,
    accept(request: Request, token: unknown): Promise<boolean> {
      if (token !== invitation) return Promise.resolve(false)
      return new Promise((resolve, reject) => {
        request.session.regenerate((error) => {
          if (error) return reject(error)
          request.session.phone = true
          request.session.save((failure) => (failure ? reject(failure) : resolve(true)))
        })
      })
    },
  }
}
