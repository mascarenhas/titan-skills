---
name: titan-stdlib
description: Use for Titan stdlib (string, math, iteration, io, path, fs, os, gc): text, files, I/O, paths, OS, GC. Covers regex/pack/writer, random/numerals, ipairs/pairs, Reader/Writer/lines, watchers, spawn/popen/signals/clocks, weak Maps & finalizers; use titan-programmer for syntax, titan-async for Tasks/timers/uv, titan-networking for net/http, titan-json/protobuf/sqlite3 for data.
---

# Titan everyday standard library

Covers `string`, `math`, `iteration`, `io`, `path`, `fs`, `os`, `gc`. Pair with `titan-programmer` for syntax/types/`T?`/`defer`/`raise`.
Peers: `titan-async` (`async`/`timer`/`coroutine`/`uv`), `titan-thread`, `titan-networking`, `titan-websocket`, `titan-pegs`, `titan-json`, `titan-protobuf`, `titan-sqlite3`, `titan-reflect`, `titan-ffi`, `titan-tester`.

## Non-negotiable invariants

1. **Short imports:** Import `"string"` (`strings`), `"math"`, `"iteration"`, `"io"`, `"path"`, `"fs"`, `"os"`, `"gc"` (Lua: `require "titan.<name>"`; `_G`/string metatables untouched).
2. **Linear strings:** `strings.writer()` (never `string.Writer`/`StringWriter.new()`) + `:write()` + `:drain()`—never loop `..` or chunk arrays.
3. **Hole-safe iteration:** `iteration.ipairs(arr)` visits `1..#arr` across `nil` holes (`for i, v?`); mutable `{T}` only—numeric `for i=1,#xs` for `const`/`const?` Arrays.
4. **Structural `io` & owned `io.lines`:** `io.Reader`/`Writer`/`Closer` match structurally; `close()` idempotent, closed readers return `nil`, raw reads: `for c in src:read do`. `io.lines(r)` owns closing `r`—never read/close separately.
5. **Async Tasks & `defer :close()`:** `fs` (except sync path/transfer), `os` streams/`spawn`/`popen`/`wait_signal`/`exit`, & async `io` need a Task (`main` auto-bootstraps; Lua: `async.run`+`loop`). `defer :close()`/`w:clear()` immediately: `os.exit`/Runtime close never close `fs.File` or kill/reap children.
6. **Sync `gc.finalizable`:** Tables/full userdata owning external OS/C handles only—never GC data or yielding ops (`fs.File:close()`): yields/`gc.*` raise; errors warn. Shared `__gc`: use param, no capture, sync/idempotent, prefer `finalizable<|value|>`.
7. **`os.spawn` vs `os.popen` & browser:** `os.spawn` (native & browser) for direct argv/split `stdout`/`stderr`/inherited streams; `os.popen` (native) for merged shell cmds; drain pipes concurrently w/ `stdin`/`wait()`. Browser: `fs` (27/35, no `Watcher`), `os` (52/67, no `popen`/signals/`clock`/host-ID), POSIX `/` `path`, `string.pack` `l`/`L`/`T`=4B (`wasm32`).
8. **Pure lexical `path`:** Sync byte-string ops (Go `filepath`-style); never touches disk/symlinks (`fs.realpath`). `path.separator` is `string?` (non-`nil` after init, auto-unwraps).

## Lua-to-Titan delta

| Lua habit | Titan idiom | Key delta |
| --- | --- | --- |
| `import "titan.string"` | `local strings = import "string"` | Short imports; Lua uses `titan.*`. |
| Loop `s = s .. x` | `strings.writer()` + `:drain()` | Linear join; `drain()` resets. |
| `string.find` / `%1` | `strings.find` / `compile_regex` | Literal `find`; `gsub` passes whole match, verbatim. |
| Global `pairs`/`ipairs` | `iteration.pairs`/`ipairs` | No globals; `ipairs` crosses holes (`v?`); `const`: numeric `for`. |
| `math.abs` / `random(6)` | Float ops; `v is integer`; `random(6) as integer` | Float returns; no `math.type`; `random`->`value`. |
| `format("%d","7")` / `"inf"` | `format("%d",7)` / `math.tonumber` | Reject numeric strings in `format`/`pack`, `nan`/`inf` in `tonumber`. |
| `os.clock()` / `io.open` | `os.time()` / `fs.open` + `defer :close()` | `clock()` is CPU (native); files in async `fs`. |
| `setmetatable(__mode/__gc)` | `gc.weak`/`ephemeron`/`finalizable` | Raw metatable update+mark; sync finalizers only. |

## `string`, `io` & `path` — Bytes, regex, streams & lexical paths

- **Bytes & 200-cap (`string`):** 1-based bytes, C locale (`lower`/`upper`; `"C"` ASCII), NUL safe except modified `%s`/`z`. Cap **200** on variadic/flex lists (`byte`, `char`, `format`, `pack`, regex groups; `unpack` <=199 + next-pos).
- **Byte quirks:** `byte(s, first?, last?)` defaults `last` to raw `first` before clamp (`byte("abc", 0)`->0). `find` literal (empty `needle`->`last==first-1`). `tostring(v)` honors `__tostring`, ignores `_G.tostring`, 1 `value` (`tostring()`->`"nil"`).
- **Format & pack:** Dynamic `value` args need `as integer`/`float`/`string` (`c[n]`/`s[n]`/`z`)—integral floats ok, numeric strings rejected. `%q`: integral floats->int, fractional->hex float; unmodified `%s` keeps NUL, modified rejects; Windows rejects flags/width/prec on `%a`/`%A`. `packsize` rejects `s[n]`/`z`. `unpack(fmt, data, init?)` returns `(value, ...: value)` w/ next-pos last (`init==#data+1` ok; `>` raises). `wasm32`: `l`/`L`/`T`=4B, `j`/`J`=8B LE.
- **Regex (`compile_regex`, weak-cached):** ASCII classes (`\s` excludes `\f`), `\<`/`\>`, outer-only `^`/`$` anchoring whole alternation (`^a|b$` anchors both), left-biased `a|ab`, greedy backtracking, `\1`..`\9`. Rejects `\v`, `\b`, hex/octal, multi-digit backrefs, nullable unbounded repeats (`*`,`+`,`{n,}`). Limits: 200 groups, 512 depth, stack via `peg.set_max_stack`. Use `gmatch` (`RegexMatch`) if group 1 optional (`matches` yields `values()`, so `nil` group 1 ends `for`). `split(s, nil)` yields bytes; regex delim keeps empty fields. `gsub` passes `whole()` only, inserting return verbatim.
- **In-memory streams:** `strings.reader(s)`/`strings.writer()` (never `string.Writer`/`StringWriter.new()`); `StringReader`/`StringWriter` satisfy `io.ReaderCloser`/`WriterCloser` sync w/o importing `io` (`read_until` raises on empty `delim` w/ unread bytes, returns unterminated tail once before `nil`; `StringReader:close()` drops unread; `StringWriter:close()` no-op).
- **`io` contracts & helpers:** 7 type-only Interfaces (`Reader`, `Writer`, `Closer`, `ReaderWriter`, `ReaderCloser`, `WriterCloser`, `ReaderWriterCloser`; absent on Lua `titan.io`). `fs.File` uses adjusted dispatch; `os.InputStream`/`OutputStream` follow caller direction (`proc.stdin`=`OutputStream`). Windows libuv caps single file-read/stream-write at `2^32-1` B. `io.print(...: value)` converts L->R via `string.tostring`, joins `"\t"`, appends `"\n"`, writes `os.stdout`. `io.lines(rc: ReaderCloser)` calls `read_until("\n", true)` (never `read()`), yields `""` for empty lines; creating tuple neither reads nor closes.
- **Lexical `path`:** POSIX `/` on Linux/macOS/Browser (`volume`=`""`, `to_slash`/`from_slash` no-ops); Windows takes `/` & `\`, emits `\`, knows `C:`, UNC `\\srv\share`, device `\\.\`/`\\?\`/`\??\`. `normalize("")`->`"."`; `join()`->`""`; `join("w","/o")`->`"w/o"`; `split(p)` raw (`dir..file==p`), `dirname` normalized; `extension` keeps `.` (`".profile"`, `"a.tar.gz"`->`".gz"`). Windows: `is_absolute` needs volume+root (`\w`/`C:w` false); `join("C:","w")`->`"C:w"` (`"C:\\"` for root).

```titan
local io = import "io"
local path = import "path"
local strings = import "string"
local tag_re = strings.compile_regex([[(\w+)(?::(\d+))?]])
local function copy_all(s: io.Reader, d: io.Writer): integer
  local n = 0; for c in s:read do d:write(c); n = n + #c end; return n
end
function main(_: {string}): integer
  local v, l, p = strings.unpack(">BH", strings.pack(">BH", 2, 1024))
  if (v as integer) ~= 2 or (l as integer) ~= 1024 or (p as integer) ~= 4 then raise "pack" end
  local out = strings.writer(); defer out:close()
  for m in tag_re:gmatch("api:8080 health") do
    local pt? = m:group(2); out:write(strings.format("%s=%s\n", m:group(1) or "", pt or "-"))
  end
  local s, h = strings.gsub(out:drain(), [[\d+]], function (d) return strings.rep("#", #d) end)
  local n = copy_all(strings.reader(s), out); local ln = 0
  for _ in io.lines(strings.reader(out:drain())) do ln = ln + 1 end
  local d, f = path.split("a//b.txt")
  if h ~= 1 or n ~= #s or ln ~= 2 or d .. f ~= "a//b.txt"
     or path.extension(path.normalize("a//b/../c.tar.gz")) ~= ".gz"
     or path.to_slash(path.join("w", "/o", "x.o")) ~= "w/o/x.o" then raise "io" end
  return 0
end
```

## `math` & `iteration` — Typed numerics, RNG & hole-safe loops

- **Numerics (`math`):** `pi`, `huge`, `const maxinteger` (`2^63-1`), `const mininteger` (`-2^63`). Float ops (`abs`, `ceil`, `floor`, `fmod`, `modf`, `min`, `max`, trig, `exp`, `sqrt`, `log`/`log2`/`log10`) return `float` (`log(x,b)`=`ln(x)/ln(b)`—prefer `log2`/`log10`). `ldexp` exp fits C `int`; `min`/`max` skip `<` metamethods; `ult(a,b)` compares 64b unsigned (`ult(0,-1)==true`).
- **RNG:** xoshiro256** (non-crypto, per-state). `random(l?, u?): value`: `()`->`float` `[0,1)`, `(0)`->64b `integer`, `(u)`->`[1,u]`, `(l,u)`->`[l,u]` (`as float`/`as integer`; rejects `l>u` or `u` w/o `l`). `randomseed(s1?, s2?)` returns both ints (`s2`=0; `s2` w/o `s1` raises).
- **Numerals:** `tonumber(v, base?)` w/o base keeps int/float, checks full bytes (no NUL/trailing/`"nan"`/`"inf"`), locale-independent `.`, dec overflow->`float`, hex wraps mod `2^64`; w/ `base` (`2..36`), raises on non-`string` `v`/bad `base`, bad digits->`nil`, wraps mod `2^64`. `tointeger(v)` takes int, exact integral float, or matching string, else `nil`.
- **Iteration:** `next<|K,V|>(m, k?)` is O(1) empty test; absent non-`nil` key raises `invalid key to 'next'`; insert mid-loop unspecified (update/delete current safe); `K` non-`nil`/non-option. `pairs` stops only on `nil` (visits `false` keys). Erased generics check element types on typed reads.

```titan
local iteration = import "iteration"
local math = import "math"
local function count_c(xs: const? { string }): integer
  local n = 0; for i = 1, #xs do local x? = xs[i]; if x ~= nil then n = n + 1 end end; return n
end
function main(_: {string}): integer
  local p? = math.tonumber(" 42 "); math.randomseed(7); local d = math.random(6) as integer
  if p == nil or (p as integer) ~= 42 or math.tointeger("3.0") ~= 3
     or d < 1 or d > 6 or not math.ult(0, -1) then raise "math" end
  local xs: {string} = { "a", "b", "c" }; xs[2] = nil; local h = 0
  for _, x? in iteration.ipairs(xs) do if x == nil then h = h + 1 end end
  local fl: {boolean: integer} = { [false] = 10, [true] = 5 }; local s = 0
  for _, v in iteration.pairs(fl) do s = s + v end
  if h ~= 1 or count_c(xs) ~= 2 or s ~= 15 or iteration.next(fl, nil) == nil then raise "it" end
  return 0
end
```

## `fs` & `os` — Async files, watchers, processes & browser subset
- **`fs` files & `async.OperationError` (Native & Browser):** Sync: `tmpdir`/`homedir`/`pwd`/`chdir`/transfer. Errors raise `async.OperationError` (`code`/`name`/`message`/`operation`; no `..`, use `err.message`), except `stat`/`lstat` (`nil` on `ENOENT`; dangling symlink: `stat`->`nil`, `lstat`->`"symlink"`) & `WatcherEvent.error`. `open(p, mode)`: `r`/`w`/`a`/`r+`/`w+`/`a+` (+`b`, binary, `0666`&~umask, no NUL). `read(max?)` (64 KiB, drains `read_until` excess, EOF non-sticky); `write` loops short writes; `flush`=`fsync`; `close` idempotent; `read_file` ignores `stat.size`.
- **`fs` metadata, browser VFS & transfer:** `Stat.(device,inode)` opaque signed ints; `list` omits `.`/`..`; `tmpname()` creates+closes empty file (`unlink` it); `chdir` process/instance-wide (`defer` restore). Browser `fs` (27/35, no `Watcher`) auto-links VFS (ephemeral `/`,`/tmp`,`/home` or `create({ vfs })` OPFS, shared w/ C/Lua/`sqlite3`; durable `flush`/writable `close`/`write_file`/`tmpname`/dir ops await worker). State close sync-retires `File`s; `File:{to,from}_transfer_payload` move idle fds sync (no `discard`; adopt & close; `titan-thread`). Browser tags payloads w/ 64-bit random `vfs_nonce` (`"File transfer payload belongs to another browser instance"`) & rejects cross-worker transfer non-destructively (`"cannot transfer a browser File across threads"`).
- **`fs.Watcher` (Native):** Bound to Runtime (raises after stop). `watch(p)` canonicalizes via `realpath` (idempotent; dirs watch immediate children; macOS FSEvents async). Single `poll()` waiter (`{}` unwatched; cancel detaches; after `stop`/`clear` removes last watch, let `poll()` return first). `union WatcherEvent`: `created`/`deleted`/`modified(value: string)`, **`error(value: async.OperationError)`** (part `value`, not `message`; use `err.message`); canonical abs paths; OS may coalesce/dup/omit.
- **`os` time/env/host:** Sync: `clock` (CPU, native), `difftime`, `cwd`, `homedir`, `tmpdir`, native `hostname`/`exepath` (compiled Titan)/`pid`/`ppid`; native process-global C state (no OS-thread races): `setlocale`, `date`, `time`, `getenv`/`setenv`/`unsetenv` (`""` vs `nil`, no NUL), `chdir`. `date(fmt?, ts?)`->`value` (`"*t"`/`"!*t"`->`os.Date` `wday` 1..7, `yday` 1+, `isdst: boolean?`; else `string`; `"!"`=UTC). `time { year, month, day, ... }` needs all 3 if given (`hour`=12).
- **`os` signals & exit:** `wait_signal` (native, one-shot): `"hup"|"int"|"quit"|"term"|"usr1"|"usr2"` (Windows omits `usr1`/`usr2`; `"kill"` rejected). `os.exit(code?)` starts graceful Runtime shutdown (1st code wins, runs `defer`s, sticky cancel on caller; browser raises outside Task).
- **`os` processes (`spawn` Native & Browser; `popen` native):** `spawn(file, args, ...opts)` captures 3 pipes; opts L->R (`with_stdin`/`stdout`/`stderr`, `with_parent_*`->`nil`, `with_merged_output` shares 1 `InputStream`, `with_env(k,v)`). `wait()` single-waiter, caches `ExitStatus`; cancel won't kill child; `kill(sig)` takes `"kill"`, raises if exited (`is_running()`). `popen(cmd)` runs `/bin/sh -c`/`cmd.exe /d /s /c` (`InputOutputStream`, all 7 `io` Interfaces); `close()` closes stdin, sends `"term"`, waits, closes out.
- **`os` stdio & transfer:** `os.stdin`/`stdout`/`stderr` mutable lazy per-Runtime vars (no-op `close()`); backings `"tty"`, `"pipe"` (`TITAN_STDIO_PIPE_FDS=0,1,2`), `"file"`, Unix `"tcp"` (`OutputStream:shutdown()`=`SHUT_WR`, `ENOTSUP` elsewhere; close `proc.stdin` for EOF). Native `InputStream`/`OutputStream` have `{to,from,discard}_transfer_payload`; `InputOutputStream` omits `discard`, dest `wait()` raises, Windows live shell pipes fail (`EBUSY`).
- **Browser `os` (52/67; 15 absent):** Present: `Date`, `date`, `time`, `difftime`, `setlocale` (C/UTF-8; JS host TZ, `TZ` ignored), instance `getenv`/`setenv`/`unsetenv` (`create({ env })`), `cwd`/`chdir` (auto-link VFS; unlinked `cwd()`->`"/"`, `spawn` also falls back `"/"` on `ENOSYS`), `homedir` (`HOME` or `"/home"`), `tmpdir` (`TMPDIR`/`TMP`/`TEMP`/`TEMPDIR` or `"/tmp"`), Task `exit`, parent `stdin`/`stdout`/`stderr` (no `stdin`/undeclared `kind`->`ENOSYS`; undeclared `is_tty()`=`false`; `shutdown()` `"tcp"`-only), & Web Worker `spawn`/`Process`/`ExitStatus`(`.new`)/`SpawnConfig`/`SpawnOption`/`with_*` via `create({ processes })` (no COOP/COEP or SAB; strict UTF-8 BOM-preserved & no-NUL `EINVAL`; unregistered->`ENOENT`; safe-int exit code, `-0`->`0`, non-safe->`1`; coop `onSignal`/`AbortSignal` vs hard `kill("kill")` `worker.terminate()`; captured pipes `kind()=="pipe"`, `is_tty()==false`, `shutdown()`->`ENOTSUP`, reject `to_transfer_payload()`). Absent (15): `clock`, `hostname`, `exepath`, `pid`, `ppid`, `wait_signal`, `popen`, `InputOutputStream` (+7 methods).

```titan
local async = import "async"
local fs = import "fs"
local os = import "os"
local strings = import "string"
local function drain(s: os.InputStream): string
  local o = strings.writer(); defer o:close(); for c in s:read do o:write(c) end; return o:drain()
end
function run_cmd(prog: string, args: {string}): (integer, string, string)
  local p = os.spawn(prog, args, os.with_parent_stdin, os.with_env("LC_ALL", "C"))
  local so, se = p.stdout, p.stderr; defer so:close(); defer se:close()
  local o, e = async.all_two(async.run(function (): string return drain(so) end),
                             async.run(function (): string return drain(se) end))
  return p:wait().code, o, e
end
function main(_: {string}): integer
  local tmp = fs.tmpname(); defer fs.unlink(tmp)
  local f = fs.open(tmp, "w"); defer f:close(); f:write("hello\n"); f:flush(); f:close()
  local i? = fs.stat(tmp); local ev = os.date("!*t", 0)
  if i == nil or i.kind ~= "file" or i.size ~= 6 or not (ev is os.Date) then raise "fs" end
  local ep: os.Date = ev
  local t1, t2 = os.time { year = 2026, month = 7, day = 31 }, os.time { year = 2026, month = 7, day = 31, hour = 13 }
  if ep.year ~= 1970 or os.difftime(t2, t1) ~= 3600.0 then raise "cal" end
  return 0
end
```

## `gc` — Weak Maps, finalizers & collector control

- **Weak Maps:** `gc.weak(m)` (`__mode="v"`) & `gc.ephemeron(m)` (`__mode="k"`) take `{value: value}`, mutating `__mode` in place (shared-metatable peers see it); collectables only (no weak number/string keys).
- **Finalizers (`gc.finalizable<|T|>(v, f)`):** Table/full userdata only (record/union/Interface/Array/owned foreign); `nil`/scalars/funcs/threads/light userdata raise. Reinstalling metatable marks `v` & replaces `__gc` for marked peers. In finalizers/abandoned-coroutine `defer`, `gc.*` raises `garbage collector operation is unavailable`, `coroutine.is_yieldable()`=`false`, state close ignores new `finalizable`. Non-`function(value)` callbacks wrap per call.
- **Collector:** `pause()` (`defer gc.resume()`), `resume()`, `paused()`, `collect()`, `step(size?)` (>=0, default `0`), `incremental()`/`generational()` (true if already in mode), `count()` (bytes `integer`). Tuning (`0..100000`, omit to query, returns prior setting): `minormul`, `majorminor`, `minormajor`, `pause_percent`, `stepmul`, `stepsize`.

```titan
local gc = import "gc"
local rel = 0
record Slot
  local const id: integer
  local closed: boolean
end
function Slot:close() if self.closed then return end; self.closed = true; rel = rel + 1 end
local function fin(raw: value) local s: Slot = raw; s:close() end
function open_slot(id: integer): Slot
  local s = Slot(id, false); gc.finalizable<|value|>(s, fin); return s
end
local function tmp(c: {string: Slot}) c["t"] = open_slot(2) end
function main(_: {string}): integer
  local c: {string: Slot} = {}; gc.weak(c)
  local k = open_slot(1); defer k:close(); c["k"] = k
  tmp(c); gc.collect(); gc.collect()
  if c["t"] ~= nil or c["k"] == nil or rel ~= 1 then raise "gc" end
  k:close(); if rel ~= 2 then raise "close" end
  return 0
end
```

## Pre-delivery verification checklist

- [ ] Short imports (`local strings = import "string"`); multi-piece strings: `strings.writer()` (never `string.Writer`/`StringWriter.new()`).
- [ ] `iteration.ipairs` binds `v?` on holed Arrays; `const`/`const?` Arrays: numeric `for`.
- [ ] `fs.File`/`Watcher`, `os.Process` pipes, `InputOutputStream`: `defer` close (never `gc.finalizable`/double-close w/ `io.lines`), drain pipes concurrently; `OperationError` via `err.message`.
- [ ] `gc.finalizable`: external handles only (sync, non-yielding, non-capturing, idempotent; `finalizable<|value|>`).
- [ ] Browser omits `fs.Watcher` & native-only `os` (`clock`/host-ID/`wait_signal`/`popen`/`InputOutputStream`), sets `create({ processes })`, avoids 8B `pack` `l`/`L`/`T`, handles `stdin`/`kind` `ENOSYS`.
