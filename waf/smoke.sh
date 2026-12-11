#!/usr/bin/env bash
# Checks the live rate-limit rule (waf/ratelimit.json) on mcp.kitetasks.com.
# Run by hand after changing the rule. It sends a burst from this machine's IP, which
# is then blocked on /register and /authorize for about 10 seconds.
#
# Only /authorize is hit: without parameters the Worker answers 400 and writes nothing.
# /register is in the same rule but every successful call writes a client record to KV.
set -euo pipefail

HOST="${MCP_HOST:-https://mcp.kitetasks.com}"
BURST=8
failures=0

status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

expect() {
  local label="$1" want="$2" got="$3"
  if [[ "$got" == "$want" ]]; then
    echo "ok    $label: $got"
  else
    echo "FAIL  $label: expected $want, got $got"
    failures=$((failures + 1))
  fi
}

codes=()
for _ in $(seq "$BURST"); do codes+=("$(status "$HOST/authorize")"); done
echo "burst on /authorize: ${codes[*]}"
expect 'first request reaches the Worker' 400 "${codes[0]}"
expect 'last request is rate-limited' 429 "${codes[$((BURST - 1))]}"

# The paths the rule leaves alone must answer while this IP is blocked.
expect 'POST /mcp without a token' 401 "$(status -X POST "$HOST/mcp")"
expect 'OAuth metadata' 200 "$(status "$HOST/.well-known/oauth-authorization-server")"

echo 'waiting 15s for the block to lift'
sleep 15
expect '/authorize after the block' 400 "$(status "$HOST/authorize")"

if ((failures > 0)); then
  echo "$failures check(s) failed"
  exit 1
fi
echo 'rate limit is working'
