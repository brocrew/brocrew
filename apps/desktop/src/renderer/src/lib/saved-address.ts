import type { ConnectionKindView, ConnectionView } from '../../../shared/connection-views'

/** The address a connection saved, a model's or a server's, as its kind's form names it. */
export function savedAddress(row: ConnectionView, kind: ConnectionKindView | undefined) {
  const [name, value] =
    row.host === undefined ? ['baseUrl', row.fields?.baseUrl] : ['host', row.host]
  if (!value) return undefined
  return {
    name,
    value,
    label: kind?.fields.find((one) => one.name === name)?.label ?? 'Address',
  }
}
