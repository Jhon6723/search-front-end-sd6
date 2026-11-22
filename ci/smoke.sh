#!/bin/sh
set -eu

: "${CANDIDATE_IMAGE:?}"

container=
cleanup() {
  status=$?
  trap - EXIT
  if [ -n "$container" ]; then
    if [ "$status" -ne 0 ]; then
      docker logs "$container" >&2 || true
    fi
    docker rm --force "$container" > /dev/null || true
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

docker pull "$CANDIDATE_IMAGE"
# Only container loopback is available. No Keycloak, secrets or host mounts.
container="$(docker run --detach --network none \
  --env SEARCH_UI_KEYCLOAK_URL=http://127.0.0.1:1 \
  "$CANDIDATE_IMAGE")"

attempt=0
while [ "$attempt" -lt 30 ]; do
  if [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]; then
    echo 'search-ui exited before becoming live' >&2
    exit 1
  fi
  if docker exec "$container" node -e \
    "fetch('http://127.0.0.1:3000/search-ui').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"; then
    echo 'search-ui image started and /search-ui returned 200 (network disabled)'
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 1
done

echo 'search-ui did not answer /search-ui within 30 attempts' >&2
exit 1
