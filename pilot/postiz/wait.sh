#!/usr/bin/env bash
set -euo pipefail
for i in $(seq 1 70); do
  if docker compose exec -T postiz node -e 'fetch("http://127.0.0.1:5000/api/auth/can-register",{signal:AbortSignal.timeout(2000)}).then(async r=>{if(!r.ok||!(await r.json()).register)process.exit(1)}).catch(()=>process.exit(1))' >/dev/null 2>&1; then
    exit 0
  fi
  sleep 3
done
docker compose ps
docker compose logs --tail=35 postiz temporal
exit 1
