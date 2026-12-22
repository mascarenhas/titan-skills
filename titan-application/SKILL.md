---
name: titan-application
description: Use when building, organizing, or deploying standalone Titan executables or browser WebAssembly apps. Covers titanc -o/--incremental/--tree/--exe/--static, target variants, Makefiles, .gitignore, Windows payloads, and .mjs/.wasm deployment; use titan-package for LuaRocks libraries and titan-ffi for C FFI or titan.browser JS bridges.
---

# Titan applications: layout, native builds, and browser deployment

Scaffold, build, organize, or deploy standalone native and WebAssembly browser Titan applications. Pair with `skill://titan-programmer` for `.titan` code, `skill://titan-tester` for native tests/`--coverage`, `skill://titan-async` for Tasks/`--no-uv-bootstrap`, `skill://titan-ffi` for C helpers and `titan.browser`/`bindings.js`, and `skill://titan-protobuf` for `titan-protobuf.mjs`. Use `skill://titan-package` for reusable LuaRocks libraries.

## Non-negotiable invariants

1. **Compiler-owned incremental builds & isolation:** Run `titanc --incremental --output <dir>` (`-o`). Never write per-module Make `.o` rules, header inventories, or compiler/SDK stamps; `titanc` tracks imports, C headers, flags, `--c-source`, & links. Keep incompatible flags, profiles (`TITAN_BUILD_PROFILE=production` vs `validation`), & targets (`--target browser` writes `<out>/.titan-target`) in **separate** `-o` dirs.
2. **Output locks & reserved paths:** `titanc` serializes concurrent runs sharing `-o` (or `dirname(--exe)`) via permanent `<dir>/.titan-build.lock` on local POSIX/NTFS (no network shares). Keep authored files out of `<out>/.titan/`, `.native/`, `.titan-links/`, `.coverage/`, `.titan-target`, & `<stem>.{o,ll}`.
3. **`--tree`, roots & SDK fallback:** Positional roots & `--test-dir` resolve **only** under authored `-t`/`--tree` roots (default `.`, repeatable & `;`-separated, joined in order for builds & `--lint`), never `<root>/lib/titan/0.7`. Ordinary `import`s fall back to `<root>/lib/titan/0.7` (needs `-o`).
4. **Entry, `--exe`/`--static`, Windows:** Export `function main(args: {string}): integer` in one root (`args[1]`=1st user arg). `--exe PATH` is CWD-relative. Unix `--static` embeds reached `.a` + app source w/ zero `.so` fallback (rejects DSO-only & no-main links; not system `-static`). Windows has **no** `--static`: emits `<exe>.exe` + `<out>/lib/titan/0.7/<logical-root>.dll` on same volume.
5. **Browser deploy:** `--target browser` needs `-o`, **`wasi-sdk` 34** (`34.x`, LLVM 23.1), exact **Binaryen `version_133`**, & matching `TITAN_BUILD_PROFILE` against `make browser-sdk` (`TITAN_NODE` Node 26+ JSPI for `titan-browser-run`, never invoked by `titanc`). Serve `.mjs`/`.wasm`/`.wasm.trace.gz` (+ `.worker.mjs`/`.sqlite3.wasm` if linked) from **one** build over HTTP (`text/javascript`, `application/wasm`, `application/octet-stream`, CSP `script-src 'wasm-unsafe-eval'` + `worker-src 'self'`; COOP/COEP/CORP only for `titan.thread`; never `file://`) & `await instance.dispose()`.
6. **Delivery & `TITANC`:** Keep `TITANC` a single executable name/path (no flags/wrappers)—SDK fallback runs `$TITANC --print-root` w/o shell. Prove delivery in a relocated temp dir under `env -i` with `titanc`/`lua` off `PATH`.

## Target and build-mode matrix

| Mode | Command | Output & provider resolution |
| --- | --- | --- |
| Unix dynamic | `titanc --incremental -o build --exe build/app app.main` | Links source (`.a` fallback); loads `.so` via `!;!/../lib/titan/0.7`, then SDK fallback. |
| Unix `--static` | `titanc --incremental --static -o build-s --exe build-s/app app.main` | Embeds reached Titan `.a` closure + source; rejects DSO-only providers; system libs stay dynamic. |
| Windows native | `titanc --incremental -o build --exe build/bin/app.exe app.main` | DLL-only (MSYS2 CLANG64); emits `<exe>.exe` + `build/lib/titan/0.7/<root>.dll`. |
| Browser Wasm | `titanc --target browser --incremental -o build-web --exe build-web/app.mjs app` | Self-contained `.mjs`, `.wasm`, `.wasm.trace.gz`, `.wasm.map` (+ `.worker.mjs`/`.sqlite3.wasm` if VFS/SQLite linked; `--exe` ends in `.mjs`). |
| Compile-only | `titanc -c --incremental -o build ...` | Owned `.o` only; rejects `--exe`, `-l`, `-L`, `--ldflag`, `-X`, `--no-uv-bootstrap`. |

## Repository layout, target variants, and `.gitignore`

```text
project/
  .gitignore  README.md  main.titan  # function main(args: {string}): integer
  app/service.titan                  # modules
  tests/service_test.titan           # --test-dir tests
  build/  build-browser/             # separate -o trees (ignored)
```

Compile dotted names (`main`, `app.service`), never file paths. Transitive `async` imports auto-enable Runtime bootstrap (`uv` alone does not); see `skill://titan-async` before `--no-uv-bootstrap`.

**Target variants:** Any flat file, folder main, or contributor `name.titan` supports `name.<label>.titan` (`linux`, `darwin`, `windows`, `browser`, `native`):
- Native picks `<host>` -> `native` -> default; `--target browser` picks `browser` -> default (omits native-only).
- Stacked (`x.linux.native.titan`) or mis-cased (`x.Linux.titan`) error. Contributors sort by logical name (label stripped); main variant replaces default main + `do ... end`.
- `-T`/`--target` (overrides `TITAN_TARGET`) accepts host OS or `browser` (`native`/cross-OS error). Labels stay out of `.c`/`.o`/exe names.

```titan
-- file: platform.native.titan
function label(): string return "native" end
-- file: platform.browser.titan
function label(): string return "browser" end
-- file: main.titan
local io = import "io"
local platform = import "platform"
function main(args: {string}): integer
  io.print("hello from " .. (args[1] or platform.label()))
  return 0
end
```

**`.gitignore`:** Ignore generated outputs/secrets narrowly; **never** add blanket `*.c`, `*.h`, `*.lua`, `*.sqlite3`, `*.json`, or `*.log` (hides authored helpers/fixtures): `/build/`, `/build-browser/`, `/dist/`, `/site/`, `.titan-ls/`, `.env`, `.env.*`, `!.env.example`, `!.env.*.example`. Verify via `git check-ignore --no-index build/main.c .env.local .env.example main.titan app/helper.c tests/fixtures/sample.sqlite3`.

## Native flags, `--c-source`, Make integration, and delivery

**Toolchain & flags:** Self-hosted ABI 3 compiles via LLVM 23.1 (`production`: `-O2`; `validation`: `-O0`), Clang 23.1 (`libexec/titan/0.7/query` for C FFI, `--c-source`), & LLD against `lib/titan/0.7/target.tpk`. Pass `-I`/`-D`/`-L`/`-l`/`--ldflag` on CLI (`--cflag`/`--c-parts`/`--no-line-directives`/`TITAN_EXTRA_*` removed; override tools via `TITAN_CLANG`/`TITAN_LLD`/`TITAN_AR`).

**C helpers:** Pass `--c-source native/helper.c` to final link (`<out>/.native/`). For an external tool's `.o` path, capture `titanc -c --incremental -o build <compile-flags> --c-source native/helper.c --print-c-objects` (never glob `build/.native/*.o`) & link `-X <obj>` before `--exe` & roots.
**GNU Makefile (`+` shares Make 4.4+ FIFO / Linux pipe jobservers; macOS 3.81 uses `-j`/`TITAN_JOBS`):**

```make
TITANC ?= titanc
TITAN_JOBS ?= 4
BUILD_FLAGS = --incremental --output build --static -j $(TITAN_JOBS)
DELIVERY_PATH ?= /usr/bin:/bin
SMOKE_ARGS ?= --self-test
.PHONY: all app app-tests test package check-delivery
all: app
app: ; +$(TITANC) $(BUILD_FLAGS) --exe build/app main
app-tests: ; +$(TITANC) $(BUILD_FLAGS) --test --tree . --test-dir tests --exe build/app-tests
test: app app-tests ; ./build/app-tests
package: app ; rm -rf dist && mkdir -p dist/bin && cp -p build/app dist/bin/
check-delivery:
	@test -x dist/bin/app || { echo 'run make package first' >&2; exit 1; }
	@if env -i PATH='$(DELIVERY_PATH)' sh -c 'command -v titanc || command -v lua'; then exit 1; fi
	@tmp=$$(mktemp -d) && cp -Rp dist/. "$$tmp" && \
	( cd "$$tmp" && env -i HOME="$$tmp" PATH='$(DELIVERY_PATH)' "$$tmp/bin/app" $(SMOKE_ARGS) ); st=$$?; rm -rf "$$tmp"; exit $$st
```

- **Tests & delivery:** App & `--test` share `build/` via `.titan-build.lock`. `--test-dir` lies under a `--tree` root (1st containing root sets prefix; matches `test(s)`, `spec(s)`, `*_test(s)`, `*_spec(s)`; `--test-exclude`). Keep `check-delivery` prereq-free; dynamic builds ship `.so` in `dist/bin/` or `dist/lib/titan/0.7/`.
- **Progress & cache:** Live TTY spinner on stderr (plain under pipes/jobserver/`-v`; `-q` quiet; `NO_COLOR` non-empty disables ANSI). `-v` logs `compiled`/`reused`/`checked`/`published`. `-L`/`-l`/`--ldflag` disable final-link reuse. Certificates live in `.titan.source`, `.native/` (`TNC\1`), & `.titan-links/` (`TLC\1`).
- **Providers & stock Lua:** `TITAN_PATH_0_7` (empty overrides fallback) -> `TITAN_PATH` -> `!;!/../lib/titan/0.7` (`;;` splices default, `!`=exe dir; `.` never searched) -> SDK fallback (`TITAN_ROOT` or `$TITANC --print-root`). Never add `lib/titan/0.7` to `package.cpath`. `ldd`/`otool -L` miss lazy `dlopen`; use `check-delivery`. Stock Lua 5.5.1: `LUA_CPATH_5_5="$ROOT/lib/lua/5.5/?.so;;"` + `TITAN_ROOT`/`TITAN_PATH_0_7`.

## Windows deployment and platform deltas

Build from MSYS2 **CLANG64** (`LC_ALL=C.UTF-8`, `PREFIX == ROCKS_TREE`): `mingw32-make -f Makefile.win lua|luarocks|all|install PREFIX=/c/Titan/sdk`. Direct `luarocks.exe` needs `LUAROCKS_CONFIG="<sdk>/etc/luarocks/config-5.5.lua"`. `bin/titanc.exe` answers `--print-root` directly and launches `titanc-driver.exe`.

- **Payload layout:** Ship `bin/<app>.exe`, `bin/lua55.dll`, native DLLs (`libuv-1.dll`, `libllhttp-9.4.dll`, `libsqlite3-0.dll`, matched `libcrypto*.dll`/`libssl*.dll`, e.g. `-4-x64` MSYS2 OpenSSL 4 or bundled 4.1.0, or `-3-x64` OpenSSL 3), plus `lib/titan/0.7/<logical-root>.dll` & `titan.dll`. Use separate `-o` if two test binaries share a first root.
- **Traps:** Close processes holding mapped DLLs before rebuild/uninstall. Leftover `<file>.stage.tmp.<suffix>` dirs auto-retire on next certified link (delete manually if uncertified). `--c-source` helpers omit `LUAI_FUNC` dllimports (define `LUA_LIB`/`__declspec(dllexport)` for `luaopen_*`). Raw C threads start 53-bit x87 (call `_fpreset()` for `long double`). Validate in plain Windows shell off SDK `PATH` on local NTFS.

## Browser (`--target browser`) builds, loader, and deployment

**Setup:** Linux, macOS, or Windows MSYS2 CLANG64 (`titan-browser-0.7.0-1.src.rock`, or `make browser-sdk install-browser-sdk`). Configure `WASI_SDK_PATH` (wins over `TITAN_CLANG`/`TITAN_LLD`), `BINARYEN_ROOT`/`WASM_OPT`, `TITAN_NODE` (for `titan-browser-run`), & Chrome 137+ / Firefox 153+ / Safari 27+. Clear native `TITAN_PATH_0_7` & native flags (`-fPIC`, `-flto`, `-O*`, `-g*`).

```sh
titanc --target browser --incremental -o build-browser --exe build-browser/app.mjs app
mkdir -p site
cp index.html build-browser/app.mjs build-browser/app.wasm build-browser/app.wasm.trace.gz site/
# Stage build-browser/app.{worker.mjs,sqlite3.wasm} when emitted.
cp "$PREFIX/lib/titan-browser/0.7/titan-protobuf.mjs" site/ # protobuf.portable
```

- **Hosting, link-gating & CSP:** Serve `.mjs`/`.wasm`/`.wasm.trace.gz` (pure-Titan gzip TTRC; loader detects `1f 8b` vs transparent `Content-Encoding: gzip`) + `.worker.mjs` (`fs`/`sqlite3`/`lua`/`os.cwd`/`os.chdir`) & `.sqlite3.wasm` (`sqlite3`, SHA-256) from 1 build (mismatch -> `TITAN_BROWSER_PROTOCOL`; `.wasm.map` DevTools-only). CORS cross-origin; CSP: `script-src 'wasm-unsafe-eval'` + `worker-src 'self'`; Vite: `assetsInlineLimit: 0`; moved/`blob:`/`data:`: `locateFile`. Link-gated (`0 B` unused): `titan-browser-process.mjs` (`os.spawn`/`lua`, no COOP/COEP/SAB; `worker-src 'none'`: URL violation/`{ worker }` sync `SecurityError` -> `EACCES`, opaque async -> `EIO`) & `titan-browser-thread.mjs` (`titan.thread`, **0** `.worker.mjs`—self-loads `.mjs`; needs `COOP: same-origin` + `COEP: require-corp` + `CORP: same-origin`, else `TITAN_BROWSER_CAPABILITY`). Dev: `doc/language/http-dev-server.titan` in own `-o`.
- **Loader & background traces:** `await compile({ locateFile?, trace? })` (trace on; no owner/VFS) → frozen `{ wasmModule, traceBytes }` (inflated `Uint8Array|null`); spread into `create` to skip fetch/decompress. `traceBytes` takes raw/gzip `Uint8Array`/`ArrayBuffer` (`null` skips). `initialize()`/`run()` load `.wasm.trace.gz` off critical path (`requireTrace: false`; `instance.trace` frozen `{ state, reason }`: `"created"`/`"loading"`/`"ready"`/`"degraded"`); `requireTrace: true` fails pre-Lua-init (`initialize` rejects `TITAN_BROWSER_TITAN`; `run` returns `kind: "failed"`, `status: 1`). Options: `stdin`/`stdout`/`stderr` (`+*Kind`/`*End`), `locateFile`, `requireTrace`, `bindings`, `imports`, `importsModule`, `env`, `vfs` (`{ mounts, maxHydratedBytes }`: `"opfs"`/`"memory"`, 64 MiB), `processes`, `onNotificationError`, `requestDrain`, `onEngineFailure`. `call`, `callTask`, `notify`, `drain`; reentry → `TITAN_BROWSER_REENTRY`.
- **Await `dispose()` before navigation.** Nonpersisted Window `pagehide` stops workers like `dispose({force:true})`; cleanup may abort, writes may be lost (`TITAN_BROWSER_DISPOSED_DIRTY`). Persisted pages keep the instance.
- **Stdlib subset & limits:** **24 browser modules** (**17 complete shared**: 14 identical `coroutine`, `gc`, `io`, `iteration`, `json`, `math`, `path` [POSIX], `peg`, `protobuf`, `reflect`, `string`, `test`, `transfer`, `url` + 3 adapted full API `timer`, `sqlite3` [26/26], `thread` [53/53]; **6 adapted subsets**: `async`, `fs` [27/35, no `Watcher`], `os` [52/67, no `popen`/signals/`clock`/host-ID], `lua`, `http`, `websocket`; **1 browser-only** `browser`). **3 absent:** `net`, `ssl`, `uv`. Limits: `LUAI_MAXCCALLS=100` (native 200), 1 MiB main / 256 KiB coro C stacks, 16 MiB–2 GiB linear memory, 7,654,321 B max fn / 1 GiB `.wasm`, 128-level protobuf/transfer nesting, no `--coverage`, cross-heap JS/Lua cycles uncollected, Safari traces omit lines, `production` inlining merges frames (`--test` keeps test frames; `validation` keeps all).
- **CLI runner:** `"$PREFIX/lib/titan-browser/0.7/titan-browser-run"` (not in `bin/`) `[--engine node|chromium] [--imports FILE] [--processes FILE] [--cross-origin-isolated] [--allow-degraded-trace] [--root DIR] [--timeout MS] build-browser/tests.mjs -- --filter='...'` (`TITAN_BROWSER_ROOT_NO_SANDBOX=1` root Chromium).

## Pre-delivery verification checklist

1. Native & `--test` pass via `titanc --incremental -o <dir>` (>0 cases); separate `-o` per target/profile.
2. `git check-ignore --no-index` ignores build/dist/site/cache/`.env.*`, keeping authored `.c`/`.h`/`.lua`/fixtures tracked.
3. Relocated `check-delivery` passes in temp copy under `env -i` (`TITAN_*`/`LUA_*`/`LD_LIBRARY_PATH` unset; `titanc`/`lua` off `PATH`).
4. Windows passes in plain shell w/ `bin/lua55.dll`, native/OpenSSL DLLs, & `lib/titan/0.7/*.dll`, no SDK `PATH`.
5. Browser bundles `.mjs`/`.wasm`/`.wasm.trace.gz` (+ `.worker.mjs`/`.sqlite3.wasm` if emitted) from 1 profile, passes `titan-browser-run` (`requireTrace: true`; `--cross-origin-isolated`/`--processes`), & checks MIME/CORS/CSP/COOP-COEP + `dispose()`.
