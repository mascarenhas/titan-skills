---
name: titan-application
description: Use when building, organizing, or deploying standalone Titan executables or browser WebAssembly apps. Covers titanc -o/--incremental/--tree/--exe/--static, target variants, Makefiles, .gitignore, Windows payloads, and .mjs/.wasm deployment; use titan-package for LuaRocks libraries and titan-ffi for C FFI or titan.browser JS bridges.
---

# Titan applications: layout, native builds, and browser deployment

Scaffold, build, organize, or deploy standalone native and WebAssembly browser Titan applications. Pair with `skill://titan-programmer` for `.titan` code, `skill://titan-tester` for native tests/`--coverage`, `skill://titan-async` for Tasks/`--no-uv-bootstrap`, `skill://titan-ffi` for C helpers and `titan.browser`/`bindings.js`, and `skill://titan-protobuf` for `titan-protobuf.mjs`. Use `skill://titan-package` for reusable LuaRocks libraries.

## Non-negotiable invariants

1. **Compiler-owned incremental builds & isolation:** Run `titanc --incremental --output <dir>` (`-o`). Never write per-module Make `.o` rules, header inventories, or compiler/SDK stamps; `titanc` tracks imports, C headers, flags, `--c-source`, & links. Keep incompatible flags, profiles (`TITAN_BUILD_PROFILE=production` vs `validation`), & targets (`--target browser` writes `<out>/.titan-target`) in **separate** `-o` dirs.
2. **Output locks & reserved paths:** `titanc` serializes concurrent runs sharing `-o` (or `dirname(--exe)`) via permanent `<dir>/.titan-build.lock` on local POSIX/NTFS (no network shares). Keep authored files out of `<out>/.titan/`, `.native/`, `.titan-links/`, `.coverage/`, `.titan-target`, `<stem>.{c,o,priv.h,ffi.h,titan.h}`, & split `<stem>.partN.{c,o}` (`1 <= N < --c-parts`).
3. **`--tree`, roots & SDK fallback:** Positional roots & `--test-dir` resolve **only** under authored `-t`/`--tree` roots (default `.`, repeatable & `;`-separated, joined in order for builds & `--lint`), never `<root>/lib/titan/0.6`. Ordinary `import`s fall back to `<root>/lib/titan/0.6` (needs `-o`).
4. **Entry, `--exe`/`--static`, Windows:** Export `function main(args: {string}): integer` in one root (`args[1]`=1st user arg). `--exe PATH` is CWD-relative. Unix `--static` embeds reached `.a` + app source w/ zero `.so` fallback (rejects DSO-only & no-main links; not system `-static`). Windows has **no** `--static`: emits `<exe>.exe` + `<out>/lib/titan/0.6/<logical-root>.dll` on same volume.
5. **Browser deploy:** `--target browser` needs `-o`, **`wasi-sdk` 34** (`34.x`, LLVM 23.1), exact **Binaryen `version_133`**, Node 26+ JSPI (`TITAN_NODE`), & matching `TITAN_BUILD_PROFILE` against `make browser-sdk`. Serve `.mjs`/`.wasm`/`.wasm.trace` (+ `.worker.mjs`/`.sqlite3.wasm` if linked) from **one** build over HTTP (`text/javascript`, `application/wasm`, CSP `script-src 'wasm-unsafe-eval'` + `worker-src 'self'`; COOP/COEP/CORP only for `titan.thread`; never `file://`) & `await instance.dispose()`.
6. **Delivery & `TITANC`:** Keep `TITANC` a single executable name/path (no flags/wrappers)—SDK fallback runs `$TITANC --print-root` w/o shell. Prove delivery in a relocated temp dir under `env -i` with `titanc`/`lua` off `PATH`.

## Target and build-mode matrix

| Mode | Command | Output & provider resolution |
| --- | --- | --- |
| Unix dynamic | `titanc --incremental -o build --exe build/app app.main` | Links source (`.a` fallback); loads `.so` via `!;!/../lib/titan/0.6`, then SDK fallback. |
| Unix `--static` | `titanc --incremental --static -o build-s --exe build-s/app app.main` | Embeds reached Titan `.a` closure + source; rejects DSO-only providers; system libs stay dynamic. |
| Windows native | `titanc --incremental -o build --exe build/bin/app.exe app.main` | DLL-only (MSYS2 CLANG64); emits `<exe>.exe` + `build/lib/titan/0.6/<root>.dll`. |
| Browser Wasm | `titanc --target browser --incremental -o build-web --exe build-web/app.mjs app` | Self-contained `.mjs`, `.wasm`, `.wasm.trace`, `.wasm.map` (+ `.worker.mjs`/`.sqlite3.wasm` if VFS/SQLite linked; `--exe` ends in `.mjs`). |
| Compile-only | `titanc -c --incremental -o build ...` | Owned `.o`/headers only; rejects `--exe`, `-l`, `-L`, `--ldflag`, `-X`, `--no-uv-bootstrap`. |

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

**Flag order:** (1) `TITAN_BUILD_PROFILE` (`production`: `-O3`, Linux `-flto=auto -ffat-lto-objects`, `-g1`/`-gline-tables-only`; `validation`: `-O0 -fno-lto -g`) -> (2) word-split `TITAN_EXTRA_CPPFLAGS`/`CFLAGS`/`LDFLAGS` -> (3) CLI `-I`/`-D`/`--cflag`/`-L`/`-l`/`--ldflag` -> (4) SDK `-I` last. Forward `CC` via `export CC` (not `CC="$(CC)"`; quote spaces `CC='"C:/.../clang.exe"'`). Debugger on `production` SDK: `TITAN_EXTRA_CFLAGS='-Og -g -fno-lto' TITAN_EXTRA_LDFLAGS='-Og -g -fno-lto'`.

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

- **Tests & delivery:** App & `--test` share `build/` via `.titan-build.lock`. `--test-dir` lies under a `--tree` root (1st containing root sets prefix; matches `test(s)`, `spec(s)`, `*_test(s)`, `*_spec(s)`; `--test-exclude`). Keep `check-delivery` prereq-free; dynamic builds ship `.so` in `dist/bin/` or `dist/lib/titan/0.6/`.
- **Logs, cache & splits:** Default stderr progress; `-q` quiet, `-v` commands/misses (`source-set`, `source-content`, `configuration`, `c-input`, `import-interface`, `import-binding`). Opaque flags (`@file`, `-fplugin`, `-specs`, `-wrapper`, `-Xclang`, `-Xlinker`) disable caching on affected nodes. Cache: `<out>/.titan/digests`; `--c-parts` defaults `4` Linux, `1` else.
- **Providers & stock Lua:** `TITAN_PATH_0_6` -> `TITAN_PATH` -> `!;!/../lib/titan/0.6` (`;;` splices default, `!`=exe dir; `.` never searched) -> SDK fallback (`TITAN_ROOT` or `$TITANC --print-root`). Never add `lib/titan/0.6` to `package.cpath`. `ldd`/`otool -L` miss lazy `dlopen`; use `check-delivery`. Stock Lua 5.5.1: `LUA_CPATH_5_5="$ROOT/lib/lua/5.5/?.so;;"` + `TITAN_ROOT`/`TITAN_PATH_0_6` (`--lua` needs `MYCFLAGS=-fPIC`).

## Windows deployment and platform deltas

Build from MSYS2 **CLANG64** (`LC_ALL=C.UTF-8`, `PREFIX == ROCKS_TREE`): `mingw32-make -f Makefile.win lua|luarocks|compiler PREFIX=/c/Titan/sdk`. Direct `luarocks.exe` needs `LUAROCKS_CONFIG="<sdk>/etc/luarocks/config-5.5.lua"`. `bin/titanc.exe` ignores `LUA_INIT`/`LUA_PATH`/`LUA_CPATH`.

- **Payload layout:** Ship `bin/<app>.exe`, `bin/lua55.dll`, native DLLs (`libuv-1.dll`, `libllhttp-9.4.dll`, `libsqlite3-0.dll`, matched `libcrypto*.dll`/`libssl*.dll`, e.g. `-4-x64` MSYS2 OpenSSL 4 or bundled 4.1.0, or `-3-x64` OpenSSL 3), plus `lib/titan/0.6/<logical-root>.dll` & `titan.dll`. Use separate `-o` if two test binaries share a first root.
- **Traps:** Close processes holding mapped DLLs before rebuild/uninstall. Leftover `<file>.stage.tmp.<suffix>` dirs auto-retire on next certified link (delete manually if uncertified). `--c-source` helpers omit `LUAI_FUNC` dllimports (define `LUA_LIB`/`__declspec(dllexport)` for `luaopen_*`). Raw C threads start 53-bit x87 (call `_fpreset()` for `long double`). Validate in plain Windows shell off SDK `PATH` on local NTFS.

## Browser (`--target browser`) builds, loader, and deployment

**Setup:** Linux, macOS, or Windows MSYS2 CLANG64 (`make -f Makefile.win lua-browser` & `browser-sdk`). Configure `WASI_SDK_PATH` (or `PATH`; `CC`/`AR`/`RANLIB` ignored), `BINARYEN_ROOT`/`WASM_OPT`, `TITAN_NODE`, and Chrome 137+ / Firefox 153+ / Safari 27+. Run `make lua-browser PREFIX="$PREFIX"` then `make browser-sdk PREFIX="$PREFIX"`. Clear native `TITAN_PATH_0_6` and native flags (`-fPIC`, `-flto`, `-march=...`, `-O*`, `-g*`, `--no-line-directives`).

```sh
titanc --target browser --incremental -o build-browser --exe build-browser/app.mjs app
mkdir -p site
cp index.html build-browser/app.mjs build-browser/app.wasm build-browser/app.wasm.trace site/
# Stage build-browser/app.{worker.mjs,sqlite3.wasm} when emitted.
cp "$PREFIX/lib/titan-browser/0.6/titan-protobuf.mjs" site/ # protobuf.portable
```

- **Hosting, link-gating & CSP:** Serve `.mjs`/`.wasm`/`.wasm.trace` + `.worker.mjs` (`fs`/`sqlite3`/`lua`/`os.cwd`/`os.chdir`) & `.sqlite3.wasm` (`sqlite3`, SHA-256) from 1 build (mismatch -> `TITAN_BROWSER_PROTOCOL`; `.wasm.map` DevTools-only). CORS cross-origin; CSP: `script-src 'wasm-unsafe-eval'` + `worker-src 'self'`; Vite: `assetsInlineLimit: 0`; moved/`blob:`/`data:`: `locateFile`. Link-gated (`0 B` unused): `titan-browser-process.mjs` (`os.spawn`/`lua`, no COOP/COEP/SAB; `worker-src 'none'`: URL violation/`{ worker }` sync `SecurityError` -> `EACCES`, opaque async -> `EIO`) & `titan-browser-thread.mjs` (`titan.thread`, **0** `.worker.mjs`—self-loads `.mjs`; needs `COOP: same-origin` + `COEP: require-corp` + `CORP: same-origin`, else `TITAN_BROWSER_CAPABILITY`). Dev: `doc/language/http-dev-server.titan` in own `-o`.
- **Loader (`create(options)` & `compile(options)`):** `.mjs` embeds loader/factory (0 external imports). Named `compile({ locateFile?, trace? })` compiles `.wasm` + optional `.wasm.trace` (default `true`) w/o owner/VFS, returning frozen `{ wasmModule, traceBytes }` (`Uint8Array|null`) to spread into `create(...)`. Options: `wasmModule` (skips `.wasm` fetch/`locateFile`), `traceBytes` (`Uint8Array|ArrayBuffer|null`; `null` skips trace fetch; both supplied avoids `locateFile` for main assets on `blob:`/`data:` URLs), `stdin`/`stdout`/`stderr` (`+*Kind`/`*End`), `locateFile`, `requireTrace`, `bindings`, `imports`, `importsModule` (URL string for `thread` Workers), `env`, `vfs` (`{ mounts, maxHydratedBytes }`: `"opfs"`/`"memory"`, 64 MiB, `RangeError`/`"OPFSStoreBusyError"`/`TypeError`), `processes` (URL/`{ module, export }`/`{ worker }`), `onNotificationError`, `requestDrain`, `onEngineFailure`. Methods: `initialize()`, `run(args)` (`{ kind, status, bytes, trace }`), `call`, `callTask(cb, args, { signal })`, `notify`, `drain`, `dispose({ force? })` (`TITAN_BROWSER_DISPOSED_DIRTY`). Reentry -> `TITAN_BROWSER_REENTRY`. See `skill://titan-ffi`.
- **Stdlib subset & limits:** **24 browser modules** (**17 complete shared**: 14 identical `coroutine`, `gc`, `io`, `iteration`, `json`, `math`, `path` [POSIX], `peg`, `protobuf`, `reflect`, `string`, `test`, `transfer`, `url` + 3 adapted full API `timer`, `sqlite3` [26/26], `thread` [53/53]; **6 adapted subsets**: `async`, `fs` [27/35, no `Watcher`], `os` [52/67, no `popen`/signals/`clock`/host-ID], `lua`, `http`, `websocket`; **1 browser-only** `browser`). **3 absent:** `net`, `ssl`, `uv`. Limits: `LUAI_MAXCCALLS=100` (native 200), 1 MiB main / 256 KiB coro C stacks, 16 MiB–2 GiB linear memory, 7,654,321 B max fn / 1 GiB `.wasm`, 128-level protobuf/transfer nesting, no `--coverage`, cross-heap JS/Lua cycles uncollected, Safari traces omit lines, `production` inlining merges frames (`--test` keeps test frames; `validation` keeps all).
- **CLI runner:** `"$PREFIX/lib/titan-browser/0.6/titan-browser-run"` (not in `bin/`) `[--engine node|chromium] [--imports FILE] [--processes FILE] [--cross-origin-isolated] [--root DIR] [--timeout MS] build-browser/tests.mjs -- --filter='...'` (`TITAN_BROWSER_ROOT_NO_SANDBOX=1` root Chromium).

## Pre-delivery verification checklist

1. Native & `--test` pass via `titanc --incremental -o <dir>` (>0 cases); separate `-o` per target/profile.
2. `git check-ignore --no-index` ignores build/dist/site/cache/`.env.*`, keeping authored `.c`/`.h`/`.lua`/fixtures tracked.
3. Relocated `check-delivery` passes in temp copy under `env -i` (`TITAN_*`/`LUA_*`/`LD_LIBRARY_PATH` unset; `titanc`/`lua` off `PATH`).
4. Windows passes in plain shell w/ `bin/lua55.dll`, native/OpenSSL DLLs, & `lib/titan/0.6/*.dll`, no SDK `PATH`.
5. Browser bundles `.mjs`/`.wasm`/`.wasm.trace` (+ `.worker.mjs`/`.sqlite3.wasm` if emitted) from 1 profile, passes `titan-browser-run` (`requireTrace: true`; `--cross-origin-isolated`/`--processes`), & checks MIME/CORS/CSP/COOP-COEP + `dispose()`.
