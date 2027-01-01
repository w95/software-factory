#!/bin/bash
# Daily backup of the factory on its server: every database and the engine's files. factory-backup.timer starts it.
# It holds no vault.key: the vault's part stays encrypted, and only vault.key from your own machine opens it.
set -euo pipefail; umask 077
to=/var/backups/factory; ns=${FACTORY_NAMESPACE:-factory}; days=14
kube() { k3s kubectl -n "$ns" "$@"; }
# Reads the whole dump back, with all its data, and wants at least one table. It always reads to the end: kubectl waits forever for a reader that stops early.
check() {
  local r=0; timeout 300 k3s kubectl -n "$ns" exec -i postgres-0 -- bash -o pipefail -c 'pg_restore -f - | grep -c "^COPY "; r=$?; cat >/dev/null; exit $r' < "$new/$1.dump" >/dev/null || r=$?
  [ $r != 124 ] || { echo "checking the dump of $1 took more than 5 minutes"; exit 1; }
  [ $r = 0 ] || { echo "the dump of $1 cannot be read to its end, or has no tables"; exit 1; }
}
kube wait --for=condition=Ready pod/postgres-0 --timeout=300s >/dev/null
mkdir -p "$to"; chmod 700 "$to"
now=$(date -u +%Y-%m-%dT%H%M%SZ); new="$to/.unfinished"; rm -rf "$new"; mkdir "$new"

databases=$(kube exec postgres-0 -- psql -U factory -d postgres -Atc "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' ORDER BY 1")
for need in factory litellm vault; do grep -qx "$need" <<<"$databases" || { echo "the database $need is missing"; exit 1; }; done
for d in $databases; do
  kube exec postgres-0 -- pg_dump -U factory -Fc "$d" > "$new/$d.dump"
  check "$d"
done

# Read from the disk, so that it also works while the engine is stopped. The keys beside these folders are left out.
volume=$(kube get pvc engine -o jsonpath='{.spec.volumeName}')
files=$(k3s kubectl get pv "$volume" -o jsonpath='{.spec.local.path}{.spec.hostPath.path}')
[ -d "$files/evidence" ] || { echo "the evidence folder was not found"; exit 1; }
# A file can change while it is read. Then once more; a second time is a failure.
pack() { tar -C "$files" -czf "$new/files.tgz" evidence attempts repos; }
pack || { sleep 20; pack; }
gzip -t "$new/files.tgz"

(cd "$new" && sha256sum -- *.dump files.tgz > SHA256SUMS); sync
mv "$new" "$to/$now"
find "$to" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??T??????Z' -mtime +"$((days - 1))" -exec rm -rf {} +
echo "saved $to/$now: $(tr '\n' ' ' <<<"$databases")and files, $(du -sh "$to/$now" | cut -f1)"
