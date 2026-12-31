#!/bin/sh
# Builds the simulator into web/actions_view.wasm. Needs Blood 0.0.28, Clang 16+ and wasm-ld.
set -eu
cd "$(dirname "$0")"
blood build actions_view --target wasm32-unknown-unknown --emit cdylib -o web/actions_view.wasm
