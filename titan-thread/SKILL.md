---
name: titan-thread
description: Use for Titan worker threads (titan.thread), bounded MPMC channels, thread.Group, and titan.transfer. Covers native OS & browser Worker parallelism, Sender/Receiver drain, Thread:task(), TransferValue, closure snapshots, custom hooks, & handoff; use titan-async for single-state Tasks/timers/async.channel/Receiver/uv, titan-ffi for lua.Lua.
---

# Titan threads and cross-state transfer

Covers `thread` (`import "thread"`, **native & `--target browser`, 52/52 members**; Lua `titan.thread`) and `transfer` (`import "transfer"`, native & browser; `async.TransferValue`). Pair with `titan-programmer`, `titan-async`, `titan-ffi`, `titan-tester`.

## Non-negotiable invariants

1. **Native OS & Browser Worker isolation:** Native uses OS threads (`uv_thread_t`, outside libuv's pool); browser uses fresh module Web Workers/Node `worker_threads` (no pooling) over growable `SharedArrayBuffer`+`Atomics.waitAsync` (COOP/COEP/CORP->`TITAN_BROWSER_CAPABILITY`; no `MessagePort` fallback; `0 B` JS unused). Each worker owns isolated Lua 5.5 state, GC, preloads, Titan path, & `async` Runtime. Never share GC objects or hold `uv.mutex_t` across yields (no `thread.Mutex`—use `thread.channel`).
2. **`TransferValue` & closures:** `<=127` chained records (128 levels). **Rejected directly:** top-level `{T}`/`{K: V}`, Interfaces/bound methods, Lua/upvalue-C closures, `local` nominals, `owned` C, non-nil Lua `Udata*`, cycles—**wrap Arrays in public `record`/`union`**. Cross-worker also rejects process-local values (`is_lua_state`/`is_function`/`is_pointer`/foreign ptrs) & browser `fs.File`/`sqlite3.Connection` non-destructively. Closures snapshot *before* hooks; dest gets **fresh mutable cells** & own globals.
3. **MPMC close/drain & cycles:** `thread.channel<|T|>(cap?)` (`cap=1`). **`Sender:close()`** closes all clones **keeping buffered items**; **`Receiver:close()`** closes all clones, **discards unread**, & wakes senders (`"channel is closed"`). Keep a reachable `Receiver` & `:close()` to break attachment cycles outside GC.
4. **Attachments vs handoff:** Discard (`discard_message`, `Receiver:close()`, full `try_send`, cancelled `send`, `async.Receiver` overwrite/close) frees **only** packet attachments (`Sender`/`Receiver`) in C—**never** runs `from_transfer_payload`. Manual handoffs detach on encode w/o rollback: adopt once or dispose; drain before closing receivers.
5. **Scope & finalizer-first hooks:** Endpoint attach/claim needs exact-top `encode_message`/`encode_cross_worker_message`/`decode_*` scope (`thread`, `async.Receiver`); standalone `TransferValue`/`protobuf`/`lua.Lua:run*` reject endpoints. Hooks are **sync, non-yielding**; decoders allocate inert wrapper (`native=nil`)+`gc.finalizable` *before* claiming.
6. **Retirement, `Group` vs `Thread`, `cancel`:** `Thread:status()`!=retirement; dropping unjoined handles only detaches. Retire via `join()`, terminal `Thread:task()`, or `Group:wait()` before freeing state/tests. `Group`=bounded pools/fail-fast; `spawn*`=typed `R`/`Thread:task()`. `Thread:cancel` cancels only worker's **root Task**—`defer`-cancel children.

## Concurrency primitives

| Primitive | Scope | Use when |
| --- | --- | --- |
| `async.channel<|T|>` | Same state | Zero-copy Task queues (`titan-async`) |
| `thread.channel<|T|>` | Cross-thread MPMC | Bounded pipelines, fan-out/in (native & browser) |
| `async.Receiver` | Cross-state *(native)* | Lossy wake (`handle()` borrowed; stop senders pre-`close()`) |
| `thread.Group` | Bounded pool | Fan-out (`limit`, `propagate_errors`) -> `{thread.Error}` |
| `thread.spawn*` | Standalone `Thread<|R|>` | Typed `R` or `task()` w/ `all_*`/`any_*`/`race_*` |
| `lua.Lua` | Independent state | Dynamic Lua (`titan-ffi`; `run*` rejects endpoints) |

## Bounded MPMC channels (`Sender<|T|>` & `Receiver<|T|>`)

- **Endpoints & GC:** `thread.channel<|T|>(cap?) -> (Sender<|T|>, Receiver<|T|>)` (`<=0` raises `"channel capacity must be positive"`). `clone()` bumps active count; send/spawn retains ref leaving handle valid. Last-`Sender` GC closes preserving buffer; last-`Receiver` GC closes discarding buffer w/o Lua/Runtime.
- **Send/Receive:** `send(msg)` serializes outside lock, raises `"channel is closed"` if closed, enqueues or suspends FIFO (wakes reserve no slot: retry); `try_send(msg): boolean` serializes first, raises if closed, returns `true` else discards->`false`. `receive(): T` raises `"channel is closed"` on closed+drained; `receive_result(): ReceiveResult<|T|>`->`message(v)`/`closed()`; `try_receive(): (boolean, T?)`->`(true, v)`/`(false, nil)`. `incoming()` yields `(true, msg)` then `(nil, nil)` (`for _, msg?` keeps `nil`; `for _, msg` forces non-nil).
- **Fan-in & state close:** `tx:close()` closes **all** clones—close reply `Sender` after `pool:wait()`; drain `res_rx` concurrently in `async.run` if replies exceed cap. `Receiver:close()` overrides `Sender:close()`. State close withdraws parked waits (`defer` runs in non-yielding finalizer; drain Tasks first if cleanup awaits).

## Standalone threads, `Thread:task()`, `Group` & browser runtime

- **`spawn`..`spawn_five` & status:** Snapshots `entry`+args sync pre-start. Worker loads `titan.thread`, runs `entry` as root Task in `async.loop()` (native keeps `long double`/x87); sibling Tasks/handles keep loop alive. Uncaught error/bad return records `failed(Error(err, traceback))` (unencodable->string) & calls `async.request_exit(0)`. `ThreadStatus<|R|>`: `running()`, `succeeded(v)`, `failed(err)`, `cancelled(reason)` + `:as_string()`, `:has_{finished,succeeded,failed,cancelled}()`. `Error`: `const error: value`, `const traceback: string`, `:raise()`.
- **`join()`, `cancel()`, observation:** `join()` needs a Task, awaits finish+retirement, caches `ThreadStatus<|R|>` w/o raising (native join error->`OperationError` `"thread.join"`, retryable). `cancel(reason?)` latches 1st host reason (`nil`/unencodable->`simple("cancelled")`; child sticky reason wins; pre-entry->`cancelled(reason)`). Unobserved failures log to `stderr` at GC (`status()` post-finish/`join()`/`task()`/`Group` observe); finalized handles raise `"thread handle was finalized"`.
- **`Thread:task(): async.Task<|R, value|>`:** Memoized proxy resolving `R`, rethrowing `Error:raise()`, forwarding cancel (`simple("cancelled")` if uncancelled body failed). Prearmed barrier publishes terminal status/listeners **only after** child cleanup+retirement; 1st cancel on unfinished proxy wins even during join. Join error escapes `async.loop()` as `OperationError` `"async.native_retirement.retire"` (retry next `async.loop()`); state close forwards cancel (`simple("async Runtime abandoned at Lua state close")`) w/o blocking join.
- **`thread.group(limit?, propagate_errors?)`:** `limit<=0` raises `"group limit must be positive"` (`nil`=unbounded); `propagate_errors` (default `false`) cancels group (`simple("group thread failed")`) on 1st error & makes queued/later `spawn*` no-ops. `spawn`..`spawn_three` queue FIFO at `limit` (cancelled waiters withdraw, passing slots). `cancel(reason?)` latches 1st reason; `wait(): {Error}` returns errors in completion order (proxy `stderr` visible). Pre-start error returns slot; post-start proxy/listener error keeps admitted `Thread`+slot for `wait()` retry.
- **Browser env & startup:** Needs `crossOriginIsolated` (`COOP: same-origin`+`COEP: require-corp`+`CORP: same-origin`, else `TITAN_BROWSER_CAPABILITY`); fresh module Worker per `spawn*` self-loads `.mjs` via `import.meta.url` (no `.worker.mjs`, CSP `worker-src 'self'`). Child gets ephemeral memory VFS, OPFS-free eager SQLite (if linked), raw byte `environ`, forwarded `stdout`/`stderr`, & `os.stdin`->`OperationError(ENOSYS)`. Custom Wasm imports need `create({ importsModule })` (else `"browser thread worker requires options.importsModule URL to load custom Wasm imports"`). Startup: sync (`new Worker` throws, IDs exhausted, child `postMessage` fails) raises `OperationError(EACCES, "browser thread worker failed to start", "thread.spawn")`; async pre-admission (Worker `error`, `boot_rejected` incl. `importsModule`, async CSP block) returns a `Thread` settling to `ThreadStatus.failed(Error)`. Test: `titan-browser-run --cross-origin-isolated`.
- **Browser failure domains (F1/F2):** *Per-thread (F1):* Titan `raise`/Wasm traps fail only that thread (`ThreadStatus.failed(Error)`+retirement). *SAB abandonment (F2):* Lock stall >`250 ms` default spin timeout (possible on benign OS pauses in short critical sections), abrupt post-start Worker exit, or `dispose({ force: true })` permanently poisons the SAB domain & terminates live Workers; waiters/ops wake or fail w/ `"thread: shared memory domain poisoned"` (no clean `join`/retirement proof; async `worker.terminate()` lets descheduled Workers transiently run instructions on abandoned SAB first).

## `TransferValue`, closures, custom hooks & handoff

- **Policy & dynamic:** Scalars (`-0.0`), NUL-safe strings, borrowed ptrs/C funcs (native/same-process only), public all-public `record`/`union`, hooked public records, Titan closures, `thread` endpoints (in scope). `from_value(v)` keeps policy; `from_closure_payload(mod, entry, data)` defers checks to `:to_value()`. `value`/erased fields carry scalars/strings/public nominals/Arrays (`TitanValue`; callables/Maps/Interfaces raise `protobuf: unsupported dynamic value`); packet decode loads declaring modules on demand, standalone `:to_value()` only root's.
- **Closures & hooks:** Top-level/local fns, lambdas, bound concrete methods, adapters transfer; captured `TransferValue` stays wrapped. Public records (incl. `local` fields) declare public `R:to_transfer_payload(): string` & `R.from_transfer_payload(payload: string): R` (incomplete/mismatched pairs raise, never protobuf fallback; use `strings.pack`/`unpack` or `protobuf.{serialize,deserialize}_fields`).
- **Manual handoff:** *`discard_transfer_payload(p): integer`* (live state, no Runtime/Task; consumes on error): `uv.tcp_t`/`pipe_t`, `net`/`ssl`/`websocket.Connection`, `http.Exchange`/`UpgradedStream`, `os.InputStream`/`OutputStream`. *Adopt+`:close()` (no discard):* `fs.File`, `os.InputOutputStream`, `sqlite3.Connection`. *Untransferable:* listeners, `fs.Watcher`, `os.Process`, browser captured pipes, split HTTP req/resp, SQLite stmts/cursors. Browser `fs.File`/`sqlite3.Connection` reject cross-worker non-destructively via `transfer.is_cross_worker_encode()`. Rules: (1) Encode detaches (unused stdio usable). (2) Adopt once. (3) Recover/dispose failed sends (keep `TransferValue` for `async.Receiver`). (4) Post-detach composite error disposes w/o rollback (`os.InputOutputStream` keeps 1st pipe). (5) Sync/no Task; UV adapters need active non-closing Runtime (`uv.tcp_t`/`pipe_t`: init loop on encode, active Runtime on decode).
- **Raw packets & cross-worker:** `decode_message(raw)`/`decode_cross_worker_message(raw)` (Titan-only): non-captured `foreign *void` local + `defer transfer.discard_message(raw)` (clears slot; never `ffi.free`; `copy_message`->`nil` w/ attachments). `encode_cross_worker_message` rejects process-local values & opens cross-worker scope (`is_cross_worker_encode()==true`) gated by `register_cross_worker_provider(can_attach?)`. `attach_resource` reserves before C-only `retain`->4B LE slot (`0..0xfffffffe`; `0xffffffff` invalid); `claim_resource` checks width/bounds/`expected_release`/unclaimed. Scope never inherits across Tasks/Coroutines; never hold `register_resource` decode `context` past return.

```titan
local async = import "async"
local strings = import "string"
local thread = import "thread"
local transfer = import "transfer"
record Job
  const nums: {integer}
  const reply: thread.Sender<|integer|>
end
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
  local jtx, jrx = thread.channel<|Job|>(2); local rtx, rrx = thread.channel<|integer|>(2)
  local col = async.run(function (): integer local s = 0; for _, v in rrx:incoming() do s = s + v end; return s end)
  local g = thread.group(2, true)
  for _ = 1, 2 do
    g:spawn_one(function (rx: thread.Receiver<|Job|>)
      for _, j in rx:incoming() do
        local s = 0; for i = 1, #j.nums do s = s + j.nums[i] end; j.reply:send(s)
      end
    end, jrx)
  end
  for i = 1, 5 do jtx:send(Job({ i, i * 10 }, rtx)) end
  jtx:close(); local errs = g:wait(); rtx:close()
  local tot = 0; case async.join(col) when succeeded(v) then tot = v else raise "col" end
  if #errs > 0 then errs[1]:raise() end
  local n, tok = 10, Tok("job", 1)
  local w = thread.spawn_one(function (t: Tok): string n = n + 5; return t.tag .. ":" .. n end, tok)
  n = 99; local out = ""
  case async.join(w:task()) when succeeded(r) then out = r else raise "fail" end
  local cp: Tok = transfer.TransferValue.from_value(tok):to_value()
  if tot ~= 165 or out ~= "job:15" or n ~= 99 or cp.tag ~= "job" then raise "bad" end
  return 0
end
```

## Pre-delivery checklist

- [ ] Browser `titan.thread`: COOP/COEP/CORP (`TITAN_BROWSER_CAPABILITY`), `importsModule`, `--cross-origin-isolated`, non-destructive refusal of `fs.File`/`sqlite3.Connection`.
- [ ] Wrap Arrays in public `record`/`union`; no top-level Arrays/Maps/Interfaces/`local` nominals/Lua closures/cycles.
- [ ] Close reply `Sender` after `pool:wait()`; drain fan-in concurrently; `Receiver:close()` breaks cycles; `msg?` in `incoming()`.
- [ ] Retire `Thread`s (`join()`/`task()`) & `Group:wait()` pre-free/exit; `defer`-cancel children; no `uv.mutex_t` across yields.
- [ ] Adopt/dispose handoffs once; sync/finalizer-first hooks; `defer transfer.discard_message(raw)` on `decode*_message`; pass `--test`.
