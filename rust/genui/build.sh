#!/bin/sh
set -eu
rustc --edition 2024 --target wasm32-unknown-unknown --crate-type=cdylib -C opt-level=3 -C panic=abort -C link-arg=-zstack-size=16384 -C strip=symbols genui.rs -o genui.wasm
sha256sum genui.rs genui.wasm; wc -c genui.rs genui.wasm
