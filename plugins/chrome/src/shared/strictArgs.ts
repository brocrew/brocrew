import { argsValidator, type ArgsSchema } from '../../../shared/argument-validation.js'
import { stringArgError, numberArgError } from '../../../shared/scalar-arguments.js'
export type PropSchema =
  | {
      type: 'string'
      description?: string
      enum?: readonly string[]
      minLength?: number
      maxLength?: number
    }
  | {
      type: 'number' | 'integer'
      description?: string
      minimum?: number
      maximum?: number
    }
  | {
      type: 'boolean'
      description?: string
    }
  | {
      type: 'array'
      description?: string
      items: {
        type: 'string'
        maxLength?: number
      }
      minItems?: number
      maxItems?: number
    }
export type FlatSchema = ArgsSchema<PropSchema>
export const validateArgs = argsValidator<PropSchema>(propError)
function propError(key: string, p: PropSchema, v: unknown): string | null {
  switch (p.type) {
    case 'string':
      if (typeof v === 'string' && p.enum !== undefined && !p.enum.includes(v))
        return `"${key}" must be one of: ${p.enum.join(', ')}`
      return stringArgError(key, p, v)
    case 'number':
    case 'integer':
      return numberArgError(key, p, v)
    case 'boolean':
      return typeof v === 'boolean' ? null : `"${key}" must be true or false`
    case 'array': {
      if (!Array.isArray(v)) return `"${key}" must be a list of strings`
      if (p.maxItems !== undefined && v.length > p.maxItems)
        return `"${key}" must have at most ${p.maxItems} items`
      if (p.minItems !== undefined && v.length < p.minItems)
        return `"${key}" must have at least ${p.minItems} items`
      if (!v.every((x) => typeof x === 'string')) return `"${key}" must be a list of strings`
      const cap = p.items?.maxLength
      if (cap !== undefined && v.some((x: string) => x.length > cap))
        return `each item of "${key}" must be at most ${cap} characters`
      return null
    }
    default:
      return `"${key}" has a type this check does not support`
  }
}
