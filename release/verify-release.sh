#!/usr/bin/env bash
# Linux/CI release verification. No deployment, no player data, no stub Vue.
set -Eeuo pipefail
unset EGI_RUST_CANDIDATE EGI_RS10_TEST_DOUBLE NODE_OPTIONS SINGLE
cd "$(dirname "$0")/.."
ROOT=$PWD
LOG="$ROOT/release-evidence"
mkdir -p "$LOG"
LOCK="$LOG/.verify-lock"
mkdir "$LOCK" || { echo 'Another verification is running or was interrupted; inspect the lock before removing it.' >&2; exit 1; }
trap 'rmdir "$LOCK"' EXIT
rm -f "$LOG/AUTOMATED_PASS.json" "$LOG/AUTOMATED_PASS.json.tmp"
STATUS="$LOG/status.tsv"
printf 'stage\tresult\n' > "$STATUS"
PID=''
stop_server(){ if [[ -n "$PID" ]]; then kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; PID=''; fi; }
trap 'stop_server; rmdir "$LOCK"' EXIT
run(){ local name=$1; shift; echo "== $name =="; if "$@" > "$LOG/$name.log" 2>&1; then printf '%s\tPASS\n' "$name" >> "$STATUS"; else local code=$?; printf '%s\tFAIL(%s)\n' "$name" "$code" >> "$STATUS"; tail -60 "$LOG/$name.log" >&2; exit "$code"; fi; }
ready(){ for i in {1..100}; do if ! kill -0 "$PID" 2>/dev/null; then echo 'Server exited' >&2; return 1; fi; if curl -fsS --max-time 1 "$1" >/dev/null; then return 0; fi; sleep .2; done; return 1; }
# Refuse to accidentally run against an existing application on the test port.
# The locked jsdom/w3c-xmlserializer dependencies require this stricter range.
run environment node -e 'const [a,b,c]=process.versions.node.split(".").map(Number);if(!(a===22&&(b>22||b===22&&c>=2)||a===24&&b>=15||a>=26))throw Error("Locked dependencies require Node ^22.22.2 || ^24.15.0 || >=26.0.0");console.log(process.version)'
run python-deps python3 -c 'import os, playwright, subprocess, sys; __debug__ or sys.exit("Python assertions disabled"); subprocess.run([os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),"--version"],check=True,timeout=10)'
run free-ports python3 -c 'import socket; ss=[]; [(ss.append(socket.socket()),ss[-1].bind(("127.0.0.1", p))) for p in (4192,4197,4198)]; [s.close() for s in ss]'
for flag in ZZ_PREINSTALLED VITE_EGI_RUST VITE_SGR_AUDIT; do
  case "${!flag:-0}" in 0|1) ;; *) echo "Invalid flag: $flag" >&2; exit 1;; esac
done
run release-inputs node release/product-link.mjs inputs
if [[ "${ZZ_PREINSTALLED:-0}" == 1 ]]; then
  export npm_config_offline=true npm_config_ignore_scripts=true
  run preinstalled-metadata python3 release/check-local-deps.py
else
  run install timeout 600 npm ci --engine-strict --no-audit --no-fund --fetch-retries=1 --fetch-timeout=15000
fi
if [[ "${VITE_EGI_RUST:-0}" == 1 ]]; then
  run egi-build-once timeout 1200 node scripts/build-egi-rust.mjs
fi
run egi-scene-regression timeout 600 node tests/egi-scene-suite.mjs
run gae-contract-regression timeout 600 env GAE_GATE_OUT="$LOG/gae13-gate" node tests/gae13/verify.mjs --suite-only
run release-receipt-regression node tests/egi-release-receipt.mjs
run typecheck ./node_modules/.bin/vue-tsc --noEmit
run egi-wire-engine timeout 180 node --experimental-transform-types --loader ./tests/s-series-resolve.mjs tests/egi-wire-engine.mjs
run build ./node_modules/.bin/vite build
run standalone-build env SINGLE=1 ./node_modules/.bin/vite build
run standalone-inline python3 standalone.py
run artifact-check node -e 'const fs=require("fs");for(const f of ["dist/index.html","dist/version.json","Zhongzhong.html"])if(!fs.statSync(f).size)throw Error(f)'
run product-snapshot node release/product-link.mjs snapshot
read -r EGI_HASH SGR_HASH < "$LOG/product-snapshot.log"
args=(dist --standalone Zhongzhong.html --out "$LOG/app-binding.json")
if [[ "$EGI_HASH" != off ]]; then args+=(--egi-sha256 "$EGI_HASH"); fi
if [[ "$SGR_HASH" != off ]]; then args+=(--wasm-sha256 "$SGR_HASH"); else args+=(--app-only); fi
run app-binding timeout 150 python3 release/verify-binding.py "${args[@]}"
for t in s01_snapshot_records s01_turn_atomic s01_scoped_record s01_life_request s01_life_request_cost r09_k3_stream incremental s02_ingress_config r10_cold_replay; do
  run "$t" timeout 180 node --experimental-transform-types --experimental-loader ./tests/s-series-resolve.mjs "tests/$t.mjs"
done
run boundaries node --experimental-transform-types --experimental-loader ./tests/s-series-resolve.mjs tests/boundaries.mjs
run proxy-local node tests/server.mjs
./node_modules/.bin/vite --host 127.0.0.1 --port 4192 --strictPort > "$LOG/vite-dev.log" 2>&1 & PID=$!
run dev-ready ready http://127.0.0.1:4192/
for t in s01_native_idb s01_snapshot_native s01_turn_native r11_native_last_slot; do run "$t" timeout 180 python3 "tests/$t.py" http://127.0.0.1:4192; done
stop_server
python3 -m http.server 4192 --bind 127.0.0.1 --directory dist > "$LOG/static-server.log" 2>&1 & PID=$!
run static-ready ready http://127.0.0.1:4192/
# v164 intentionally removed the old host-first creation form. Its browser gate
# validates real dynamic creation, no-model safety and malformed-save exit.
for t in creation_v164 recovery_tap resume_p0 flow volume stream presentation components messages; do run "browser-$t" timeout 180 python3 "tests/$t.py"; done
run browser-rc4-read-only timeout 180 python3 tests/rc4/browser.py
run browser-egi-scene timeout 180 python3 tests/egi_scene_product.py
run browser-egi-playback timeout 60 python3 tests/egi_scene_playback.py
stop_server
run product-check node release/product-link.mjs verify
# Publish a new receipt only after every mandatory stage, exact source and artifact binding.
node release/acceptance.mjs issue
printf 'Automated gates passed. Manual backup/restore, real model, mobile and long-session approval still required. No deployment performed.\n'
