#!/usr/bin/env bash
set -euo pipefail
umask 077

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
branch=feature/i1.1-knowledge-hub
project=aip-i1
demo_dir=.local/ot-ops-003
overlay=$demo_dir/compose.knowledge-demo.yaml
migrations=src/Aip.Infrastructure/Postgres/Migrations
restore_container=
run_dir=
stage=preflight
demo=false
expected=

fail() { printf '%s\n' "$*" >&2; exit 1; }
while [[ $# -gt 0 ]]; do
    case "$1" in
        --demo) demo=true; shift ;;
        --commit)
            [[ $# -ge 2 && $2 =~ ^[0-9a-f]{40}$ ]] || fail 'Indica un SHA completo después de --commit.'
            expected=$2; shift 2 ;;
        -h|--help) printf 'Uso: %s [--demo] [--commit SHA]\n' "$0"; exit 0 ;;
        *) fail "Opción desconocida: $1" ;;
    esac
done

head=$(git rev-parse --verify HEAD)
check_checkout() {
    [[ $(git branch --show-current) == "$branch" ]] || fail "Se requiere la rama $branch."
    [[ $(git rev-parse --verify HEAD) == "$head" && ${expected:-$head} == "$head" ]] || fail 'HEAD no coincide con el commit solicitado.'
    [[ -z $(git status --porcelain --untracked-files=all) ]] || fail 'El árbol de trabajo tiene cambios pendientes.'
}
check_checkout

mkdir -p -m 700 .local/sync-aip
exec 9>.local/sync-aip/lock
flock -n 9 || fail 'Ya hay una sincronización de aip-i1 en curso.'
run_dir=$(mktemp -d ".local/sync-aip/$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")
cleanup() {
    local result=$?
    if [[ -n $restore_container ]]; then
        docker stop "$restore_container" >/dev/null 2>&1 || true
    fi
    if (( result != 0 )); then
        printf 'Sincronización detenida en %s. Evidencia privada en %s\n' "$stage" "$run_dir" >&2
    fi
}
trap cleanup EXIT
printf '%s\n' "$head" > "$run_dir/commit"
printf 'Sincronización de %s en %s\n' "$head" "$run_dir"

compose=(docker compose -p "$project" -f compose.yaml)
fixture=$(docker ps -aq --filter "label=com.docker.compose.project=$project" \
    --filter label=com.docker.compose.service=knowledge-demo-git)
if [[ $demo == true || -n $fixture ]]; then
    demo=true
    [[ -r $overlay ]] || fail "Falta $overlay para conservar la demostración."
    [[ -r $demo_dir/live-browser.sh ]] || fail 'Falta el smoke autenticado de la demostración.'
    compose+=(-f "$overlay")
fi
"${compose[@]}" config --quiet
if [[ $demo == true ]]; then
    "${compose[@]}" config --format json | python3 -B -c '
from pathlib import Path
import json, sys

config = json.load(sys.stdin)
services = config["services"]
service = services["knowledge-demo-git"]
network = "knowledge-demo-git"
directory = Path(sys.argv[1]).resolve()
mounts = service.get("volumes", [])
valid = (set(services["api"]["networks"]) == {"aip", network}
         and config["networks"][network].get("internal") is True
         and set(service["networks"]) == {network}
         and "api.github.com" in service["networks"][network]["aliases"]
         and service.get("read_only") is True and not service.get("ports")
         and not service.get("privileged") and service.get("user") == "1000:1000"
         and len(mounts) == 4
         and all(item["type"] == "bind" and item.get("read_only") is True
                 and (path := Path(item["source"]).resolve()).is_relative_to(directory)
                 and path.is_file() for item in mounts))
if not valid:
    raise SystemExit("La configuración de la fuente sintética no respeta su red o sus montajes.")
' "$demo_dir"
fi

postgres=$("${compose[@]}" ps -q postgres)
keycloak=$("${compose[@]}" ps -q keycloak)
for container in "$postgres" "$keycloak"; do
    [[ -n $container && $(docker inspect --format '{{.State.Health.Status}}' "$container") == healthy ]] \
        || fail 'PostgreSQL y Keycloak deben estar activos y saludables.'
done
persistent_volumes=("${project}_postgres-data" "${project}_keycloak-data" "${project}_aip-state")
docker volume inspect "${persistent_volumes[@]}" >/dev/null

query=(psql -X -qAt -v ON_ERROR_STOP=1 -U aip_owner -d aip_i1)
ledger_sql='SELECT version,checksum FROM public.schema_migrations ORDER BY version;'
"${compose[@]}" exec -T postgres "${query[@]}" -c "$ledger_sql" > "$run_dir/ledger-before"
python3 -B scripts/postgres_migrations.py check-prefix "$migrations" < "$run_dir/ledger-before"

stage=respaldo
"${compose[@]}" exec -T postgres pg_dump -U aip_owner -d aip_i1 -Fc --serializable-deferrable \
    > "$run_dir/aip_i1.pgbackup"
(cd -- "$run_dir" && sha256sum aip_i1.pgbackup > SHA256SUMS && sha256sum --check SHA256SUMS)
"${compose[@]}" exec -T postgres pg_restore --list < "$run_dir/aip_i1.pgbackup" > "$run_dir/restore-list"

stage=restauración-aislada
restore_container="$project-restore-$(basename -- "$run_dir")"
pg_image=$(docker inspect --format '{{.Image}}' "$postgres")
docker run --rm -d --name "$restore_container" --network none \
    --tmpfs /var/lib/postgresql/data:rw,mode=0700 \
    -e POSTGRES_USER=aip_owner -e POSTGRES_DB=aip_i1 -e POSTGRES_HOST_AUTH_METHOD=trust \
    "$pg_image" >/dev/null
for attempt in {1..45}; do
    if docker exec "$restore_container" pg_isready -h 127.0.0.1 -U aip_owner -d aip_i1 >/dev/null; then break; fi
    [[ $attempt != 45 ]] || fail 'La instancia aislada no respondió.'
    sleep 1
done
docker exec "$restore_container" "${query[@]}" -c 'CREATE ROLE aip_i1_app NOLOGIN NOSUPERUSER NOBYPASSRLS;'
docker exec -i "$restore_container" pg_restore --exit-on-error --single-transaction \
    -U aip_owner -d aip_i1 < "$run_dir/aip_i1.pgbackup"
docker exec "$restore_container" "${query[@]}" -c "$ledger_sql" > "$run_dir/ledger-restored"
cmp "$run_dir/ledger-before" "$run_dir/ledger-restored"
docker stop "$restore_container" >/dev/null
restore_container=
printf 'Restauración aislada verificada.\n'

stage=compilación
"${compose[@]}" build api migrate
check_checkout

stage=migraciones
python3 -B scripts/postgres_migrations.py sql "$migrations" > "$run_dir/migrations.sql"
"${compose[@]}" stop api
"${compose[@]}" exec -T postgres "${query[@]}" < "$run_dir/migrations.sql"
"${compose[@]}" exec -T postgres "${query[@]}" -c "$ledger_sql" > "$run_dir/ledger-after"
python3 -B scripts/postgres_migrations.py check-all "$migrations" < "$run_dir/ledger-after"

stage=arranque
services=(api)
if [[ $demo == true ]]; then services+=(knowledge-demo-git); fi
"${compose[@]}" up -d --no-deps "${services[@]}"
[[ $("${compose[@]}" ps -q postgres) == "$postgres" && $("${compose[@]}" ps -q keycloak) == "$keycloak" ]] \
    || fail 'Cambió el contenedor de PostgreSQL o Keycloak durante la actualización.'
docker volume inspect "${persistent_volumes[@]}" >/dev/null

stage=smoke
"${compose[@]}" run --rm --no-deps setup python3 scripts/docker_smoke.py
if [[ $demo == true ]]; then
    api=$("${compose[@]}" ps -q api)
    git_fixture=$("${compose[@]}" ps -q knowledge-demo-git)
    docker network inspect "${project}_knowledge-demo-git" | python3 -B -c '
import json, sys
network, = json.load(sys.stdin)
if not network["Internal"] or set(network["Containers"]) != set(sys.argv[1:]):
    raise SystemExit("La API y el fixture deben compartir exclusivamente la red de demostración interna.")
' "$api" "$git_fixture"
    bash "$demo_dir/live-browser.sh" smoke | tee "$run_dir/portal-smoke.log"
fi
check_checkout
printf 'Sincronización verificada. Evidencia privada en %s\n' "$run_dir"
