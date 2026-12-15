import { argsValidator } from '../../shared/argument-validation.js'
import { numberArgError, stringArgError } from '../../shared/scalar-arguments.js'
import { numberProperty, stringProperty } from '../../shared/schema-property.js'
import type { NumberProperty, StringProperty } from '../../shared/schema-property.js'
import { PublicToolError, fileFieldsMeta } from '../../shared/tool-dispatch.js'
import type { ToolDefinition } from '../../shared/tool-dispatch.js'

type StringProp = StringProperty & { enum?: readonly string[] }
type ListProp = {
  type: 'array'
  description: string
  maxItems: number
  item: { maxLength: number }
}
type BooleanProp = { type: 'boolean'; description: string }
export type Prop = StringProp | NumberProperty | ListProp | BooleanProp

export interface ToolSpec {
  name: string
  description: string
  props: Record<string, Prop>
  required?: readonly string[]
  /** The arguments that name files the tool takes. */
  files?: readonly string[]
}

function propertyOf(p: Prop): Record<string, unknown> {
  if (p.type === 'string') return stringProperty(p, true)
  if (p.type === 'number') return numberProperty(p)
  if (p.type === 'boolean') return { type: 'boolean', description: p.description }
  return {
    type: 'array',
    description: p.description,
    maxItems: p.maxItems,
    items: { type: 'string', maxLength: p.item.maxLength },
  }
}

export function definitionOf(spec: ToolSpec): ToolDefinition {
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(spec.props).map(([k, p]) => [k, propertyOf(p)]),
      ),
      ...(spec.required?.length ? { required: [...spec.required] } : {}),
      additionalProperties: false,
    },
    ...fileFieldsMeta(spec.files),
  }
}

const validate = argsValidator<Prop>((key, p, v) => {
  switch (p.type) {
    case 'boolean':
      return typeof v === 'boolean' ? null : `"${key}" must be true or false`
    case 'array':
      return Array.isArray(v) &&
        v.length <= p.maxItems &&
        v.every((one) => typeof one === 'string' && one.length <= p.item.maxLength)
        ? null
        : `"${key}" must be a list of at most ${p.maxItems} strings`
    case 'number':
      return numberArgError(
        key,
        {
          get type() {
            return p.integer ? 'integer' : 'number'
          },
          get minimum() {
            return p.min
          },
          get maximum() {
            return p.max
          },
        },
        v,
        () => (p.integer ? 'a whole number' : 'a number'),
      )
    case 'string': {
      const error = stringArgError(key, p, v, { minimumFirst: true })
      if (error !== null || typeof v !== 'string') return error
      if (p.enum && !p.enum.includes(v)) return `"${key}" must be one of: ${p.enum.join(', ')}`
      return p.pattern && !p.pattern.test(v) ? `"${key}" has the wrong format` : null
    }
  }
})

/** Checks an agent's arguments against the tool's own schema. The first fault ends the call. */
export function parseArgs(spec: ToolSpec, raw: unknown): Record<string, unknown> {
  const errors = validate(
    {
      type: 'object',
      properties: spec.props,
      ...(spec.required ? { required: spec.required } : {}),
      additionalProperties: false,
    },
    raw,
  )
  if (errors.length > 0) throw new PublicToolError(`invalid arguments: ${errors[0]}`)
  return (raw ?? {}) as Record<string, unknown>
}
