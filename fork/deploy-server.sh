#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs a fork-built Fluxer release on our self-hosted compose install.
#
#   fork/deploy-server.sh <version>[-<n>]   e.g. fork/deploy-server.sh 2026.1128.359-1
#
# It needs the GitHub release hana-server@<version>[-<n>], which the workflow
# .github/workflows/fork-server-dist.yaml makes when that tag is pushed. <version>
# is the upstream release the build is based on; -<n> marks a later build of the
# fork on that same release (see fork/README.md).
# Unless the server already built that release, the machine that runs this
# downloads it with gh, checks its checksum and copies the tarball, SHA256SUMS
# and Dockerfile to the server. So the server needs no GitHub access, and the
# repository may be private.
# On the server it: checks the checksum again, builds the image
# local/fluxer:fork-<version>[-<n>] from the tarball, takes a backup and copies
# it out of the data volume, points compose.yaml at the new image, starts it and
# waits until it's healthy. Rollback steps are in fork/README.md.
#
# Which machine and folder to use stay out of this repository: they come from a
# private env file, FLUXER_FORK_ENV (default ~/Agents/references/fluxer-fork.env).
# It must define:
#   fluxer_remote "<command>"   runs <command> on the server, stdin passed through
#   FLUXER_SERVER_DIR           folder holding compose.yaml, relative to the server user's home
set -euo pipefail

# Names both parts below agree on for a release <version>[-<n>]: the deploying
# machine puts the release files under $work in the server folder, and the server
# builds $image from them.
names() {
  version="${1%%-*}" # the upstream release; the build and its tarball carry this one
  image="local/fluxer:fork-$1"
  work="build/fork-$1"
  tarball="fluxer-${version}-linux-amd64.tar.zst"
}

if [[ "${1:-}" == --remote ]]; then
  # --- This part runs on the server (sent over stdin by the part below). ---
  release="$2" dir="$3"
  names "$release"
  cd ~ && cd "$dir"
  fluxerd=/opt/fluxer/current/bin/fluxerd # full path: older images don't put it on PATH

  if docker image inspect "$image" >/dev/null 2>&1; then
    echo "==> $image already built"
  elif [[ ! -f "$work/dist/$tarball" || ! -f "$work/SHA256SUMS" || ! -f "$work/Dockerfile" ]]; then
    echo "!! the release files aren't in $dir/$work; deploy with fork/deploy-server.sh from a machine with gh, which copies them here" >&2
    exit 1
  else
    mkdir -p "$work/ctx" # an empty build context: the tarball comes in through the dist context
    (cd "$work/dist" && grep -E "  ${tarball}\$" ../SHA256SUMS | sha256sum -c -)
    echo "==> building $image"
    docker build -f "$work/Dockerfile" --build-arg SOURCE=fromdist --build-arg BUILD_VERSION="$version" \
      --build-context dist="$work/dist" --target runtime -t "$image" "$work/ctx"
  fi

  stamp="$(date +%Y%m%d-%H%M%S)"
  echo "==> backing up the running instance"
  # </dev/null: this script arrives on stdin, and docker compose exec would read the rest of it.
  docker compose exec -T fluxer "$fluxerd" backup </dev/null
  archive="$(docker compose exec -T fluxer sh -c 'ls -1t /var/lib/fluxer/backups | head -n 1' </dev/null)"
  mkdir -p backups
  # A copy outside the volume, in case the volume itself is lost.
  docker compose cp "fluxer:/var/lib/fluxer/backups/${archive}" "backups/${archive}"
  test -s "backups/${archive}"
  echo "    backups/${archive}"

  cp compose.yaml "compose.yaml.bak-${stamp}"
  sed -i -E "s#^([[:space:]]*image:[[:space:]]*)local/fluxer:[^[:space:]]+#\1${image}#" compose.yaml
  grep -q "image: ${image}" compose.yaml
  echo "==> starting $image (compose.yaml.bak-${stamp} has the previous file)"
  docker compose up -d

  # The image's healthcheck allows 300s to start; an upgrade also migrates the database first.
  container="$(docker compose ps -q fluxer)"
  for _ in $(seq 1 60); do
    status="$(docker inspect -f '{{.State.Health.Status}}' "$container")"
    [[ "$status" == healthy ]] && break
    sleep 10
  done
  if [[ "$status" != healthy ]]; then
    echo "!! fluxer is '$status' after 10 minutes; see 'docker compose logs fluxer' and the rollback steps in fork/README.md" >&2
    exit 1
  fi
  # A sidecar sharing fluxer's network (network_mode: service:fluxer) has to follow the new container.
  # Not a pipe: grep -q stops reading at the match, and under pipefail the writer's broken pipe would fail the test.
  if grep -qx edge-relay < <(docker compose config --services); then
    docker compose up -d --no-deps --force-recreate edge-relay
  fi
  docker compose ps
  echo "==> fluxer ${release} (fork build) is healthy"
  exit 0
fi

# --- This part runs where you start the deploy. ---
release="${1:?usage: fork/deploy-server.sh <version>[-<n>], e.g. 2026.1128.359 or 2026.1128.359-1}"
if [[ ! "$release" =~ ^[0-9]{4}\.[0-9]{4}\.[0-9]+(-[1-9][0-9]*)?$ ]]; then
  echo "not a release version: $release" >&2
  exit 64
fi
env_file="${FLUXER_FORK_ENV:-$HOME/Agents/references/fluxer-fork.env}"
# shellcheck source=/dev/null
source "$env_file"
: "${FLUXER_SERVER_DIR:?set it in $env_file}"
repo="${FLUXER_FORK_REPO:-hanamizuki/solocrew-fluxer}"
tag="hana-server@${release}"
gh release view "$tag" --repo "$repo" >/dev/null # fail early when the build isn't published yet
names "$release"

# The server needs no GitHub access: the release is downloaded here, with gh's
# login, and copied over. Skipped when the server already built it.
# An unreachable server stops the script here (set -e), before a large download.
built="$(fluxer_remote "docker image inspect $(printf %q "$image") >/dev/null 2>&1 && echo yes || echo no" </dev/null)"
if [[ "$built" != yes ]]; then
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  echo "==> downloading $tag"
  gh release download "$tag" --repo "$repo" --dir "$tmp" --pattern "$tarball" --pattern SHA256SUMS --pattern Dockerfile
  sha256=(shasum -a 256); command -v shasum >/dev/null || sha256=(sha256sum) # macOS has shasum; some Linux only sha256sum
  (cd "$tmp" && grep -E "  ${tarball}\$" SHA256SUMS | "${sha256[@]}" -c -)
  echo "==> copying it to the server"
  for f in "dist/$tarball" SHA256SUMS Dockerfile; do # server paths; locally all three sit in $tmp
    fluxer_remote "cd ~ && cd $(printf %q "$FLUXER_SERVER_DIR") && mkdir -p $(printf %q "$work/dist") && cat >$(printf %q "$work/$f")" <"$tmp/${f#dist/}"
  done
fi
fluxer_remote "bash -s -- --remote $(printf '%q %q' "$release" "$FLUXER_SERVER_DIR")" <"$0"
