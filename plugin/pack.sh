#!/usr/bin/env bash
# Builds the ZIP to upload to OpenAI's Plugin Directory (platform.openai.com → Plugins):
# the files in this folder, with plugin.json at the root of the archive as OpenAI requires.
# Run `pnpm test` first: test/plugin-package.test.ts checks the submission rules.
set -euo pipefail

cd "$(dirname "$0")"
version="$(node -p "require('./plugin.json').version")"
out="../dist/kitetasks-plugin-${version}.zip"

mkdir -p ../dist
rm -f "$out"
zip -r -X -q "$out" plugin.json mcp.json skills assets -x '*.DS_Store'
unzip -l "$out"
echo "Built dist/kitetasks-plugin-${version}.zip"
