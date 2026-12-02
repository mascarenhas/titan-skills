---
name: titan-thread
description: Use for Titan worker threads (titan.thread), bounded MPMC channels, thread.Group, and titan.transfer. Covers native OS & browser Worker parallelism, Sender/Receiver drain, Thread:task(), TransferValue, closure snapshots, custom hooks, & handoff; use titan-async for single-state Tasks/timers/async.channel/Receiver/uv, titan-ffi for lua.Lua.
---

# Titan threads and cross-state transfer

Covers `thread` (`import "thread"`, **native & `--target browser`, 53/53 members**; Lua `titan.thread`) and `transfer` (`import "transfer"`, `async.TransferValue`). Pair with `titan-programmer`, `titan-async`, `titan-ffi`, `titan-tester`.

## Non-negotiable invariants

1. **OS & Browser Worker isolation:** Native uses OS threads (`uv_thread_t`, outside libuv pool); browser spawns fresh module Workers/Node `worker_threads` over growable `SharedArrayBuffer`+`Atomics.waitAsync` (COOP/COEP/CORP->`TITAN_BROWSER_CAPABILITY`; no `MessagePort` fallback; `0 B` JS unused). Workers own isolated Lua 5.5 state, GC, preloads, Titan path, & `async` Runtime. Never share GC objects or hold `uv.mutex_t` across yields (use `thread.channel`).
2. **`TransferValue` & closures:** `<=127` chained records (128 levels). **Direct transfer & capture:** scalars, strings, public nominals, hooked records, Titan closures, top-level Arrays (`is_array`, keeping holes/`const`/types/hooks), & counted primitive `owned T[]` (`is_owned_foreign_array`, 1–64b ints/`float`/`double`/typedefs). **Rejected:** Maps (`{K: V}`), Interfaces/bound Interface methods, Lua/upvalue-C closures, `local` nominals, `owned *T`, non-primitive `owned T[]`, non-nil Lua `Udata*`, cycles. Cross-worker also rejects process-local values (`is_lua_state`/`is_function`/`is_pointer`/foreign ptrs) & browser `fs.File`/`sqlite3.Connection` non-destructively. Closures snapshot *before* hooks; dest gets **fresh mutable cells** & own globals.
3. **MPMC close/drain & cycles:** `thread.channel<|T|>(cap?)` (`cap=1`). **`Sender:close()`** closes all clones **keeping buffered items**; **`Receiver:close()`** closes all clones, **discards unread**, & wakes senders (`"channel is closed"`). Keep a reachable `Receiver` & `:close()` to break attachment cycles outside GC.
4. **Attachments vs handoff:** Discard (`discard_message`, `Receiver:close()`, full `try_send`, cancelled `send`, `async.Receiver` overwrite/close) frees **only** packet attachments (`Sender`/`Receiver`) in C—**never** runs `from_transfer_payload`. Handoffs detach on encode w/o rollback: adopt once or dispose; drain pre-close.
5. **Scope & finalizer-first hooks:** Endpoint attach/claim needs exact-top `encode_message`/`encode_cross_worker_message`/`decode_*` scope (`thread`, `async.Receiver`); standalone `TransferValue`/`protobuf`/`lua.Lua:run*` reject endpoints (even inside `is_array`). Hooks are **sync, non-yielding**; decoders allocate inert wrapper (`native=nil`)+`gc.finalizable` *before* claiming.
6. **Retirement, `map`/`Group`/`Thread`, `cancel`:** `Thread:status()`!=retirement; dropping unjoined handles detaches. Retire via `join()`, terminal `Thread:task()`, `Group:wait()`, or `thread.map` pre-free/exit. Prefer `thread.map` for finite Array transforms; `Group`=custom pools/fail-fast; `spawn*`=typed `R`/`Thread:task()`. `Thread:cancel` cancels only worker's **root Task**—`defer`-cancel children.

## Concurrency primitives

| Primitive | Scope | Use when |
| --- | --- | --- |
| `async.channel<|T|>` | Same state | Zero-copy Task queues (`titan-async`) |
| `thread.channel<|T|>` | Cross-thread MPMC | Bounded pipelines/fan-in (native/browser) |
| `async.Receiver` | Cross-state *(native)* | Lossy wake (`handle()` borrowed; stop pre-`close()`) |
| `thread.map<|T, R|>` | Bounded map | Index-ordered Array transforms -> `{R}` |
| `thread.Group` | Bounded pool | Custom fan-out (`limit`, `propagate_errors`) -> `{Error}` |
| `thread.spawn*` | Standalone `Thread<|R|>` | Typed `R` or `task()` (`all_*`/`any_*`/`race_*`) |
| `lua.Lua` | Independent state | Dynamic Lua (`titan-ffi`; no endpoints) |

## Bounded MPMC channels (`Sender<|T|>` & `Receiver<|T|>`)

- **Endpoints & GC:** `thread.channel<|T|>(cap?) -> (Sender<|T|>, Receiver<|T|>)` (`<=0` raises `"channel capacity must be positive"`). `clone()` bumps refcount; send/spawn retains ref. Last-`Sender` GC closes keeping buffer; last-`Receiver` GC closes discarding buffer w/o Lua/Runtime.
- **Send/Receive:** `send(msg)` serializes outside lock, raises `"channel is closed"` if closed, enqueues/suspends FIFO (wakes retry); `try_send(msg): boolean` serializes 1st, raises if closed, else discards->`false`. `receive(): T` raises `"channel is closed"` closed+drained; `receive_result(): ReceiveResult<|T|>`->`message(v)`/`closed()`; `try_receive(): (boolean, T?)`->`(true, v)`/`(false, nil)`. `incoming()` yields `(true, msg)` then `(nil, nil)` (`for _, msg?` keeps `nil`; `for _, msg` forces non-nil).
- **Fan-in & state close:** `tx:close()` closes **all** clones—close reply `Sender` after `pool:wait()`. Cap-1 deadlock-free `Group` recipe: `doc/language/standard-library-thread.md#deadlock-free-manual-fan-in-with-channels`. `Receiver:close()` overrides `Sender:close()`. State close withdraws parked waits (`defer` runs in non-yielding finalizer; drain Tasks if cleanup awaits).

## Standalone threads, `Thread:task()`, `Group`, `thread.map` & browser

- **`spawn`..`spawn_five` & status:** Snapshots `entry`+args sync pre-start. Worker loads `titan.thread`, runs `entry` as root Task in `async.loop()` (native keeps `long double`/x87); sibling Tasks/handles keep loop alive. Uncaught error/bad return -> `failed(Error(err, traceback))` (unencodable->string) & `async.request_exit(0)`. `ThreadStatus<|R|>`: `running()`, `succeeded(v)`, `failed(err)`, `cancelled(reason)` + `:as_string()`, `:has_{finished,succeeded,failed,cancelled}()`. `Error`: `const error: value`, `const traceback: string`, `:raise()`.
- **`join()`, `cancel()`, observation:** `join()` (Task-only) awaits finish+retirement, caches `ThreadStatus<|R|>` w/o raising (native join error->`OperationError` `"thread.join"`, retryable). `cancel(reason?)` latches 1st reason (`nil`/unencodable->`simple("cancelled")`; child sticky wins; pre-entry->`cancelled(reason)`). Unobserved failures log to `stderr` at GC (`status()` post-finish/`join()`/`task()`/`Group` observe); finalized handles raise `"thread handle was finalized"`.
- **`Thread:task(): async.Task<|R, value|>`:** Memoized proxy resolving `R`, rethrowing `Error:raise()`, forwarding cancel (`simple("cancelled")` if uncancelled body failed). Prearmed barrier publishes terminal status/listeners **only after** child cleanup+retirement; 1st cancel on unfinished proxy wins during join. Join error escapes `async.loop()` (`OperationError` `"async.native_retirement.retire"`, retry next `async.loop()`); state close forwards cancel (`simple("async Runtime abandoned at Lua state close")`) w/o blocking join.
- **`thread.group(limit?, propagate_errors?)`:** `limit<=0` raises `"group limit must be positive"` (`nil`=unbounded); `propagate_errors` (default `false`) cancels group (`simple("group thread failed")`) on 1st error & makes queued/later `spawn*` no-ops. `spawn`..`spawn_three` queue FIFO at `limit` (cancelled waiters pass slots). `cancel(reason?)` latches 1st reason; `wait(): {Error}` returns errors in completion order. Pre-start error returns slot; post-start proxy/listener error keeps admitted `Thread`+slot for `wait()` retry.
- **`thread.map<|T, R|>(limit, items: const? {T}, worker: function (T): (R)): {R}`:** Task-only (`limit<1` raises `"thread.map limit must be positive"`). Snapshots `1..#items` sync pre-yield; empty/all-hole -> `{}` w/o spawning. Spawns `<= min(limit, present)` workers over bounded channels; keeps indices, interior `nil` holes, & `nil` returns (trailing `nil`s trim `#result`). On error/cancel/transfer failure, aborts, retires all started workers pre-unwind, raises 1st cause (caller `CancellationReason` wins; short exit->`"thread.map did not complete all items"`). Browser parity.
- **Browser env & failure domains:** Needs `crossOriginIsolated`; module Worker loads `.mjs` via `import.meta.url` (no `.worker.mjs`, CSP `worker-src 'self'`). Child gets ephemeral memory VFS, SQLite if linked, raw byte `environ`, forwarded `stdout`/`stderr`, & `os.stdin`->`OperationError(ENOSYS)`. Custom Wasm imports need `create({ importsModule })` (else `"browser thread worker requires options.importsModule URL to load custom Wasm imports"`). Startup: sync error raises `OperationError(EACCES, "browser thread worker failed to start", "thread.spawn")`; async pre-admission (Worker `error`, `boot_rejected` incl. `importsModule`, async CSP block) -> `ThreadStatus.failed(Error)`. Test: `titan-browser-run --cross-origin-isolated`. *Per-thread:* `raise`/Wasm traps fail only that thread. *SAB poison:* Lock stall >`250 ms` (possible on benign OS pauses), abrupt post-start exit, or `dispose({ force: true })` poisons SAB & terminates Workers->`"thread: shared memory domain poisoned"` (no clean `join`/retirement proof).

## `TransferValue`, closures, custom hooks & handoff

- **Policy, load vs claim:** `from_value(v)` keeps policy (`from_closure_payload(mod, entry, data)` defers checks to `:to_value()`). `value`/erased fields carry scalars/strings/public nominals/Arrays/primitive `owned T[]` (`TitanValue`; callables/Maps/Interfaces raise `protobuf: unsupported dynamic value`). **Load vs claim:** packet decode loads declaring modules on demand & grants scoped claim authority; flat `from_value`/`:to_value()` grants **no** claim authority (endpoints fail even in `is_array`), though `is_array`/`is_owned_foreign_array` still load contained nominal/typedef modules on demand (standalone `is_record`/`is_union`/`is_closure` load only root's).
- **Closures & hooks:** Top-level/local fns, lambdas, bound concrete methods, adapters transfer; captured `TransferValue` stays wrapped. Public records (incl. `local` fields) declare public `R:to_transfer_payload(): string` & `R.from_transfer_payload(payload: string): R` (incomplete/mismatched raise, never protobuf fallback; use `strings.pack`/`unpack` or `protobuf.{serialize,deserialize}_fields`).
- **Manual handoff:** *`discard_transfer_payload(p): integer`* (live state, no Runtime/Task; consumes on error): `uv.tcp_t`/`pipe_t`, `net`/`ssl`/`websocket.Connection`, `http.Exchange`/`UpgradedStream`, `os.InputStream`/`OutputStream`. *Adopt+`:close()` (no discard):* `fs.File`, `os.InputOutputStream`, `sqlite3.Connection`. *Untransferable:* listeners, `fs.Watcher`, `os.Process`, browser captured pipes, split HTTP req/resp, SQLite stmts/cursors. Browser `fs.File`/`sqlite3.Connection` reject cross-worker (`is_cross_worker_encode()`). Rules: (1) Encode detaches (unused stdio usable). (2) Adopt once. (3) Recover/dispose failed sends (keep `TransferValue` for `async.Receiver`). (4) Post-detach error disposes w/o rollback (`os.InputOutputStream` keeps 1st pipe). (5) Sync/no Task; UV adapters need active Runtime (`uv.tcp_t`/`pipe_t`: init loop on encode, active Runtime on decode).
- **Raw packets & cross-worker:** `decode_message(raw)`/`decode_cross_worker_message(raw)` (Titan-only): non-captured `foreign *void` local + `defer transfer.discard_message(raw)` (clears slot; never `ffi.free`; `copy_message`->`nil` w/ attachments). `encode_cross_worker_message` rejects process-local values (incl. in Arrays) & opens cross-worker scope (`is_cross_worker_encode()==true`) gated by `register_cross_worker_provider(can_attach?)`. `attach_resource` reserves pre-C-`retain`->4B LE slot (`0..0xfffffffe`; `0xffffffff` invalid); `claim_resource` checks width/bounds/`expected_release`/unclaimed. Scope never inherits across Tasks/Coroutines; never hold `register_resource` decode `context` past return.

```titan
local async = import "async"
local strings = import "string"
local thread = import "thread"
local transfer = import "transfer"
record Tok
  local const tag: string
  local const seq: integer
end
function Tok.new(t: string, s: integer): Tok return { tag = t, seq = s } end
function Tok:to_transfer_payload(): string return strings.pack("<i8s4", self.seq, self.tag) end
function Tok.from_transfer_payload(p: string): Tok
  local s: integer, t: string = strings.unpack("<i8s4", p); return Tok(t, s)
end
function main(_: {string}): integer
  const sq = thread.map(2, { 1, 2, 3, 4 }, function (x: integer): integer return x * x end)
  local tx, rx = thread.channel<|{integer}|>(2); local g = thread.group(2, true)
  g:spawn_one(function (r: thread.Receiver<|{integer}|>) for _, _ in r:incoming() do end end, rx)
  tx:send({ 1, 2 }); tx:close(); local errs = g:wait(); if #errs > 0 then errs[1]:raise() end
  local n, tok = 10, Tok("job", 1)
  local w = thread.spawn_one(function (t: Tok): string n = n + 5; return t.tag .. ":" .. n end, tok)
  n = 99; local out = ""; case async.join(w:task()) when succeeded(r) then out = r else raise "fail" end
  local a: {integer} = transfer.TransferValue.from_value({ 2, 4 }):to_value()
  if sq[4] ~= 16 or out ~= "job:15" or n ~= 99 or a[2] ~= 4 then raise "bad" end
  return 0
end
```

## Pre-delivery checklist

- [ ] Browser `titan.thread`: `crossOriginIsolated` (`TITAN_BROWSER_CAPABILITY`), `importsModule`, `--cross-origin-isolated`, non-destructive `fs.File`/`sqlite3.Connection` refusal.
- [ ] Top-level Arrays (`is_array`) & primitive `owned T[]` transfer directly; no Maps/Interfaces/`local` nominals/`owned *T`/non-primitive `owned T[]`/Lua closures/cycles.
- [ ] Prefer `thread.map` for finite Arrays; close reply `Sender` after `pool:wait()`; drain fan-in concurrently; `Receiver:close()` breaks cycles; `msg?` in `incoming()`.
- [ ] Retire `Thread`s (`join()`/`task()`) & `Group:wait()` pre-free/exit; `defer`-cancel children; no `uv.mutex_t` across yields.
- [ ] Adopt/dispose handoffs once; sync/finalizer-first hooks; `defer transfer.discard_message(raw)` on `decode*_message`; `--test`.
