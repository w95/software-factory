#!/bin/sh
# Makes opensandbox.yaml again from OpenSandbox's own Helm charts: render.sh FOLDER_WITH_OPENSANDBOX_1.3.1
set -e; here=$(cd "$(dirname "$0")" && pwd); charts=$(cd "$1/manifests/charts" && pwd)
helm() { docker run --rm -v "$charts:/c:ro" -v "$here/charts-values:/v:ro" alpine/helm:3 template "$@" --namespace opensandbox-system; }
{ echo '# OpenSandbox 1.3.1, made from its own Helm charts so that nobody needs Helm. Do not edit: use render.sh.'
  { helm base /c/base -f /v/base.yaml; helm opensandbox-controller /c/controller -f /v/controller.yaml; helm opensandbox-server /c/server -f /v/server.yaml; } | grep -vE '^#( |$)'
} > "$here/opensandbox.yaml"
