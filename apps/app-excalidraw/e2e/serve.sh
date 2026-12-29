#!/usr/bin/env bash
# Build the workspace packages this app needs (their dist is the published
# entry point) and the app itself, then serve the built guest and the e2e
# host page. Sequential: frame first, frame-react reads its declarations.
set -eu
cd "$(dirname "$0")/.."
if [ ! -f ../../packages/frame/dist/frame.js ]; then
  bun --cwd ../../packages/frame run build
fi
if [ ! -f ../../packages/frame-react/dist/index.js ]; then
  bun --cwd ../../packages/frame-react run build
fi
E2E=1 bunx vite build --outDir .tmp/e2e-dist --emptyOutDir
exec bunx vite preview --outDir .tmp/e2e-dist --port 4311 --strictPort --host 127.0.0.1
