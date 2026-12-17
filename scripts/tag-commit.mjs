// The commit a version tag names, whether the tag is annotated or lightweight: an annotated tag's
// ref points at a tag object, which points at the commit. The commits endpoint does not take a
// `tags/…` ref, so the git data endpoints are read instead.
//
//   node scripts/tag-commit.mjs <owner/name> <tag>   prints the commit
//
// Node built-ins only; it calls the `gh` on PATH.
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

/** GETs `path`, or PATCHes it with `body`; GitHub's answer as JSON. */
export function api(path, body) {
  const args = body === undefined ? [path] : ['--method', 'PATCH', path, '--input', '-']
  const result = spawnSync('gh', ['api', ...args], {
    input: body === undefined ? undefined : JSON.stringify(body),
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(`gh api ${path} failed: ${(result.error?.message ?? result.stderr).trim()}`)
  }
  return JSON.parse(result.stdout)
}

/** The commit `tag` names in `repo`. */
export function commitOfTag(repo, tag) {
  let { object } = api(`repos/${repo}/git/ref/tags/${tag}`)
  while (object.type === 'tag') ({ object } = api(`repos/${repo}/git/tags/${object.sha}`))
  return object.sha
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(commitOfTag(process.argv[2], process.argv[3]))
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
