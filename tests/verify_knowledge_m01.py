#!/usr/bin/env python3
"""Validate Knowledge M01 against a disposable PostgreSQL, Keycloak and browser."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
SDK = "mcr.microsoft.com/dotnet/sdk:10.0"
RUNTIME = "mcr.microsoft.com/dotnet/aspnet:10.0"
NODE = "node:24.19.0-bookworm-slim"
POSTGRES = "postgres:17.11-bookworm"
KEYCLOAK = "quay.io/keycloak/keycloak:26.8.1"
PLAYWRIGHT = "mcr.microsoft.com/playwright:v1.60.0-noble"
BROWSER = "aip-knowledge-m01-browser:local"
TOOLS = "aip-knowledge-m01-tools:local"
API = "aip-knowledge-m01:local"
ISSUER = "https://keycloak:8443/realms/aip"
ORIGIN = "https://api:7240"
UID, GID = os.getuid(), os.getgid()

PSQL = """
import json, os, subprocess, sys
from pathlib import Path
user, key = sys.argv[1:]
password = json.loads(Path('/state/secrets.json').read_text())[key]
result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h',
                         'postgres', '-d', 'aip_i1', '-U', user],
                        env=dict(os.environ, PGPASSWORD=password))
sys.exit(result.returncode)
"""

HTTPS_READY = """
import ssl, sys, time, urllib.request
tls = ssl.create_default_context(cafile='/state/tls/ca.crt')
for i in range(90):
    try:
        with urllib.request.urlopen(sys.argv[1], context=tls, timeout=2) as response:
            if response.status == 200:
                break
    except OSError:
        time.sleep(1)
else:
    raise SystemExit('HTTPS readiness deadline expired for ' + sys.argv[1])
"""


def guid(suffix):
    return "00000000-0000-4000-8000-" + suffix.rjust(12, "0")


def verify(state_root):
    state = state_root / "state"
    fixtures = state_root / "fixtures"
    browser = state_root / "browser"
    for directory in (state, fixtures, browser):
        directory.mkdir(mode=0o700)
    name = "aip-kh-m01-" + uuid.uuid4().hex[:10]
    containers = []
    credentials_file = state / "secrets.json"

    def redact(output):
        output = re.sub(r'''([?&](?:code|session_code|client_data|state|request_uri|execution)=)[^&\s"']+''',
                        r"\1[redacted]", output)
        if not credentials_file.exists():
            return output
        values = json.loads(credentials_file.read_text())
        for value in list(values["passwords"].values()) + [v for v in values.values() if isinstance(v, str)]:
            output = output.replace(value, "[redacted]")
        return output

    def docker(*args, stdin=None, check=True, quiet=False):
        result = subprocess.run(["docker", *args], input=stdin, text=True, capture_output=True, cwd=ROOT)
        if check and result.returncode:
            raise RuntimeError(redact(result.stdout + result.stderr))
        if not quiet and result.stdout.strip():
            print(redact(result.stdout.rstrip()), flush=True)
        return result

    def mount(source, target, readonly=False):
        return ("--mount", f"type=bind,source={source},target={target}" + (",readonly" if readonly else ""))

    def tool(*args, network=None, stdin=None, check=True, quiet=False):
        return docker("run", "--rm", "-i", "--network", network or name, "--user", f"{UID}:{GID}",
                      *mount(state, "/state"), *mount(ROOT, "/workspace", readonly=True), TOOLS, *args,
                      stdin=stdin, check=check, quiet=quiet)

    def sql(query, *, owner=True, check=True):
        user, key = ("aip_owner", "owner_password") if owner else ("aip_i1_app", "app_password")
        return tool("python3", "-c", PSQL, user, key, stdin=query, check=check, quiet=True)

    def start(service, *args):
        container = f"{name}-{service}"
        docker("run", "--rm", "-d", "--name", container, "--network", name, "--network-alias", service, *args, quiet=True)
        containers.append(container)
        return container

    def browser_tests(*args):
        docker(
            "run", "--rm", "--network", name, "--shm-size", "256m", *mount(state, "/state", readonly=True),
            *mount(browser, "/check", readonly=True), *mount(ROOT, "/workspace", readonly=True),
            "-w", "/check", "--entrypoint", "bash", BROWSER, "-ec",
            'nss_db="$HOME/.pki/nssdb"; mkdir -p "$nss_db"; '
            'certutil -N -d "sql:$nss_db" --empty-password && '
            'certutil -A -d "sql:$nss_db" -t "C,," -n "AIP M01 CA" -i /state/tls/ca.crt && '
            "NODE_EXTRA_CA_CERTS=/state/tls/ca.crt node knowledge-m01.mjs \"$@\"", "aip-m01", *args,
        )

    print("Building the M01 application and isolated test tools.", flush=True)
    docker("build", "-f", "docker/Dockerfile.tools", "-t", TOOLS, ".", quiet=True)
    docker("build", "-f", "docker/Dockerfile.api", "-t", API, ".", quiet=True)
    docker("build", "-t", BROWSER, "-", stdin=f"""FROM {PLAYWRIGHT}
RUN apt-get update && apt-get install -y --no-install-recommends libnss3-tools \\
    && rm -rf /var/lib/apt/lists/*
""", quiet=True)
    docker(
        "run", "--rm", "--user", f"{UID}:{GID}", "-e", "DOTNET_CLI_HOME=/tmp", "-e", "NUGET_PACKAGES=/tmp/nuget",
        "-e", "DOTNET_CLI_TELEMETRY_OPTOUT=1", *mount(ROOT, "/workspace", readonly=True),
        *mount(fixtures, "/fixtures"), "--entrypoint", "bash", SDK, "-euo", "pipefail", "-c",
        "mkdir -p /tmp/compile && cd /workspace && "
        "tar --exclude='*/bin' --exclude='*/obj' -cf - Directory.Build.props global.json src tests/Aip.Knowledge.Fixture "
        "| tar -xf - -C /tmp/compile && cd /tmp/compile && "
        "dotnet restore tests/Aip.Knowledge.Fixture --locked-mode && "
        "dotnet publish tests/Aip.Knowledge.Fixture --no-restore -c Release -o /fixtures",
    )
    for filename in ("package.json", "package-lock.json"):
        shutil.copy2(ROOT / "web" / filename, browser / filename)
    shutil.copy2(ROOT / "web/e2e/knowledge-m01.mjs", browser)
    docker("run", "--rm", "--user", f"{UID}:{GID}", *mount(browser, "/check"), "-w", "/check",
           NODE, "npm", "ci", "--cache", "/tmp/npm", "--no-audit", "--no-fund", quiet=True)

    docker("network", "create", "--internal", name, quiet=True)
    try:
        tool("python3", "scripts/docker_setup.py")
        for path in (state / "appsettings.json", state / "realms/aip-realm.json"):
            path.write_text(path.read_text().replace("https://localhost:7240", ORIGIN)
                            .replace("https://auth.localhost:8443/realms/aip", ISSUER))
        postgres = start("postgres", "--tmpfs", "/var/lib/postgresql/data:rw,mode=0700",
                         *mount(state, "/state", readonly=True), "-e", "POSTGRES_USER=aip_owner",
                         "-e", "POSTGRES_PASSWORD_FILE=/state/postgres-owner-password", POSTGRES)
        start(
            "keycloak", "--user", f"{UID}:0", "--tmpfs", f"/opt/keycloak/data:rw,uid={UID},gid=0,mode=0770",
            *mount(state, "/state", readonly=True), "-e", "KC_BOOTSTRAP_ADMIN_USERNAME=bootstrap-admin",
            "--entrypoint", "/bin/bash", KEYCLOAK, "-ec",
            "mkdir -p /opt/keycloak/data/import && cp /state/realms/aip-realm.json /opt/keycloak/data/import/ && "
            "export KC_BOOTSTRAP_ADMIN_PASSWORD=\"$(cat /state/kc-admin-password)\" && "
            "exec /opt/keycloak/bin/kc.sh start-dev --import-realm --https-port=8443 "
            "--https-certificate-file=/state/tls/server.crt --https-certificate-key-file=/state/tls/server.key "
            "--hostname=https://keycloak:8443 --http-enabled=false",
        )
        for _ in range(60):
            if docker("exec", postgres, "pg_isready", "-h", "127.0.0.1", "-U", "aip_owner",
                      check=False, quiet=True).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("PostgreSQL readiness deadline expired.")
        for _ in range(2):
            tool("python3", "scripts/docker_db_init.py")
        sql(f"UPDATE identity.subjects SET issuer='{ISSUER}' WHERE issuer='https://auth.localhost:8443/realms/aip';")
        docker("run", "--rm", "--network", name, "--user", f"{UID}:{GID}",
               *mount(state, "/state", readonly=True), *mount(fixtures, "/fixtures", readonly=True),
               RUNTIME, "dotnet", "/fixtures/Aip.Knowledge.Fixture.dll")

        count = sql(
            "SELECT count(*) FROM pg_class WHERE (relnamespace='knowledge'::regnamespace "
            "OR oid='audit.knowledge_events'::regclass) AND relkind='r' AND NOT (relrowsecurity AND relforcerowsecurity);"
        ).stdout.strip()
        assert count == "0", count
        assert sql("SELECT (rolsuper OR rolbypassrls)::text FROM pg_roles WHERE rolname=current_user;", owner=False).stdout.strip() == "false"
        assert sql("SELECT count(*) FROM audit.knowledge_events WHERE operation='snapshot_imported';").stdout.strip() == "3"
        assert sql("SELECT count(*) FROM public.schema_migrations;").stdout.strip() == "7"
        print("PASS additive migrations replay, forced RLS and snapshot audit events", flush=True)

        def count_as(actor, organization):
            return f"""BEGIN;
            SET LOCAL app.subject_id='{guid(actor)}'; SET LOCAL app.organization_id='{guid(organization)}';
            SELECT count(*) FROM knowledge.document_versions;
            COMMIT;"""

        actual = sql(
            count_as("3", "a") + count_as("3", "b") + count_as("1", "a") + count_as("4", "b")
            + "SELECT count(*) FROM knowledge.document_versions;",
            owner=False,
        ).stdout.splitlines()
        assert actual == ["1", "0", "0", "1", "0"], actual
        source = f"WHERE organization_id='{guid('a')}' AND id='{guid('3a1')}';"
        sql("UPDATE knowledge.sources SET enabled=false " + source)
        assert sql(count_as("3", "a"), owner=False).stdout.strip() == "0"
        sql("UPDATE knowledge.sources SET enabled=true " + source)
        approval = f"WHERE organization_id='{guid('a')}' AND id='{guid('6a1')}';"
        sql(f"UPDATE knowledge.document_approvals SET revoked_at=now(), revoked_by='{guid('1')}' " + approval)
        assert sql(count_as("3", "a"), owner=False).stdout.strip() == "0"
        sql("UPDATE knowledge.document_approvals SET revoked_at=NULL, revoked_by=NULL " + approval)
        print("PASS source disable and approval revocation prevent snapshot reads", flush=True)
        for operation in ("UPDATE knowledge.document_versions SET markdown_snapshot='other'",
                          "DELETE FROM knowledge.document_versions",
                          "UPDATE audit.knowledge_events SET changed_fields=ARRAY['other']"):
            result = sql(operation + ";", check=False)
            assert result.returncode and "Immutable Knowledge record" in result.stderr
        cross_tenant = sql(f"""
            INSERT INTO knowledge.document_access_policies (organization_id, id, document_id, version_id, subject_id, permission, audience)
            VALUES ('{guid('a')}', gen_random_uuid(), '{guid('1a1')}', '{guid('2b1')}', '{guid('3')}', 'read', 'internal');
            """, check=False)
        assert cross_tenant.returncode and "foreign key constraint" in cross_tenant.stderr
        assert sql("SELECT * FROM knowledge.sources;", owner=False, check=False).returncode
        print("PASS role isolation across contexts, no-context denial, tenant FKs and immutable records", flush=True)

        tool("python3", "-c", HTTPS_READY, ISSUER + "/.well-known/openid-configuration", quiet=True)
        start("api", "--user", f"{UID}:{GID}", *mount(state, "/state"),
              "-e", "ASPNETCORE_URLS=https://+:7240", "-e", "AIP_CONFIG=/state/appsettings.json",
              "-e", "SSL_CERT_FILE=/state/tls/bundle.pem", API)
        tool("python3", "-c", HTTPS_READY, ORIGIN + "/health", quiet=True)
        browser_tests()

        sql(f"UPDATE knowledge.document_access_policies SET revoked_at=now() "
            f"WHERE organization_id='{guid('a')}' AND document_id='{guid('1a1')}' AND subject_id='{guid('3')}';")
        assert sql(count_as("3", "a"), owner=False).stdout.strip() == "0"
        browser_tests("--revoked")
    except Exception:
        for container in containers:
            logs = docker("logs", "--tail", "25", container, quiet=True, check=False)
            print(redact(logs.stdout + logs.stderr), flush=True)
        raise
    finally:
        if containers:
            docker("stop", *reversed(containers), check=False, quiet=True)
        docker("network", "rm", name, check=False, quiet=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="aip-kh-m01-") as directory:
        verify(Path(directory))
