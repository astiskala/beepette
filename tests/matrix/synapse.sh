#!/bin/sh
# Starts a throwaway Synapse on SYNAPSE_PORT with new data in SYNAPSE_DIR. Needs Python 3.10 or newer.
set -eu
version=1.167.1
port="${SYNAPSE_PORT:-8008}"
dir="${SYNAPSE_DIR:-$(mktemp -d)}"
python="${SYNAPSE_PYTHON:-}"
if [ -z "$python" ]; then
    # Installed once. The last step marks it as complete.
    venv="$PWD/node_modules/.cache/synapse-$version"
    if [ ! -e "$venv/complete" ]; then
        python3 -m venv "$venv"
        "$venv/bin/pip" install --quiet "matrix-synapse==$version"
        touch "$venv/complete"
    fi
    python="$venv/bin/python"
fi
mkdir -p "$dir"
cd "$dir"
"$python" -m synapse.app.homeserver -c homeserver.yaml --generate-config --server-name localhost --report-stats no
cat > test.yaml <<YAML
listeners:
    - { port: $port, bind_addresses: [127.0.0.1], type: http, resources: [{ names: [client, media] }] }
enable_registration: true
enable_registration_without_verification: true
# Kept for two minutes otherwise, so a reloaded page is told everything again in the same small steps.
caches: { sync_response_cache_duration: 0s }
rc_message: { per_second: 1000, burst_count: 1000 }
rc_registration: { per_second: 1000, burst_count: 1000 }
rc_login:
  address: { per_second: 1000, burst_count: 1000 }
  account: { per_second: 1000, burst_count: 1000 }
rc_joins: { local: { per_second: 1000, burst_count: 1000 } }
rc_invites: { per_room: { per_second: 1000, burst_count: 1000 }, per_user: { per_second: 1000, burst_count: 1000 } }
YAML
exec "$python" -m synapse.app.homeserver -c homeserver.yaml -c test.yaml
