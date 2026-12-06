---
name: titan-ffi
description: Use for Titan C FFI/headers, callbacks, Lua interop (titan.lua), or browser JS (titan.browser, bindings.js). Covers foreign import/function, owned C storage, SDL/Cairo wrappers, browser listen_*/HandleScope/sinks, require/lua.new, Wasm host imports, runtime Lua C API; use titan-dts-bindings for .d.ts typings, titan-application for deploy, titan-async for Tasks.
---

# Titan FFI, Lua Interop, and Browser JS Bindings

C headers/types/callbacks (`foreign import`/`foreign function`), Lua interop (`require`, `import "lua"`), browser JS/Wasm (`import "browser"`), or runtime Lua C API. Pairs: `titan-programmer`, `titan-async`, `titan-application`, `titan-protobuf`, `titan-tester`, `titan-dts-bindings`.

## Non-negotiable invariants

1. **Thin Primitive-Only Foreign C & `bindings.js` Boundary:** BOTH native C shims/`foreign import` wrappers (SDL, Cairo) **and** browser `bindings.js` MUST wrap **raw library primitives only**: capability lookup, marshalling, pinning, handle/listener teardown, raw event forwarding. Rendering loops, scene/UI composition, styling, state machines, and event policy stay in multi-module `.titan`.
2. **Unsafe Boundary & Narrow Owners:** `foreign import`, `foreign function`, raw pointers, and `titan.lua` are unsafe. Hold raw handles in `local` fields of exported `record`s (no `RawX`/ID registries), pair with `defer` (non-yielding `gc.finalizable` only for sync release), and expose ordinary Titan types.
3. **No Closures as C Callbacks:** Titan closures cannot become C function pointers; write top-level `[local] foreign function` (C-only, no `L`/`M`/GC/raises). On browser, invoke Titan sync from C via `browser.pin` + `titan_browser_call_sync`.
4. **Owned Bytes vs. Borrowed Pointers:** `owned *T`/`owned T[]` are GC-freed raw-byte userdata with **no C destructor** (counted primitive `owned T[]` transfers via `TransferValue.is_owned_foreign_array`; `owned *T` & non-primitive `owned T[]` stay local). Borrowed pointers never retain their owner. `value as foreign *T` is an unchecked lightuserdata/nil cast.
5. **Lua Edge Dynamics vs. Internal Strictness:** Lua→Titan edges run **dynamic conversion** (`2.0 -> integer`, truthiness `-> boolean`, strings reject numbers); internal `value -> T` and container reads run **strict guards** (`2.0` rejected). Custom `_ENV` in `lua.load` is not a sandbox.
6. **Conditional reference reads:**
   - **MUST read `skill://titan-ffi/references/runtime-lua-c-api.md`** before writing/auditing stdlib/runtime `lua_*`/`luaL_*`, runtime C shims, or authored browser-runtime JS (`titan-browser.mjs`, `titan-wasm-factory.mjs`).
   - **MUST read `skill://titan-ffi/references/browser-wasm-c-imports.md`** before compiling browser `--c-source` helpers, `TITAN_WASM_IMPORT`/`create({ imports })`, sync C callbacks (`browser.pin` + `titan_browser_call_sync`), or Wasm-EH `longjmp`.
   - **MUST read `skill://titan-dts-bindings`** before binding upstream TypeScript APIs (DOM, Canvas 2D, WebGL, Three.js): generate wrappers with `titan-dts-gen`.

## Start with the right tool

| Job | Mechanism |
| --- | --- |
| C headers / GC C storage | `foreign import "hdr.h"` (`ffi.*`); `owned *T`/`owned T[]`, embedded field, or fused `local const` tail |
| C callback (`qsort`, toolkit) | Top-level `[local] foreign function` (never a Titan closure) |
| Passed Lua fn / dynamic Lua | Typed `function (...)` param; `local lua = import "lua"` (`load`, `require`, `new()`) |
| Weak maps / libuv `uv.native_*` | `import "gc"` (`titan-stdlib`); `import "uv"` (`titan-async`; never `foreign import` libuv) |
| Browser JS/Canvas/Three.js/DOM | `titan-dts-gen` wrappers (`titan-dts-bindings`) + `import "browser"` primitives |
| Portable typed copies (JS/native) | `local protobuf = import "protobuf"` (`titan-protobuf`) |

## C FFI: headers, types, calls, casts, and storage

- **Headers & linking:** `foreign import "<hdr>"` emits direct C calls (no `libffi`), preprocessing in order (`.titan` source-import `.ffi.h`s → folder main → contributors). Absolute/relative headers emit `"..."`; `"titan/ffi.h"` resolves from SDK (`lua_State`, `TValue`, `Udata`); others emit `<...>`. Link native libs via `titanc -I -D -L -l --c-source` (`titan-application`); never link bundled `libuv`/`lpeglabel`.
- **Namespaces & types:** `ffi` is compile-time-only (`ffi.<fn|var|enum|macro>`; `ffi.x = 1` fails—write via ptr/index/field/setter). Prefix C types with `foreign` at Titan sinks; omit inside foreign constructors (`foreign *(*int)`, `owned (*int)[]`). C99 primitives (`void`, `bool` [`_Bool`], int/float ranks) need no header. File-scope `struct`/`union` tags work directly (`foreign tm`; `typedef` wins); keywords work in C names (`ffi.type`, `obj.repeat`).
- **Layout, typedefs & exports:** `foreign T.sizeof`/`alignof` yield checked `integer` (`size_t` in foreign bodies). `foreign type Name = foreigntype` (no `local`) emits local `typedef` in `.ffi.h`, inherited only by `.titan` source imports (no `owned` RHS). Exportable C types: complete non-GC non-FAM aggregates, portable primitives/ptrs/callbacks, eligible `owned`, named header typedefs/tags (enums/anonymous structs stay private). Header-dependent exports force importers to `foreign import` compatible headers; prefer header-free Titan records w/ `local` C fields.
- **Calls, variadics & out-params:** `ffi.fn(...)` uses strict C arity (named calls need nonvariadic prototypes w/ unique param names). **Cast numeric args to C variadics (`printf`/`snprintf`) to exact format types** (`n as foreign long long`, since `integer` is `lua_Integer`); Titan `...`/spreads cannot feed C `...`. `ffi.fn` is not a closure. Mutable local `T` → `foreign *T` (`*T` → `foreign *(*T)`) passes address; by-value expr → `foreign const *T` takes call-scoped address. Address-exposed mutable locals keep a stable home across `raise`/`catch`.
- **Strings, casts & options:** Titan `string` → `foreign const *char`/`*void` is zero-copy for the call only (never store/mutate/free). C → Titan uses written casts: `ptr as string` (NULL-checked to `\0`); `ptr as string(n)` (exact `n`-byte binary copy; `n == 0` -> `""` even on `NULL`; `ptr is string(n)` checks w/o reading; `;` before next-line `(...)`); `owned char[] as string` copies exact length. Typed sinks insert checked C↔Titan numeric conversions, `nil -> NULL`, pointer truthiness, and array decay. Options never chain: unwrap `(owned *int)?` before `foreign *int`. `value -> foreign *T`/fn-ptr, `*void -> *char`, and fn-ptr ↔ `*void` need written `as`.
- **C-mode ops & macros:** Any C operand on `- ~ + - * / % & | ~ << >> < <= > >= == ~=` uses C99 arithmetic (truncating `/`, C promotions, signed overflow/shift UB: `c_int + 1` is C `int`). Cast to `integer` *before* the op for Titan semantics. `// ^ and or not .. #` stay Titan-only. Object-like macros (`ENOENT`, `INFINITY`, `SIG_IGN`, `errno`, `st_mtime`) import via `ffi.*`; wrap function-like macros in `static inline`.
- **0-based indexing, `owned`, FAM & embedding:** Raw ptrs/`foreign T[]` are NULL-checked only (no bounds/`#`); fixed arrays, `owned T[]`, & FAM structs w/ live provenance are bounds-checked w/ `#`. Direct locals: `foreign T.new()`/`.new_array(N)` (const `N`) = stack-automatic (never escape ptr); `owned *T`/`owned T[]` = GC userdata (outer `const` rejected; no destructor). FAM uses `foreign F.new(count)` only. Mutable ptr locals default to `NULL`; in ordinary Titan fns, mutable C scalars & assignable complete C structs/unions may omit init under definite assignment (`const`, fixed arrays, incomplete/FAM/`const`-member aggregates, & `foreign function` non-ptrs need init). Fixed non-GC C structs/arrays in records/unions copy on construction and yield borrowed interior ptrs (keep owner alive). Fresh `foreign T.new_array(n)`/`F.new(n)` directly inside a generated ctor for a `const` `foreign T[]`/`*F` field fuses into **one userdata allocation** (init self-referential handles *after* construction). Ordinary fns get readonly `L: foreign *lua_State` (current-call-only; never save/return/re-enter active ancestor threads) & `M` (`M as foreign *Udata` w/ `"titan/ffi.h"`).

## Source-defined foreign functions and C callbacks

Top-level `[local] foreign function name(p1: C1, ...): CR ... end` (omit `: CR` for `void`) emits a plain C-ABI function (no `lua_State *`, GC frame, or error handler). Exported entries need exportable C types, emit compiler-owned `<module>.titan.h` beside `<module>.ffi.h` (never hand-edit), and are callable from Titan modules and C (invisible to Lua `require`); `local foreign function` stays module-private (+ `.titan` source imports). Callback pointer type: `foreign function (P...): R` (already a pointer; canonical address).

- **C-only subset:** Omit `foreign` in signature/body (`l: const *void`, `local x: int = 0`, `p as *int`), keeping it only on `foreign T.new()`/`.new_array(N)`/`.sizeof`/`.alignof`. Allowed: C params/locals, `ffi.*`/foreign calls, C ops/casts/fields/indexing, `do`/`if`/`while`/`repeat`/numeric `for`/`break`/`return`, zeroed block-automatic `.new()`/`.new_array(N)`/`.new(N)` (const `N`). Rejected: Titan globals/fns/records/methods, `L`/`M`, `raise`/`catch`/`defer`/`case`/`for..in`, lambdas, `owned`, dynamic `.new_array(n)`, `# .. // ^ and or not ? is as string(n)`. Raw ops skip NULL/bounds/overflow checks; Titan guarantees left-to-right single evaluation.

```titan
local io = import "io"
foreign import "stdio.h"
foreign import "stdlib.h"

local foreign function cmp_desc(l: const *void, r: const *void): int
  local a, b = (l as const *int)[0], (r as const *int)[0]
  if a > b then return -1 elseif a < b then return 1 end
  return 0
end

record IntBuf
  const len: integer
  local const data: foreign int[]
end

function IntBuf.from(xs: {integer}): IntBuf
  local b = IntBuf(#xs, foreign int.new_array(#xs)) -- fused single userdata
  for i = 1, #xs do b.data[i - 1] = xs[i] end
  return b
end

function IntBuf:max_text(): string
  ffi.qsort(self.data, self.len, foreign int.sizeof, cmp_desc)
  local out: owned char[] = foreign char.new_array(32)
  local n: integer = ffi.snprintf(out, 32, "max=%lld", self.data[0] as foreign long long)
  if n < 0 then raise "snprintf failed" end
  local p: foreign *char = out
  return p as string(n)
end

function main(_args: {string}): integer
  io.print(IntBuf.from({3, 1, 5, 2}):max_text()) -- max=5
  return 0
end
```

## Browser JavaScript bindings (`titan.browser`)

`local browser = import "browser"` is `--target browser` only (Invariant #1 governs `bindings.js`). Never cast closures to addresses, touch `lua_State *`, or use `externref`. Deploy: `titan-application`; Tasks/`callTask`: `titan-async`; C helpers/`create({ imports })`/sync C callbacks: **MUST read** `skill://titan-ffi/references/browser-wasm-c-imports.md`.

- **Lookup & `BrowserError`:** `browser.binding(name)` looks up literal keys in `create({ bindings })` (no globals/`eval`; bind `this` in JS; keeps `false`/`0`/`null`/`undefined`). `titan:*` keys are SDK-reserved (`TypeError`)—use `timer`/`os`/`http`/`websocket`/`thread`. Throwing bindings raise `browser.BrowserError` (`const message: string`, `const thrown: BrowserHandle`); catch `error is browser.BrowserError` and call `err:close()`. Handle-creation failure raises a string; traps/aborts/protocol errors poison the instance.
- **`target:call(...: BrowserValue): BrowserValue` marshalling (strict runtime type):**

| JS (in) | `BrowserValue` | JS (out) | Trap |
| --- | --- | --- | --- |
| `null`/`undefined` | `is_nil()` | `null` | `undefined` → `null` |
| `boolean` | `is_boolean(boolean)` | `boolean` | — |
| Signed i64 `BigInt` (`5n`) | `is_integer(integer)` | `BigInt` | `Number` `5` → `is_float(5.0)`; overflow → `TypeError` |
| `Number` | `is_float(float)` | `Number` | Keeps `NaN`, `-0`; `BrowserValue.safe_int(n)`/`v:as_safe_int()` for exact `±(2^53-1)` |
| UTF-16 `string` | `is_string(string)` (UTF-8) | `string` | Lone surrogates → `TypeError`; bad UTF-8 raises |
| `Uint8Array` | `is_bytes(string)` (copied) | `Uint8Array` | Arbitrary bytes (incl. NULs) |
| Titan callable wrapper | `is_callable(fn)` | Same wrapper (`===`) | Recovers original closure & captures |
| Object/Array/fn/Promise | `is_handle(BrowserHandle)` | Underlying JS value | Holding `Promise` never observes rejections |

- **Handles, callables & requests:** `BrowserHandle`/`BrowserRequest` have idempotent `:close()`. `main`'s `defer`s run before `drain()`/events, so keep callback handles on a long-lived owner closed at teardown/`dispose()`. Export `function(...: BrowserValue): BrowserValue` via `is_callable(fn)` (bound `self:m`/lambda, never `self.m`); JS→Titan `instance.call`/`fn.call` return Promises (raises reject `TITAN_BROWSER_TITAN`; inside a binding `TITAN_BROWSER_REENTRY`—use `notify()` + `drain()`). Callables stay pinned via JS wrapper (`wrapper.release()`), active `start`/`listen`, or `BrowserPin`; break cycles via `release()`, `:close()`, `await instance.dispose()`. `start(ok, fail, ...)` expects `{ kind: "detachable"|"retained", promise, cancel? }`; `listen(ok, fail, ...)` expects `{ kind: "listener", subscribe(emit): unregister }` (FIFO). `browser.failure_text(msg, thrown)` closes `thrown`, returns `msg`. `lua.new()` loads `titan.browser` (`is_owner() == false`, no Tasks).
- **Runtime primitives (prefer over custom JS):**

| Primitive | Contract |
| --- | --- |
| `h:get(m)`/`set(m, v)`/`invoke(m, ...)`/`construct(...)`/`instance_of(c)`/`get_path`/`set_path`/`invoke_path(a, b, ...)`; `invoke_async`/`call_async`/`await_promise` | Denied unless the version-1 `create({ reflection })` manifest (`brands` by `ctor`/`prototype`/`target`/`nominal`, `binding*` policies) grants the member; `titan-dts-gen` emits it |
| `BrowserOptions()` + `:set_<kind>(k, v)`/`:set_opt_<kind>` → `Val.is_options(bag)` | Depth ≤ 2, ≤ 64 pairs, keys ≤ 256 bytes |
| `browser.sync_callback(fn)` → `Val.is_sync_callable(cb)` | JS may call `fn` synchronously; `fn` never yields/suspends; nesting ≤ 16; `cb:close()` explicitly |
| `listen_dom_events(target, {DomEventSpec}, on_event, on_error, cfg?)`, `listen_raf(on_frame, on_error?, signal?)`, `listen_resize(target, on_resize, on_error?, box?, signal?)` | Coalescing `BrowserRequest`s; target needs `domObserve` (+ `domPrevent`/`domExtract`); events arrive as `(type, timestamp, prevented, family fields...)` |
| `browser.HandleScope()` + `defer scope:close()` | LIFO owner: `acquire_*(factory)`, `track_handle/request/sync_callback/cleanup`, `detach_*`, `move_to` |
| `blob_from_bytes`, `image_data_from_rgba`, `typed_array_alloc(kind, n)`, `typed_array_write_*`, `webgl_buffer_sub_data*`, `webgl_tex_sub_image_2d*`, `*_owned_*` | Zero-copy sinks from strings/`owned` arrays; targets need `bufferWrite`; `create({ directBlobBorrow: true })` lets Blob sinks borrow non-shared memory |

```titan
local browser = import "browser"
local type Val = browser.BrowserValue

record CounterView
  local count: integer
  local const label: browser.BrowserHandle
  local const scope: browser.HandleScope
end

local function CounterView:on_click(...: Val): Val -- ("click", timestamp, ...)
  self.count = self.count + 1
  self.label:set("textContent", Val.is_string("Count: " .. self.count))
  return Val.is_nil()
end

local function on_error(...: Val): Val
  browser.failure_text(...[1], ...[2]); return Val.is_nil()
end

function CounterView.mount(button: browser.BrowserHandle, label: browser.BrowserHandle): CounterView
  const self = CounterView { count = 0, label = label, scope = browser.HandleScope() }
  self.scope:track_handle(label)
  self.scope:track_request(browser.listen_dom_events(button,
    { browser.DomEventSpec { type = "click" } }, self:on_click, on_error))
  return self
end

function CounterView:close() self.scope:close() end
```

## Lua interoperability and `titan.lua`

- **Lua→Titan:** `require "titan"` installs searcher once (preinstalled in Titan exes, `lua.new()`, `thread` workers); stdlib loads as `titan.*` (`require "titan.os"`). Modules are protected userdata (read-only fns, `Mod.Rec(...)` via `__call` if `new` public, dynamic writes on mutable vars; `const`/unknown/`local` raise). Lua calls are positional-only (`mod.f { a = 1 }` passes a table); void fns return 0 values; errors cross to `pcall`/`xpcall` w/ `require("titan").backtrace()`. No recursive scans. Maps = aliased tables; Arrays = userdata proxies keeping `{T}`/`const { T }` & holes (plain tables rejected; `table.*` works; `rawget`/`rawset`/`rawlen` fail); records expose public fields/methods (`local` raises); unions are opaque (`case` only in Titan); Interfaces are read-only wrappers (accept wrappers or records/unions w/ a compiled witness).
- **Dynamic loading (`import "lua"`):** Pass Lua fns to typed `function (...)` params when possible. `lua.load(chunk, name?, env?)`/`load_from_reader(reader, name?, env?)` compile binary-safe chunks into `function(...: value): (...: value)` (`env` sets `_ENV`, **not** a sandbox; `load_from_reader` never closes `reader`). `lua.dofile` (async Task) works natively & on browser (auto-links browser VFS). `lua.require(modname): value` shares `package.loaded`, searches preload → async `fs` `package.path` → `package.searchers[3..]` (non-yieldable), rejecting recursive/concurrent same-module loads.
- **Independent states (`lua.new()`):** Isolated globals/GC snapshotting zero-upvalue native C preload loaders (incl. initialized Titan modules). Pair w/ `defer state:close()` (idempotent; `detach()` transfers idle `foreign *lua_State`). Values cross via `transfer.TransferValue` w/ full `lua.Lua` parity: scalars, strings, protobuf nominals, custom hooks, snapshotted closures, top-level Arrays (`is_array`), & counted primitive `owned T[]` (`is_owned_foreign_array`); borrowed `is_pointer`/`is_lua_state`/`is_function` need caller liveness; `owned *T`, non-primitive `owned T[]`, Maps, Interfaces, & packet-attached `thread.Sender`/`Receiver` are rejected (use `titan-thread`/`async.Receiver`). Native adds `run_async`/`run_async_from_loader` on libuv worker pool (1 active call/handle; cancel waits for worker; two-phase `async.Receiver` bootstrap must drain all `async.send` calls before remote close). Browser omits only `Lua:run_async`/`run_async_from_loader`; `import "lua"` auto-links VFS (`dofile`, `package.path`, stock Lua `io.open`/`dofile`/`loadfile`/`os.remove`/`rename`/`tmpfile`/`tmpname`); `lua.new()` runs sync on owner thread (no browser Tasks; `os.clock` raises, `os.exit` delegates to linked `titan.os` only in an owner-state Task).

```titan
local io = import "io"
local lua = import "lua"
local transfer = import "transfer"

function main(_args: {string}): integer
  local fn = lua.load("local n = ...; return n * k", "=s", { ["k"] = 7 })
  local n: integer = fn(6)
  local st = lua.new(); defer st:close()
  local res = st:run("return string.upper(...)", "=u", transfer.TransferValue.is_string("ok:" .. n))
  case res when is_string(s) then io.print(s) else raise "bad result" end
  return 0
end
```

## Pre-delivery verification checklist

- [ ] Native C shims and `bindings.js` wrap raw primitives only; rendering, scene/UI, styling, and event policy live in `.titan`.
- [ ] Raw C handles live in `local` record fields (no `RawX`/ID registries) with `defer` cleanup (`gc.finalizable` only for sync release).
- [ ] C variadics cast `integer` args explicitly; C-mode ops cast to `integer` first; C callbacks use `[local] foreign function`.
- [ ] Browser ints cross as `BigInt` (`5n`) or `safe_int` Numbers; `BrowserError` calls `err:close()`; handles/requests/sync callbacks close via `defer` or `HandleScope`; upstream TS APIs go through `titan-dts-gen`.
- [ ] Runtime `lua_*` follows `references/runtime-lua-c-api.md`; browser Wasm imports follow `references/browser-wasm-c-imports.md`; native and `--target browser` examples compile cleanly.
