import { runInNewContext } from 'node:vm'

/**
 * The arguments of an exec call, as the model wrote them in the rollout: JSON on one line, or the
 * JavaScript object literal over several lines with its keys unquoted. Node reads both. The text is
 * this run's own rollout, read in an empty context with a time limit, and the answer is copied
 * through JSON so it is a plain object that compares equal to the arguments the step wrote. What is
 * not one object is read as nothing.
 */
export function parsedObjectLiteral(text) {
  try {
    return JSON.parse(JSON.stringify(runInNewContext(`(${text})`, {}, { timeout: 1000 })))
  } catch {
    return null
  }
}
