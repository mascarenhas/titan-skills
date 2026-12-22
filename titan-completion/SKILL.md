---
name: titan-completion
description: Use ONLY when editing Titan compiler completion (analysis/completion.titan, checker/observations.titan). Covers Session:complete, caret holes, zero-I/O resolver.Catalog, Probe suggestions, and detached Candidates; NEVER load to query titan-language-server (use titan-language-server) or for .titan app code.
---

# Titan Compiler Completion Internals

Self-hosted ABI 3 Titan compiler completion only (`src/titan-compiler/analysis/completion.titan`, `src/titan-compiler/checker/observations.titan`, `src/titan-compiler/resolver/catalog.titan`, `src/titan-compiler/driver.titan`); **do NOT load `skill://titan-language-server` for pure compiler-completion edits**. Read `doc/implementation/{completion,documentation-comments}.md` and `doc/implementation/driver.md#language-server-compiler-api`. Never load for LSP queries or `.titan` app code.

## Non-negotiable invariants

1. **Stateless generation contract (`driver.Session`):** `Session:analyze(request, cancel)` produces an immutable `analysis.Analysis` snapshot (`generation = N`) backed by a `resolver.Graph` and pre-captured `resolver.Catalog` (`Captured` source files, resolved `checker.Imported` views, `public_catalog`, and Clang `cmodel.Answer`). `Session:complete(CompletionRequest(base, overlays, caret), cancel)` verifies `request.base == current.analysis` (rejecting stale snapshots with `StaleGeneration`) and enforces non-overlapping session execution (`busy`/`closed` cancellation guards).
2. **Zero-I/O disposable preparation (`analysis/completion.titan`):** Classify the caret into `Context` (`lexical`, `type_name`, `dot`, `colon`, `foreign`, `import_name`) while skipping comments, string literals, and long brackets cleanly. Build a disposable `Prepared(file, hole, replacement, context, resume)` inserting a synthetic identifier `hole` span; `Prepared:original_byte(offset)` maps transformed offsets back to the original buffer range (`analysis.Range`). Reuse the ordinary lexer/parser/checker—never add completion-only syntax or alter normal compilation.
3. **Zero-disk, zero-Clang reassembly:** `resolver` reassembles only the edited file with its sibling folder contributors and invokes `checker.observe(module, imports, target, hole, cancel, foreign_config, catalog, public_catalog)` directly against the captured `cmodel.Answer` and `public_catalog`—performing **zero disk reads and zero Clang worker (`TCQ\6`) calls**. Missing descriptors stay partial/unresolved, never hydrating from disk.
4. **Live-scope `Probe` observation (`checker/observations.titan`):** `checker/modules.titan:run` attaches `Probe(hole, lookup, items)` to the ordinary checker. When checking reaches the exact `hole` span in expressions (`expressions.titan`), member access (`members.titan`), method calls, record/C-struct literals (`c_values.titan`), type annotations (`declarations.titan`), `ffi.*` lookups (`c_calls.titan`, `c_types.titan`), or `import "..."` strings, `Probe` records typed `Suggestion`s (`name`, `SuggestionKind`, formatted signature `detail`, `owner`, `depth`, `order`, `types.Document?`) while scopes and definite-assignment frontiers (`Frame:offers`) are live. `checker.observe` stops before emitting `CheckedModule` and returns `Observation(lookup, partial, suggestions)`.
5. **Detached `Completion` output:** Transform `Observation` into detached `analysis.Completion(quality, context, replacement, candidates)` (`Quality`: `complete`, `partial`, `unresolved`; `CandidateKind`: `local_var`, `module_var`, `parameter`, `func`, `method`, `static_func`, `field`, `record_type`, `union_type`, `interface_type`, `variant`, `type_alias`, `module_name`, `foreign_decl`, `keyword`) retaining **no** AST, scope, binding backpointer, or Clang worker state. Never publish a transformed check as a compiled module.

## Verification checklist

- [ ] Update `spec/compiler/titan/compiler_tests/completion_test/`, `driver_test.titan`, and `documentation_migration_test.titan`.
- [ ] Run strict dual-host lint (`make compiler-lint` and `make compiler-browser-lint`).
- [ ] Run portable compiler suites natively and under Node JSPI (`make compiler-test` & `make compiler-browser-test` with `TITAN_FILTER='^compiler_tests[.](completion|driver)_test[.]'`).
- [ ] Verify empty/mid-token holes, scope & definite-assignment filtering, `.titan` visibility, generic specialization, C FFI `ffi.*` / struct fields, `StaleGeneration`, and zero disk/Clang I/O.
