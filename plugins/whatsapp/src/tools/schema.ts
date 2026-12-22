import {
  objectSchema,
  stringProperty,
  numberProperty,
  type StringProperty,
  type NumberProperty,
  type ToolSpec as SharedToolSpec,
} from '../../../shared/schema-property.js'
import { validateArgs } from '../shared/strictArgs.js'
import type { FlatSchema, PropSchema } from '../shared/strictArgs.js'
import { PublicToolError } from '../shared/toolServer.js'
export type PropSpec = StringProperty | NumberProperty
export type ToolSpec = SharedToolSpec<PropSpec>
export function jsonSchemaOf(spec: ToolSpec): ReturnType<typeof objectSchema> {
  const properties: Record<string, unknown> = {}
  for (const [key, p] of Object.entries(spec.props)) {
    if (p.type === 'string') properties[key] = stringProperty(p, false)
    else properties[key] = numberProperty(p)
  }
  return objectSchema(properties, spec.required)
}
export function parseArgs(spec: ToolSpec, raw: unknown): Record<string, unknown> {
  const properties: Record<string, PropSchema> = {}
  for (const [key, def] of Object.entries(jsonSchemaOf(spec).properties)) {
    const rest = { ...(def as PropSchema & { pattern?: string }) }
    delete rest.pattern
    properties[key] = rest
  }
  const schema: FlatSchema = {
    type: 'object',
    properties,
    ...(spec.required?.length ? { required: spec.required } : {}),
    additionalProperties: false,
  }
  const errors = validateArgs(schema, raw)
  if (errors.length > 0) throw new PublicToolError(`invalid arguments: ${errors[0]}`)
  const given =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const out: Record<string, unknown> = {}
  for (const [key, p] of Object.entries(spec.props)) {
    const v = given[key]
    if (v === undefined) continue
    if (p.type === 'string' && p.pattern && !p.pattern.test(v as string))
      throw new PublicToolError(`invalid arguments: "${key}" has the wrong format`)
    out[key] = v
  }
  return out
}
