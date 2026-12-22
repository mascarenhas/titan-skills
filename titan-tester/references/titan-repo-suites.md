# Titan Repository Test Suites, Make Lanes & CI Gates

Read only when developing or testing inside the Titan compiler/stdlib repository itself. For general `titan.test` authoring, project `--test`/`--test-dir` builds, browser `titan-browser-run`, and built-in `--coverage`, use `skill://titan-tester`.

## 1. Regression Layer Placement

The **subject under test**—never fixture language—picks the suite (`doc/implementation/test-runner.md#regression-placement`). Titan 0.7.0 is **zero-Busted, zero-LuaCov, zero-Python**: every compiler and stdlib suite runs natively or under Node 26 JSPI / Chromium through the self-hosted ABI 3 `titanc` binary.

| Behavior under test | Owning layer | Contract |
| --- | --- | --- |
| Lexer, parser, syntax, types, checker, TIR, verifier, metadata, ABI, resolver, completion, lint, coverage | `spec/compiler/titan/compiler_tests/*_test.titan` (portable) | Self-hosted `titan.test` compiled via `make compiler-test` and `make compiler-browser-test` (exact-ID native/Node JSPI parity). |
| POSIX/host build coordinator, incremental certs, FFI, browser SDK/WASI/DTS/Chrome gates | `spec/compiler/titan/compiler_tests/*_test.native.titan` | Assigned in `spec/support/compiler_test_modules.mk` (`make compiler-test-inventory` enforces 0 dropped); run via `compiler-posix-test`, `compiler-host-test`, `compiler-browser-gates-test`. |
| End-to-end CLI, LLVM emission, C-FFI bridge, playground, packaging harnesses | `scripts/check_*.mjs` + `make compiler-cli-test` / `compiler-ffi-test` / `runtime-check` | Sharded (`batches`, `toolchain`, `browser`); real LLVM/Clang 23.1, LLD, `wasi-sdk` 34, Binaryen 133, Node 26 JSPI. |
| Public stdlib API & observable runtime/host behavior | `spec/stdlib/titan/` (`TITAN_STDLIB_TEST_ROOTS`) | Native aggregate compiled via `make titan-stdlib-test`; never inspect internal compiler IR from stdlib tests. |
| Browser stdlib portable & target-specific cases | `TITAN_STDLIB_BROWSER_TEST_ROOTS` | Shared owners + `.native.titan`/`.browser.titan` contributors; host-only (`test.host_tests`, `{reflect,json}.lua_tests`, `protobuf.resource_tests`), live net (`{http,websocket}.browser_tests`), embedding (`{os,async}.browser_tests`) stay separate. |
| Native deps, rockspecs, source-rock packing | `scripts/check_bundled_deps.lua`, `scripts/pack_source_rocks.mjs` | Build/packaging ownership gates; separate from API tests. |

## 2. Isolated SDKs, Profiles & Clean Environment

- **SDK & profiles:** Use an absolute isolated `PREFIX` (`ROCKS_TREE == PREFIX`, `PATH="$PREFIX/bin:$PATH"`) against the pinned Lua **5.5.1** fork (`git submodule update --init --recursive`). Ordinary builds default to `production` (LLVM `-O2`); repo test goals select `validation` (LLVM `-O0`, defaulting to `.lua-validation` when `PREFIX` is unset). Keep `production`/`validation` prefixes separate (`lib/titan/0.7/build-profile`). A bare Git checkout tracks only `bootstrap/s1/` (not `bootstrap/verified/`), so `make all` needs a verified seed + `SEED_SHA256` (`doc/language/installation.md#from-a-git-checkout`).
- **Clean env for canonical runs:** Unset `ROCKS_TREE`, `TITAN_ROOT`, `TITANC`, `TITAN_PATH_0_7`, `TITAN_PATH`, `TITAN_TARGET`, `TITAN_TARGET_PACK`, `TITAN_BROWSER_SDK`, and `LUA_PATH`, `LUA_CPATH`, `LUA_PATH_5_5`, `LUA_CPATH_5_5`. Make pins `TITAN_ROOT` internally for test launches to `TEST_TITANC --print-root`; never inherit an ambient one.
- **Read-only shared outputs:** Never mutate installed `lib/titan/0.7/lib/titan-runtime.a`, `lib/titan/0.7/titan.{so,a}`, `target.tpk`, `out/titan.{so,a}`, or native dep trees from test helpers. Use separate worktrees for concurrent repo builds (`PREFIX`/`-o` alone do not isolate checkout-owned native trees).

## 3. Repository Make Commands (from Repo Root)

| Command | Purpose & constraints |
| --- | --- |
| `make test` / `make rock-test` | Full ABI 3 verification against the prepared SDK: `compiler-lint`, `compiler-test`, `compiler-posix-test`, `compiler-host-test`, `titan-stdlib-lint`, `titan-stdlib-test`, plus browser lint/tests/FFI/gates when the browser SDK is installed. |
| `make compiler-lint` / `make compiler-browser-lint` | Strict `--lint-enable=all --lint-deny=warnings --lint-deny=hints` across all 27 compiler modules, `tools/`, and `spec/compiler/titan/` for native and browser. |
| `make compiler-test-inventory` | Verifies every module under `spec/compiler/titan/` is assigned in `spec/support/compiler_test_modules.mk` (0 dropped). |
| `make compiler-test` / `compiler-posix-test` / `compiler-host-test` | Build & run portable, POSIX, and Linux-host ABI 3 compiler suites (`TITAN_FILTER='^compiler_tests[.]parser_test[.]'` runs focused edits directly against checkout `src/`). |
| `make compiler-browser-test` / `compiler-browser-gates-test` | Portable compiler tests under Node 26 JSPI (exact-ID parity with native) and browser-SDK/WASI/DTS/Chrome compiler gates. |
| `make compiler-ffi-test` | Runs `scripts/check_frontend_ffi.mjs` (4 host × target cells) and `scripts/check_clang_bridge.mjs`. |
| `make compiler-cli-test [TITAN_CLI_SHARD=all\|batches\|toolchain\|browser]` | Runs the 19 migrated ABI 3 CLI harnesses (`all` or one CI shard; skips #19 `check_playground_sdk.mjs` unless `TITAN_WASM_LLVM_WORKER` is set). |
| `make runtime-check` / `make sanitizer-test` | ABI 3 C runtime/reflection/target-pack verifiers, or Clang ASan+UBSan runtime/dense-Array/minicoro suites. |
| `make titan-stdlib-test-build` | Incrementally builds `out/tests/test/tests` (`--no-uv-bootstrap`, `--test-dir spec/stdlib/titan`, explicit first root `test.tests`, C helpers/fixtures). Identical reinstall produces 0 recompiles/relinks. |
| `make titan-stdlib-test` / `-run-parallel` / `-run` | Builds and runs parallel LPT-balanced owner groups (`TITAN_TEST_JOBS=4`), then timing-guarded owners (`timer`, `net`, `ssl`, `http`, `websocket`, `os`) alone, audited by `check_stdlib_test_output.lua --union`. Use `TITAN_FILTER='^ssl[.]tests[.]'` for serial filtered runs (concurrent Unix runs need distinct `TMPDIR` + `TITAN_TEST_RUN_LOG`). |
| `make titan-native-coverage` (`-build`/`-run`) | Built-in LLVM counter coverage on native stdlib aggregate (`out/coverage`, `--coverage-module 'titan.*'`, `TITAN_COVERAGE_FORMATS ?= lcov`, zero `gcov`/`gcovr`/Python). Windows: `Makefile.win` on local NTFS. |
| `make titan-stdlib-browser-test` | Builds browser-portable stdlib owners into one `--target browser --test` image, audits closure/imports (`scripts/check_browser_gate.lua`) + `browser-stdlib-audit` (`TTMD` vs `scripts/browser_stdlib_inventory.lua`), and runs Node 26 + Chromium (`TITAN_BROWSER_TEST_ENGINES`). |

## 4. Native Aggregate Conventions (`--no-uv-bootstrap`, Fixtures & Hygiene)

- **Per-case Runtime (`--no-uv-bootstrap`):** Wrap async cases in source-only `support.runtime.run(function() ... end)` and register Runtime-bound Tasks/handles immediately via `support.runtime.cleanup` / `support.async.cleanup_task`. `Context:cleanup` runs **after** that Runtime ends—use only for non-Runtime cleanup (e.g., removing a parent-compiled fixture). Never import `uv.titan` or reach into private Task/Runtime internals.
- **Expected diagnostics & fresh processes:** Bracket deliberate uncaught Task logs with `context:log("BEGIN expected uncaught async Task diagnostics")` / `END ...`. Launch child processes from the owning native test via `support.command` (C fixtures in `spec/fixtures/stdlib/native/`, Titan children in `spec/fixtures/stdlib/titan/`).
- **Output audit & skip prefixes (`check_stdlib_test_output.lua`):** Unfiltered runs must execute every manifest owner with 2-decimal timings, zero duplicates, and classified skips: `platform: ` (other-OS semantics), `capability: ` (probed host limit), `unsupported: ` (unimplemented documented API), `portability: ` (unfinished fixture—**deliberately fails validation gates**).
- **Artifact cleanup:** Remove only test-owned files (incl. paired `.a`). `make clean` removes `TITAN_OUTPUT_DIR` (default `out/`) as a Make-owned tree without touching authored `spec/**/*.c` fixtures. On POSIX, `os.tmpname()` ignores `TMPDIR` (`/tmp/lua_XXXXXX`), so concurrent workers share `/tmp`.

## 5. Browser Validation, Windows & CI Lanes

- **Real-toolchain browser gates:** Require `wasi-sdk` 34 (`WASI_SDK_PATH`), Binaryen `version_133` (`BINARYEN_ROOT` / `WASM_OPT`), Node 26+ JSPI (`TITAN_NODE`), Chromium (`TITAN_CHROME`), and `make browser-sdk install-browser-sdk`. Set `TITAN_REQUIRE_BROWSER_TOOLCHAIN=1` (`TITAN_REQUIRE_BROWSER_DEPLOYMENT=1` for Vite/Playwright doc checks) to fail when tools are absent.
- **Linux CI (`.github/workflows/ci.yml`, `TITAN_BUILD_PROFILE=validation`, `TITAN_JOBS=4`, zero Python):**
  - `bootstrap-seed` (7-stage offline `scripts/bootstrap_stage.mjs full`, `SEED_SHA256`), `build-sdk` (Lua 5.5.1 + LuaRocks + native & browser ABI 3 SDKs), and `build-wasm-llvm` (`llvm-worker.wasm`) feed:
  - `test-linux-compiler` (dual lint, `compiler-test-inventory`, `compiler-test`, `compiler-browser-test`), `test-linux-compiler-host` (`compiler-posix-test`, `compiler-host-test`, `compiler-ffi-test`, `runtime-check`), and `test-linux-compiler-cli` (matrix: `batches`, `toolchain`, `browser`);
  - `test-linux-stdlib` (`titan-stdlib-lint`, `titan-stdlib-test`), `test-linux-coverage` (`titan-native-coverage`), `browser-gate` (`titan-stdlib-browser-lint`/`test`, runner/loader/VFS, `sqlite3-sources`), `test-linux-browser-gates` (`compiler-browser-gates-test`), `browser-playwright` (`chromium`/`firefox`/`webkit`), `sanitizer` (`make sanitizer-test`, Clang ASan+UBSan, 30 min), and `packaging-smoke` (`node scripts/pack_source_rocks.mjs pack` offline install/relocate/uninstall, 45 min).
- **macOS (`macos.yml`) & Windows (`windows.yml`):** Invoked via `workflow_call` after `bootstrap-seed`. macOS (`macos-15` arm64, Homebrew LLVM 23.1, `wasi-sdk` 34, Binaryen 133, Node 26) builds and tests native + browser SDKs. Windows (`windows-latest` MSYS2 CLANG64 x64, `mingw32-make -f Makefile.win`) builds and tests the 5-DLL native + browser SDKs on local NTFS (never shared folders). Hosted CI and local runs are separate evidence—record commit, OS/arch, profile, and dependency modes.
