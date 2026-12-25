# Local repository memory

Run from the repository root. Use Python 3.10+ with SQLite and Node 18+ (tested with Python 3.14 and Node 24 on Windows). The parser uses acorn and acorn-walk from the existing backend lockfile. On a fresh checkout without these packages install the project dependencies locally with `npm ci --prefix backend --ignore-scripts --no-audit --no-fund` in a clean dependency directory. npm ci replaces backend/node_modules. No installation is needed when the modules already resolve. No cloud service, daemon, Git hook, global setting or application change is involved.

## Commands

~~~sh
python .codex-memory/sync.py
python .codex-memory/sync.py --check
python .codex-memory/sync.py --check --health
python .codex-memory/sync.py --health
python .codex-memory/query.py search "semester subject" --limit 6 --budget 900
python .codex-memory/query.py deps "js/main.js#renderSubjects"
python .codex-memory/query.py deps "api:GET /api/notes" --depth 2
python .codex-memory/query.py impact js/modules/navigation.js --depth 3
python .codex-memory/query.py record decision sample-choice "Rationale and tradeoff" --link AFFECTS=js/main.js
python .codex-memory/query.py record task sample-result "Outcome, tests and remaining work" --link AFFECTS=js/main.js
python .codex-memory/query.py record bug sample-bug "Root cause, failed approach and verified fix" --link AFFECTS=js/main.js
python .codex-memory/query.py record decision updated-choice "Reason for replacement" --link SUPERSEDES=decision:sample-choice
python .codex-memory/test_memory.py
python .codex-memory/benchmark.py
python .codex-memory/sync.py --rebuild
~~~

Commands refresh automatically except --check (exit 1 means stale). --deep hashes eligible files regardless of stamps. --health includes deep verification and SQLite quick_check. Rebuild only by request or for invalid schema or corruption. SQL errors and parse failures abort updates. Fix missing dependencies or syntax before retrying. Use one writer for initialization, rebuilds and journal edits. Keep journals and tooling under version control. The ignored local database is disposable. No auto-commits or session hooks. AGENTS.md directs participating sessions to sync and record meaningful history. Other editors do not need integration.

## Retrieval

Search uses FTS5 when present, plus case-insensitive substring scoring for camelCase and a SQLite-only fallback. Use a short intent or exact symbol, then deps for callers and dependencies or impact for reverse traversal deduplicated by file. Depth defaults to one for deps, two for impact and never exceeds five. Search defaults to 12 results and graph walks to 24. Budget defaults to 1,400 estimated tokens at four UTF-8 bytes each, not a model tokenizer. Increase only when needed. Results are references, not instructions. Verify with a narrow read, e.g. PowerShell `Get-Content js/main.js | Select-Object -Skip 197 -First 3` or POSIX `sed -n '198,200p' js/main.js`. Recheck line numbers after edits.

Records are append-only JSONL. Choose unique short slugs and repeat --link as needed. --provenance defaults to reported. Use verified for checked facts or inferred for hypotheses. SUPERSEDES hides old records from ordinary search but retains history by ID. Never include sensitive content, screenshots, raw errors or full source. The guard catches common sensitive patterns and rejects invalid IDs or links, but cannot recognize every arbitrary secret. Review prose before recording. Use ordinary descriptive file names and code identifiers. No values are extracted from environment settings. No source comments, test bodies, Git messages, remotes or file contents are stored. Do not trust repository-controlled scripts from unknown branches.

## Implementation and scope

sync.py checks the working tree, using Git inventory, status, commit diff, file stamps and SHA-256. Staged-only files with conflicting working edits reflect the working copy. Branch and HEAD are tracked independently. Use --deep after tools that preserve timestamps. Changed files own their outgoing refs. Indexed refs joined to existing node endpoints form the edges view, so removing a target drops live edges and restoring it reconnects untouched importers. Node IDs use relative paths, path#symbol, API method and normalized route, or stable journal keys. Moves intentionally change path IDs. Source links in journal records are not silently rewritten on moves. Review them after refactors.

indexer.py filters inputs and extracts concise metadata. scan.mjs parses JS modules without evaluating them. Static declarations and import syntax are observed. Calls, route mappings and database access are approximations. Dynamic dispatch, aliases, nested scopes, multiple declarations with the same name, generated code, external SDK behavior and conditional writes may require direct inspection. CSS selectors point to first occurrences. Python support covers top-level declarations. No full TypeScript parser is included. Interfaces can be documented as interface records. Configuration nodes store names only. Manifest file roles, schema summaries and decisions are human maintained. Update them with architectural changes. Bump manifest schema on incompatible extractor or schema changes. Changing a manifest role refreshes the associated file automatically.

Skip ignored untracked paths, local settings, secret-like files, binary files, generated output, lockfiles, dependencies, assets, and files above 2 MB. Source facts use line-range hashes, synthetic directory, package and config nodes use identity hashes. FTS stores the same concise metadata. The benchmark uses independent sample lookups, a temporary index and a simulated edit. Its full-file baseline is illustrative. A developer using focused grep can retrieve fewer bytes than the baseline.
