#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
# Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
#
# Checks a running server end to end: health, a config save, load, update and
# manifest, and the configure page. Exits non-zero on the first failed check.
#
# Usage: scripts/smoke-runtime.sh http://localhost:3232
set -u
BASE="${1:?usage: smoke-runtime.sh <base-url>}"
PASSWORD="smoke-$(date +%s)"
CONFIG='{"apiKeys":{"tmdb":"0123456789abcdef0123456789abcdef"},"catalogs":[]'

status() { curl -s -m 30 -o /dev/null -w '%{http_code}' "$@"; }
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got $2, want $3"; exit 1; fi
}

for _ in $(seq 1 90); do
  [ "$(status "$BASE/health/ready")" = 200 ] && break
  sleep 2
done
check "health/live" "$(status "$BASE/health/live")" 200
check "health/ready" "$(status "$BASE/health/ready")" 200

saved=$(curl -s -m 30 -X POST "$BASE/api/config/save" -H 'content-type: application/json' \
  -d "{\"config\":$CONFIG},\"password\":\"$PASSWORD\"}")
USER_UUID=$(printf '%s' "$saved" | sed -n 's/.*"userUUID":"\([^"]*\)".*/\1/p')
check "config save" "$([ -n "$USER_UUID" ] && echo saved || echo "$saved")" saved

load() { status -X POST "$BASE/api/config/load/$USER_UUID" -H 'content-type: application/json' -d "{\"password\":\"$1\"}"; }
check "config load" "$(load "$PASSWORD")" 200
check "config load, wrong password" "$(load "not-$PASSWORD")" 401
check "config update" "$(status -X PUT "$BASE/api/config/update/$USER_UUID" -H 'content-type: application/json' \
  -d "{\"config\":$CONFIG,\"language\":\"fr-FR\"},\"password\":\"$PASSWORD\"}")" 200
check "manifest" "$(status "$BASE/stremio/$USER_UUID/manifest.json")" 200
check "configure page" "$(status "$BASE/configure/")" 200
