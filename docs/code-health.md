# Code health

One gate, four checks. Clone findings use native jscpd 5.4.2 fingerprint multiplicity against an explicit source reference; the other three checks use committed debt baselines.

| Check     | Comparison                                                                                                                                                                                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| jscpd     | Candidate config in scripts/code-health/jscpd.json, native --baseline-from-ref fullSHA; count native NEW records that overlap added or modified lines at either endpoint, excluding pairs that already existed on the base and proven import-only matches at both endpoints |
| depcruise | Rule + from/to file; each native circular edge, against baseline/depcruise.json                                                                                                                                                                                             |
| knip      | Issue type + file + symbol, against baseline/knip.json                                                                                                                                                                                                                      |
| size      | Code file over1000lines and its allowed count, against one file per allowance under baseline/size/                                                                                                                                                                          |

Install the usual workspace/plugin dependencies and npm ci --prefix scripts/code-health. Run `node scripts/code-health/gate.mjs --clone-base <full40hexSHA>`. Use the commit on main that the branch starts from, not an arbitrary current checkout. The exact source objects must be available locally. Missing reference/report/markers, mismatched native counts or failed tools are execution errors, exit2. Valid new findings are exit1; no new findings is exit0.

Clone comparison uses unchanged candidate configuration at both snapshots. Full native JSON and SARIF, exact argv/version/reference/config identities and status receipts are retained under the output directory. Candidate native output directory must be fresh; existing output is not reused or deleted. Clone summaries display native NEW, untouched, existing, import-only and counted NEW separately, with a classification for every native NEW record. A separate full historical base census/resolved count is not exported, so those table columns say n/a. Two counted new records with the same fingerprint still count as2. Additional copies inside an already known pair can fail. Counted NEW has zero tolerance and cannot be offset by unrelated deletions.

The gate compares native NEW spans with the zero-context Git diff from the explicit base to the scanned checkout. A pair with no added or modified line in either span is reported as untouched and contributes zero to the gate count, including when jscpd changes partners or regroups records. The existing import-only classification applies to pairs that overlap an edit. Native reporting and fingerprint multiplicity are preserved.

A native fingerprint covers every token of a pair, so renaming one identifier or rewording a comment inside an old pair makes jscpd report it NEW. The gate therefore also runs a plain scan of the base tree with the same configuration, kept under `jscpd-base/`. Each base pair's endpoints, the duplicated base regions, are carried to candidate line numbers through the same diff: renames follow the destination path, lines shift past hunks, and a line inside a changed hunk keeps its offset, clamped to the hunk. A touched NEW record whose two endpoints each lie inside a carried base region in the same file, and each keep at least one unchanged base line, is reported as existing and contributes zero. The two regions need not have been paired with each other on the base: jscpd pairs each copy with one earlier copy, so removing or editing one copy can pair the remaining old copies afresh. A file's base regions that overlap, sharing at least one base line, count as one region, so an endpoint that bridges two overlapping old copies is existing too; regions that only touch end to end stay apart. They merge in base line numbers before they are carried, so a replacement that squeezes two separate regions onto one candidate line never joins them. An endpoint that grows past its base region, an endpoint rewritten so that it keeps no base line, and a copy into a new place stay counted.

Overlap uses candidate line numbers. Both line endpoints are included, with a native span ending at column zero stopping before that line. Deletion-only hunks contribute no lines. Git-detected renames use the destination path and only its edits. Added tracked files and nonignored untracked files contribute their new lines. A local rename needs to be staged for Git to recognize it. Files without a textual patch have no Git hunk lines. Formatting can affect native eligibility and produce changed lines.

Static import declarations are not duplicated implementation logic. The existing TypeScript parser reads complete JS/TS-family source and classifies a record as import-only only when BOTH exact matched spans lie within static import runs and overlap actual nontrivia import syntax. Native UTF8 byte positions are converted to UTF16 parser positions at exact boundaries. A clipped multiline import is recognized from its containing source, not a regular expression over its fragment. A span containing even the first token of a following declaration remains counted, as do roster builders and mocks after imports. Mixed matches are not trimmed or rethresholded. Comment-only spans do not qualify, even inside a multiline import. Named/default/namespace/type/side-effect static imports qualify; this does not mean importing a module has no runtime effects.

Dynamic import(), import.meta, require/import-equals, export-from, unsupported formats (including Vue SFC), parse errors and uncertain coordinates remain counted when an endpoint overlaps an edit, with their classification visible. Strings/comments that resemble imports do not qualify. Import-only matches remain visible in the full unmodified native JSON/SARIF and report classifications; for example, 52 native NEW with no untouched pairs and 9 import-only pairs leaves 43 counted NEW. This is a general syntax policy, never a path, record-index or changed-hunk allowlist, and does not waive existing source findings or establish newly copied-code causality.

The other baseline checks retain existing behavior: a missing key is new; giants may shrink but cannot exceed their baselined size. A listed finding can return until its baseline is updated. `node scripts/code-health/gate.mjs --update` skips clones, which have no baseline, and rewrites only the depcruise/knip/size baselines. Review those baseline diffs in an ordinary PR. --update cannot admit clone findings. If no-circular gains pathNot/dependencyTypesNot exceptions, apply the same filter to cycle keys.

Each size allowance lives in `scripts/code-health/baseline/size/<source-path>.json` as a single line count. For example, the allowance for `src/example.ts` lives in `baseline/size/src/example.ts.json`. A file passes while it is at or below its allowance, so shrinking an oversized file needs no allowance edit; leave the allowance alone when several PRs split the same file, because each edit conflicts with the next. Lower an allowance to the new count only when your PR does not run alongside another split of that file, or in an occasional tidy. Remove the allowance when the source file reaches 1,000 lines or fewer or is deleted.

## CI references and reports

PR: event.pull_request.base.sha. Push: nonzero event.before. Manual: required fullSHA clone_base input. A first push with no valid before fails explicitly rather than guessing a reference. PR candidate checkout may be the synthetic merge commit; both candidate and base are recorded.

Weekly Sunday06:00UTC: capture one run time, subtract604800seconds, anchor MAIN at the scheduled event's exact SHA, then select `git rev-list -1 --before="$cutoff" "$main_anchor"`. Record cutoff, MAIN anchor, selected SHA/tree and ancestry check. No qualifying commit is an explicit missing-reference error; there is no HEAD/parent fallback. Full checkout history supplies ordinary event objects; missing objects still fail. No implicit fetch repair is attempted.

Before the scan, the workflow fails if the built-in skill pack changed without a higher version in its manifest. Each hosted run retains report.md, reference.txt and native output under the code-health artifact for90days. The weekly run measures native change over the selected seven-day reference, while the other checks still compare committed debt. Reviewers must keep those units distinct.

## Plugin execution boundary

Two dependency-cruiser rules keep plugin host code (`apps/desktop/src/main/plugins/`) and the
plugin service (`apps/desktop/resources/plugin-host/`) away from the runtime barrel
(`packages/runtime/src/index.ts`) and the Claude Agent SDK / Codex SDK, directly or through any
chain of executable imports. These rules run with `tsPreCompilationDeps: false` in
`depcruise-plugin.mjs`, so erased type dependencies do not create runtime paths. The ordinary
scan in `depcruise.cjs` still includes type dependencies for the other module and cycle checks.
Both scans use dependency-cruiser's native rules and feed `baseline/depcruise.json`; new
violations fail the gate.

## Provider branches

The provider-branch check runs in the Gate rules step with
`node --test scripts/code-health/gate.test.mjs`. It scans tracked production files under
`apps/*/src`, `packages/*/src` and `plugins/*/src`, outside each provider's own folders. It reads
provider IDs from the shared descriptor registry and finds a provider's name compared with a
variable, whatever that is called: equality and inequality in either direction, switch cases,
inline array membership and an inline table indexed by it, also through a constant that holds the
name. It also finds operations on the model suffix `[1m]`. Parentheses, TypeScript assertions and line breaks
do not hide these forms. Vue script blocks, template interpolations and directive expressions
are included. The SQL scan covers provider column comparisons, literal IN lists and the
historical JSON-provider equality. Each exception names an expression, a file and a reason,
and matches at most once.

A second check finds branches on how a connection signs in, outside `main/connections`. Its list,
`baseline/provider-key-branches.json`, is empty and may only shrink.

This is a syntax check. It does not follow longer chains of aliases or computed provider IDs, resolve
types or data flow, inspect embedded SQL in JavaScript strings, or parse the full SQL and Vue
directive grammars. The historical `read-by-codex` file-kind branches have separate
exceptions. Provider registry declarations, display strings, type declarations and comments
can still name providers.
