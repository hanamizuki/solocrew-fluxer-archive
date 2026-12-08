#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Lets our server send the iPhone app's push notifications itself, with our own APNs key
# ("Push notifications" in fork/README.md).
#
#   fork/server-push.sh <AuthKey_KEYID.p8>   install the key, turn push on, restart Fluxer
#   fork/server-push.sh --check              show the push settings in use and what was sent
#
# The key is the .p8 file Apple lets you download once when you create an APNs key; its ID
# is the part of the file name after AuthKey_. On the server the key goes to
# secrets/apns-key.p8 and the settings to compose.override.yaml, both next to compose.yaml.
# docker compose reads that file on top of compose.yaml, so compose.yaml and fluxer.env stay
# as they are. To turn push off, delete compose.override.yaml there and run docker compose up -d.
#
# This repository is public, so the server comes from a private env file, FLUXER_FORK_ENV
# (default ~/Agents/references/fluxer-fork.env). It must define:
#   fluxer_remote "<command>"   runs <command> on the server, stdin passed through
#   FLUXER_SERVER_DIR           folder holding compose.yaml, relative to the server user's home
#   FLUXER_PUBLIC_URL           our instance's https origin, which the app names as its push relay
set -euo pipefail

if [[ "${1:-}" == --remote ]]; then
  # --- This part runs on the server (sent over stdin by the part below). ---
  # </dev/null on docker compose exec: this script arrives on stdin, and exec would read the rest of it.
  mode="$2" dir="$3" key_id="${4:-}" host="${5:-}"
  cd ~ && cd "$dir"
  push() { # GET a path of the push service inside the container (the image has node, not curl)
    docker compose exec -T fluxer node -e "fetch('http://127.0.0.1:18085$1').then(async r => {
      process.stdout.write(await r.text()); process.exitCode = r.ok ? 0 : 1 })" </dev/null
  }
  if [[ "$mode" == check ]]; then
    docker compose exec -T fluxer sh -c 'env | grep -E "^FLUXER_PUSH_(APNS_(ENABLED|TEAM_ID|KEY_ID|PRIVATE_KEY_PATH|APPS)|SERVICE_OWN_RELAY_HOSTS)=" | sort' </dev/null
    push /_metrics | grep -E '^fluxer_push_(sends_total\{provider="apns",|own_relay_shortcuts_total\{leg="apns"\})' || true
    docker compose logs --since=24h --no-log-prefix fluxer | grep -E 'push delivery failed|apns' | tail -n 10 || true
    exit 0
  fi

  # The container runs as user 65532 and Compose mounts the file as it is: it has to be readable
  # by others. secrets/ itself is 700, so on this machine only this user can get to it.
  chmod 444 secrets/apns-key.p8.new
  mv -f secrets/apns-key.p8.new secrets/apns-key.p8
  [[ ! -e compose.override.yaml ]] || cp compose.override.yaml "compose.override.yaml.bak-$(date +%Y%m%d-%H%M%S)"
  cat >compose.override.yaml <<EOF
# Written by fork/server-push.sh: the server sends the SoloCrew iPhone app's push notifications
# itself, with our own APNs key. Delete this file and run docker compose up -d to turn it off.
services:
  fluxer:
    secrets: [apns-key]
    environment:
      FLUXER_PUSH_APNS_ENABLED: "true"
      FLUXER_PUSH_APNS_TEAM_ID: Q9DF4CGJX3
      FLUXER_PUSH_APNS_KEY_ID: "${key_id}"
      FLUXER_PUSH_APNS_PRIVATE_KEY_PATH: /run/secrets/apns-key
      # The app is signed for development, so its pushes go through Apple's sandbox.
      FLUXER_PUSH_APNS_APPS: '[{"app_id":"stable","topic":"tw.hanamizuki.fluxer","environment":"development"}]'
      # The app registers <origin>/relay/v1/apns/...; the push service sends those itself.
      FLUXER_PUSH_SERVICE_OWN_RELAY_HOSTS: "${host}"
secrets:
  apns-key:
    file: ./secrets/apns-key.p8
EOF
  docker compose config -q # stop here, before restarting anything, if compose can't read it
  echo "==> restarting fluxer with push on"
  # Forced: Compose mounts the key file itself, so a container left running would keep a replaced key.
  docker compose up -d --force-recreate fluxer
  container="$(docker compose ps -q fluxer)"
  for _ in $(seq 1 60); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$container")"
    [[ "$status" == healthy ]] && break
    sleep 10
  done
  if [[ "$status" != healthy ]]; then
    echo "!! fluxer is '$status' after 10 minutes; see 'docker compose logs fluxer'." >&2
    echo "   To go back: rm compose.override.yaml && docker compose up -d" >&2
    exit 1
  fi
  # A sidecar sharing fluxer's network (network_mode: service:fluxer) has to follow the new container.
  if grep -qx edge-relay < <(docker compose config --services); then
    docker compose up -d --no-deps --force-recreate edge-relay
  fi
  docker compose exec -T fluxer test -r /run/secrets/apns-key </dev/null
  push /_health >/dev/null
  echo "==> push is on with key ${key_id}. The key itself is only tried on the first message:"
  echo "    send the phone one, then run fork/server-push.sh --check"
  exit 0
fi

# --- This part runs where you start it. ---
usage="usage: fork/server-push.sh <AuthKey_KEYID.p8> | --check"
env_file="${FLUXER_FORK_ENV:-$HOME/Agents/references/fluxer-fork.env}"
# shellcheck source=/dev/null
source "$env_file"
: "${FLUXER_SERVER_DIR:?set it in $env_file}"
dir="$(printf %q "$FLUXER_SERVER_DIR")"
if [[ "${1:-}" == --check ]]; then
  fluxer_remote "bash -s -- --remote check $dir" <"$0"
  exit 0
fi
key="${1:?$usage}"
key_id="$(basename "$key")"
key_id="${key_id#AuthKey_}"
key_id="${key_id%.p8}"
if [[ ! "$key_id" =~ ^[A-Z0-9]{10}$ ]]; then
  echo "can't read a key ID from $(basename "$key"): pass the file as Apple named it, AuthKey_<KEY ID>.p8" >&2
  exit 64
fi
grep -q -- '-----BEGIN PRIVATE KEY-----' "$key" || { echo "$key isn't an APNs .p8 key" >&2; exit 65; }
: "${FLUXER_PUBLIC_URL:?set it in $env_file}"
host="${FLUXER_PUBLIC_URL#https://}"
host="${host%%[/:]*}"
fluxer_remote "cd ~ && cd $dir && mkdir -p -m 700 secrets && (umask 077 && cat >secrets/apns-key.p8.new)" <"$key"
fluxer_remote "bash -s -- --remote on $dir $key_id $(printf %q "$host")" <"$0"
