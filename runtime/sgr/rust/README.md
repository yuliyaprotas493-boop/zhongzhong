# R16 Rust structured component integration
Native `record::execute_record` uses the existing strict compiler, maps flat records to typed `RichData` and calls the existing `ReliableSession`; `wire` delegates to it. The native core has no new dependencies. `Header` now includes optional typed data; source callers constructing Header directly must add it. The legacy Session.mount and ReliableSession.mount signatures remain. Rich integer data is deliberately sealed on mount; only text leaves accept subsequent append. Option/map point/range controls are local drafts, never game commands. Toggle stays trusted-host only. `ComponentGate` validates parent type, numeric range, string length, and open/close state; delivery journal accounts for rich data. A malformed record rejected before Session requires caller cancellation (Host.runModel does so). No conditional disclosure or game state authority is delegated to model records.

## Hard gate (not executed here)
With Cargo, Rust wasm target, wasm-pack and browser test dependencies available:
```
cargo test --all-targets
cargo check --features wire
cargo check --target wasm32-unknown-unknown --features wire
wasm-pack build --target web --out-dir browser/pkg -- --features wire
python tools/r16_wasm_test.py
```
The browser demo loads the real compiled package without fallback, then streams the same structured fixture. Existing JS tests use synthetic packets/fake bridge. No compiled Rust artifact is included. No latest EGI code was provided; this is the SGR-side integration only.

## R17 history geometry (uncompiled)
`history::HeightIndex` and `wire::HistoryGeometry` are presentation-only geometry, not a game-state authority. `browser/history.mjs` supports injection of `WasmHistoryIndex(new HistoryGeometry())`; `browser/history-gate.html` checks actual compiled WASM against JS reference. Run the existing cargo/wasm-pack commands above, serve this directory via HTTP, open `browser/history-gate.html`, require PASS and no page error. No compiled artifact provided; test not executed here.

## R20 scope supervision (uncompiled)
`supervision` adds application-level dependency/fencing contracts only; it must not become another save authority. `cargo test --test supervision` exercises the five added tests. No WASM binding or persistent authority integration is supplied. See outer README for recovery evidence trust requirements.

## R21 change safety (uncompiled)
`supervision::ChangePlan` is a trusted-host, in-memory preflight contract. `commit_change` only rotates affected leases after all checks; it cannot migrate durable state or replace Workers. Run `cargo test --test supervision` and the outer `verify_release.py` with full toolchain. The outer browser-only gate is not a Rust or production approval.
