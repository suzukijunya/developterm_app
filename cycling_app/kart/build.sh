#!/bin/bash
# C++ → WebAssembly。Emscripten を入れて、emsdk_env.sh を読みこんでから動かす: kart/build.sh
set -e
cd "$(dirname "$0")"
OUT=../js/kart/core.wasm
mkdir -p ../js/kart
em++ -O3 -std=c++20 -fno-exceptions -fno-rtti -ffp-contract=off -msimd128 -sSTANDALONE_WASM=1 --no-entry \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=1GB -sSTACK_SIZE=1MB -sMALLOC=emmalloc \
  -o $OUT $(ls src/*.cpp)
ls -la $OUT
