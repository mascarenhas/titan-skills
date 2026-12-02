---
name: titan-protobuf
description: Use when serializing Titan data to Proto3 wire bytes, schemas, or portable codecs with titan.protobuf. Covers records, unions, anonymous tuples, protobuf.portable and titan-protobuf.mjs browser copying, generated codecs, buffers, and nesting limits; use titan-json for JSON, titan-thread for channels/transfer, titan-ffi for raw browser handles.
---

# Titan Protocol Buffers (`titan.protobuf`)

Synchronous Proto3 wire codec, schema emitter, and portable codecs (native & browser). `local protobuf = import "protobuf"` (Lua: `require "titan.protobuf"`).
Pairs: `skill://titan-programmer`, `skill://titan-reflect`. Peers: `skill://titan-ffi`, `skill://titan-thread`, `skill://titan-json`, `skill://titan-tester`.

## Non-negotiable invariants

1. **Declaration order = wire tags; decode bypasses `new`:** Ordinary `serialize`, `deserialize`, `deserialize_nominal`, & `schema` require a **public** record/union with **all-public** members (`local` fields/variants fail; `const` works). Fields number `1, 2, ...` in declaration order (skipping `19000..19999`). Ordinary decode constructs directly via `reflect` **without** `new`.
2. **Raw byte strings, explicit scalars & packed Arrays:** `string` = `optional bytes` (no UTF-8 check; NUL-safe). Absent Options/`nil` omit bytes; **present scalars always emit (even `0`/`false`/`""`)**; decode requires every non-optional field. `integer` -> `sint64`, `float` -> `double`. Dense hole-free scalar Arrays use `packed = 3` (`TitanValue_Array`: `packed_bool=3`/`packed_int=4`/`packed_float=5`); empty `[]` emits only `is_const = 2` (distinct from absent optional Array; `const?` targets keep constness); holes/mixed/non-scalars fall back to `items = 1` + `is_const = 2`.
3. **Upfront-validated `protobuf.portable`:** Validates reachable graph upfront, rejecting Maps, Interfaces, callables, **all foreign types** (wire `TitanValue` arm 7 `owned_c_array` raises `protobuf: owned foreign array is not portable`), local nominals, hooked records, & packet resources. `value` accepts only `fields`+`dynamic` nominals (no demand load; else `is not in this portable codec`). Public records w/ `local` fields decode via matching-name public `new` (else encode-only). `text` paths (`"2"`, `"mod.Rec.field"`, `"mod.Union.arm.part"`) affect only `describe()`.
4. **Browser `titan-protobuf.mjs` peer:** Copy `$PREFIX/lib/titan-browser/0.6/titan-protobuf.mjs` with app assets; pass `codec:describe()` (`is_string`) + `codec:encode(...)` (`is_bytes`) to JS `portable(desc[, sharedTypes])`. JS: `nil`->`null`, `integer`->64-bit **`BigInt`**, `float`->`Number`, unmarked `string`->**`Uint8Array`**, `text`->JS `string` (strict UTF-8/16), Array->`Array` (`const`->`Object.freeze`), nominals->`codec.types[fqtn]`/`.variants[arm]` (plain objects rejected; extra args->`type_mismatch`; wire `owned_c_array`->`non_portable_type`). Send live handles/callables separately.
5. **128-level nesting & 2 GiB cap:** Shared `TITAN_CODEC_DEPTH_LIMIT = 128` across native, browser, `schema`, `portable`, `titan-protobuf.mjs`, & `transfer` (max **127** chained records under nominal root, **126** under anonymous/`portable` root; deeper raises `protobuf: nesting exceeds 128 levels`). Messages `> 2 GiB` and cycles raise; shared acyclic graphs copy independently.
6. **Initialized types, generated codecs & hooks:** `deserialize`/`deserialize_nominal` never import modules (only `TransferValue:to_value()` preloads). Compiler emits native codecs for eligible all-public records (`<= 64` fields) & unions (`<= 63` parts/arm) w/o hooks (`use_generated_codecs(false)` forces reflection; generated errors abbreviate past 16 levels w/ `...`). Direct root `serialize` on a hooked record uses structural public rules (hooks fire when nested or via `titan.transfer`); standalone calls open no packet scope, so `thread.Sender`/`Receiver` raise outside `titan.transfer`.

## API selection & Proto3 wire mapping

| API | Purpose & policy |
| --- | --- |
| `serialize(v): string` / `deserialize(b, desc)` / `deserialize_nominal(b, name, is_union)` | All-public record/union wire bytes (`serialize` checks runtime lazily; `schema(desc)` walks eagerly). |
| `serialize_fields(fields, ...)` / `deserialize_fields(b, fields)` | Ordered anonymous tuple (`const {reflect.Type}`), exact arg/return count preserving interior/trailing `nil`s (`{}` -> `""` / 0 values). |
| `portable(fields, dynamic?, text?): PortableCodec` | Pure copied-data codec (`:encode`, `:decode`, `:describe` JSON); supports public views of records w/ `local` fields. |
| `init_heap_buffer(buf, prefix_size): boolean` / `*_to_buffer` / `deserialize_*_buffer` | Zero-string-alloc FFI over `titan_protobuf_buffer` (`titan-runtime/transfer.h`). `init_heap_buffer(buf: foreign *void, prefix_size: integer)` initializes empty freeable canonical heap buffer before validating/reserving zeroed `prefix_size` (`false` on bad/unreservable prefix; pair w/ `defer ffi.titan_protobuf_buf_free_heap(buf)`); enables generated fast paths alongside `nil`-`grow` fixed buffers. Hooks/resource callbacks changing `buf.grow` during encode fail closed (`protobuf: buffer grow callback changed during encode`). Keep `data` alive across decode; never cache interior `data`. |

**Wire types:** `boolean` (`bool`), `integer` (`sint64`), `float` (`double`), `string` (`bytes`), foreign ints (`sint64`/`uint64` width-checked), foreign `float`/`double`, `long double` (`bytes` `%La` hex), foreign ptr (`fixed64` address only).
**Aggregate, C arrays & rejected:** Record/C struct->nested msg; union->`oneof` arms by public ordinal. Fixed primitive `foreign T[N]` (1–64b ints/`float`/`double`) uses `packed = 3` (exact `N`; `char` always `sint64`; other fixed C arrays stay `items = 1`). Counted primitive `owned T[]` (1–64b ints/`float`/`double`, incl. typedefs) uses packed `items = 1` & `TitanValue` arm 7 `owned_c_array`: destination-trusted metatable & sizing only (no wire authority; standalone decode never imports typedefs); cross-signedness 64b raises `protobuf: signed/unsigned integer out of range`; `_Bool` rejects non-`0`/`1` (`protobuf: foreign boolean out of range`). `value`->`TitanValue` (`bool=1`, `sint64=2`, `double=3`, `bytes=4`, `Nominal=5`, `Array=6`, `OwnedCArray=7`). **Rejected:** Maps, Interfaces, callables, `owned *T`, non-primitive `owned T[]` (aggregates/ptrs/`long double`/>64b ints), C unions, incomplete/FAM C aggregates.

## Nominal codecs, anonymous tuples & diagnostics

- **Wire decode & upgrade hazard:** Skips unknown fields, takes last repeated scalar, merges repeated singular messages/Array slots/packed runs, accepts legacy `items = 1` slots, packed fields, proto3 unpacked scalar occurrences on packed tags, & interleaved occurrences in wire order, and replaces earlier union arms; rejects malformed framing, groups, wrong wire types, out-of-range ints, missing required fields, unknown union tags, & `> 2 GiB`. **Upgrade warning:** because older decoders silently skip unknown fields, packed fields `3`/`4`/`5` and `TitanValue` arm `7` require updated decoders and recompiled prebuilt modules carrying generated codecs (including refreshing `titan-protobuf.mjs` from `$PREFIX/lib/titan-browser/0.6/`)—an older reader silently drops packed payloads, decoding a required packed Array as empty with no error.
- **Error paths:** Nested failures append ` at <path>` (`$` root, `["field"]`, `[1]` 1-based; `value` adds no segment). `"protobuf: "` is reserved; user errors without it propagate unchanged. Path replay never re-invokes hooks, resource callbacks, `new`, or module loaders.

```titan
-- file: pb_wire.titan
local protobuf = import "protobuf"
local reflect = import "reflect"

record Note
  const seq: integer
  const payload: string
end

union Event
  note(Note)
  ping(seq: integer)
end

local const TUPLE_FIELDS: const {reflect.Type} = {
  reflect.Type.is_integer(),
  reflect.Type.is_option(reflect.Type.is_string()),
}

function main(args: {string}): integer
  local orig = Event.note(Note(7, "hi\0raw"))
  local bytes = protobuf.serialize(orig)
  local target = reflect.Type.is_named(reflect.NamedType("pb_wire.Event"))
  local decoded: Event = protobuf.deserialize(bytes, target)
  case decoded
  when note(n) then
    if n.seq ~= 7 or #n.payload ~= 6 then return 1 end
  else
    return 2
  end

  local proto = protobuf.schema(target)
  if #proto == 0 then return 3 end

  -- Anonymous tuple preserves explicit trailing nil
  local wire = protobuf.serialize_fields(TUPLE_FIELDS, 42, nil)
  local id: integer, label?: string = protobuf.deserialize_fields(wire, TUPLE_FIELDS)
  if id ~= 42 or label ~= nil then return 4 end
  return 0
end
```

## Portable codecs & browser `titan-protobuf.mjs` peer

- **Public views:** Public record w/ `local` fields serializes public fields in order; decode needs `RecordType:public_constructor()` with params named after public fields (unused fields validated & discarded; else `has no public constructor over its public fields`). Public union w/ `local` arms encodes public arms; active private arm raises `protobuf: private union variant`.
- **`describe()` & `text` paths:** Deterministic JSON `{"fields":[...],"nominals":{...}}` (`"bytes"` vs `"text"`, `["option",T]`, `["array",constness,T]`, `["nominal",fqtn]`, omitting local members). `text` paths traverse Options/Arrays and end at `string` (never `value`) inside the closed set.
- **Browser JS peer (`titan-protobuf.mjs`):** Share class tables via `portable(desc, first.types)`. Subclasses encode as base nominal. Errors throw `TypeError` w/ `.code` (`invalid_utf8`, `type_mismatch`, `non_portable_type`, `integer_range`, `missing_field`, `unknown_type`, `unknown_variant`, `cycle`, `limit_exceeded`, `malformed_wire`, `invalid_description`) & `.path` (Titan catches `BrowserError`); Titan codec errors reject JS w/ `TITAN_BROWSER_TITAN` without poisoning.

```titan
-- file: pb_portable.titan
local protobuf = import "protobuf"
local reflect = import "reflect"

record Sensor
  local calibration: integer
  const label: string
  const celsius: float
end

function Sensor.new(label: string, celsius: float): Sensor
  return { calibration = 1, label = label, celsius = celsius }
end

record Tag
  const code: string
end

function main(args: {string}): integer
  local fields: const {reflect.Type} = {
    reflect.Type.is_named(reflect.NamedType("pb_portable.Sensor")),
    reflect.Type.is_value(),
  }
  local dyn: const {reflect.Type} = {
    reflect.Type.is_named(reflect.NamedType("pb_portable.Tag")),
  }
  local text_paths: const {string} = {
    "pb_portable.Sensor.label",
    "pb_portable.Tag.code",
  }
  local codec = protobuf.portable(fields, dyn, text_paths)
  local wire = codec:encode(Sensor("roof", 21.5), Tag("ok"))
  local s: Sensor, extra: value = codec:decode(wire)
  local t: Tag = extra
  if s.label ~= "roof" or s.celsius ~= 21.5 or t.code ~= "ok" then return 1 end
  if #codec:describe() == 0 then return 2 end
  return 0
end
```

## Pre-delivery verification checklist

- [ ] Wire-compatible records keep field declaration order stable; ordinary `serialize`/`deserialize`/`schema` roots are all-public records/unions.
- [ ] Cross-target and browser JS copying uses `protobuf.portable` with every dynamic nominal declared in `dynamic`, `text` paths ending at `string`, and `titan-protobuf.mjs` copied from `$PREFIX/lib/titan-browser/0.6/`.
- [ ] JS bindings pass `BigInt` for `integer`, `Uint8Array` for unmarked `string`, and `codec.types[fqtn]` instances (never plain JS objects); live handles/callables travel separately.
- [ ] Public records with `local` fields decoded under `portable` define a public `new` whose parameter names match public fields.
- [ ] Graph nesting stays within 127 records (nominal root) / 126 records (anonymous/`portable` root), with no cycles or standalone `thread.Sender`/`Receiver` fields.
