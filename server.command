#!/bin/bash
# The factory on the server, from this Mac. It always means the server, never the cluster on this Mac.
# With FACTORY_ON_SERVER=1 it is the server itself, as root: no tunnel, and no page to open. infra/server/factory-deploy uses that.
#   ./server.command                 opens the page. Without a name on the internet: through a tunnel, until you press Ctrl+C or close the window
#   ./server.command status          any of: status events show start decide trial lessons lesson keys tools messages cluster
set -euo pipefail; cd "$(dirname "$0")"
server=root@5.222.201.152; export KUBECONFIG=$HOME/.kube/factory-server.yaml FACTORY_CLUSTER=factory-server
# The factory page's name on the internet, behind the login. To take it off again: FACTORY_PAGE_DOMAIN= ./server.command cluster up
export FACTORY_PAGE_DOMAIN=${FACTORY_PAGE_DOMAIN-factory.solocorp.co}
# The login in front of all names: the team and the application (AUD tag) in Cloudflare Access. Neither is a secret.
export FACTORY_ACCESS_TEAM=vibesite FACTORY_ACCESS_AUDIENCE=1cabc83a77ee27fde118b4b2da15cc371d660ec52fa066d99300d2f44027c6de # gitleaks:allow
# Nobody signs in to the gateway with its own key any more. The personal account is enrike@factory.local, password in gateway-admin.key.
export FACTORY_GATEWAY_SHARED_LOGIN=${FACTORY_GATEWAY_SHARED_LOGIN-off}
# The gateway's name on the internet, behind the same login. To take only it off again: FACTORY_GATEWAY_DOMAIN= ./server.command cluster up
export FACTORY_GATEWAY_DOMAIN=${FACTORY_GATEWAY_DOMAIN-${FACTORY_PAGE_DOMAIN:+gateway.solocorp.co}}
# The vault's name on the internet, behind the same login and then its own. To take only it off again: FACTORY_VAULT_DOMAIN= ./server.command cluster up
export FACTORY_VAULT_DOMAIN=${FACTORY_VAULT_DOMAIN-${FACTORY_PAGE_DOMAIN:+vault.solocorp.co}}
# Claude's way in (MCP), with a name and an application of its own in Cloudflare Access. The AUD tag is no secret. Empty: it is off.
# To take only it off again: FACTORY_MCP_DOMAIN= ./server.command cluster up
mcp=a47b446d662f8a10edbec81460122a20cbd297c9f28db6facf1f58e88d81fdaf # gitleaks:allow
export FACTORY_MCP_DOMAIN=${FACTORY_MCP_DOMAIN-${mcp:+${FACTORY_PAGE_DOMAIN:+mcp.solocorp.co}}}; export FACTORY_MCP_AUDIENCE=${FACTORY_MCP_DOMAIN:+$mcp}
# Previews are on when this file is there, next to the keys and never in Git: FACTORY_PREVIEW_DOMAIN=... and FACTORY_PREVIEW_AUDIENCE=..., a line for each.
own=${FACTORY_HOME:-$HOME/.software-factory}/preview.env; if [ -z "${FACTORY_PREVIEW_DOMAIN+set}" ] && [ -s "$own" ]; then set -a; . "$own"; set +a; fi
on_server=${FACTORY_ON_SERVER:-}
if [ -n "$on_server" ]; then
  # The cluster's own access file, under the name that everything here uses.
  mkdir -p "$HOME/.kube"; (umask 077; cat "${FACTORY_K3S_CONFIG:-/etc/rancher/k3s/k3s.yaml}" > "$KUBECONFIG"); kubectl config rename-context default factory-server >/dev/null
fi
kube() { kubectl --context factory-server "$@"; }
answers() { kube get --raw /readyz --request-timeout=5s >/dev/null 2>&1; }
if [ "${1:-page}" = page ] && [ -z "$on_server" ] && [ -n "$FACTORY_PAGE_DOMAIN" ]; then
  # Cloudflare's login is the only way in, so there is no tunnel. FACTORY_NO_OPEN is for tests.
  [ -n "${FACTORY_NO_OPEN:-}" ] || open "https://$FACTORY_PAGE_DOMAIN"
  echo "The page of the factory: https://$FACTORY_PAGE_DOMAIN"; exit 0
fi
children=(); trap 'for c in ${children[@]+"${children[@]}"}; do kill "$c" 2>/dev/null || true; done' EXIT; trap 'exit 0' INT TERM HUP
if ! answers; then
  [ -z "$on_server" ] || { echo "The cluster does not answer."; exit 2; }
  ssh -N -o BatchMode=yes -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -L 127.0.0.1:6444:127.0.0.1:6443 "$server" & children+=($!)
  for _ in $(seq 20); do answers && break; sleep 0.5; done
  answers || { echo "The server does not answer."; exit 2; }
fi
case "${1:-page}" in
  page)
    [ -z "$on_server" ] || { echo "The page opens on your own computer, not on the server."; exit 2; }
    kube port-forward -n factory --address 127.0.0.1 svc/web 4400:80 >/dev/null & way=$!; children+=("$way")
    for _ in $(seq 20); do kill -0 "$way" 2>/dev/null || { echo "Port 4400 is in use, or the page is not running."; exit 2; }; curl -fsS -m 2 http://localhost:4400/healthz >/dev/null 2>&1 && break; sleep 0.5; done
    # The link has a key in it, so it is opened and not shown.
    [ -n "${FACTORY_NO_OPEN:-}" ] || open "http://localhost:4400/?key=$(cat "${FACTORY_HOME:-$HOME/.software-factory}/web.key")"
    echo "The page of the factory on the server is open at http://localhost:4400. Press Ctrl+C to close the way to it."
    wait "$way" ;;
  status|events|show|start|decide|trial|lessons|lesson|keys|tools|messages|cluster)
    # Images are built on the server, for its kind of processor, and then given to its cluster.
    if [ "$1" = cluster ] && [ -n "$on_server" ]; then unset DOCKER_HOST; export FACTORY_LOAD_IMAGE="bash -o pipefail -c 'docker save \"\$1\" | k3s ctr images import -' bash \"\$1\""
    elif [ "$1" = cluster ]; then export DOCKER_HOST=ssh://$server FACTORY_LOAD_IMAGE="ssh -o BatchMode=yes -o StrictHostKeyChecking=yes $server \"set -o pipefail; docker save \$1 | k3s ctr images import -\""; fi
    node src/cli.ts "$@" --cluster --context factory-server $([[ " $* " == *" --root"* ]] || echo "--root linkding") ;;
  *) echo "Not a command for the server: $1"; exit 2 ;;
esac
