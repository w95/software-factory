#!/bin/bash
# Installs gVisor on a k3s server, or replaces its version. Run it there as root, once, before "cluster up". It restarts k3s:
# running pods go on, but the cluster does not answer for a moment. The version is fixed by the fingerprint of its file.
set -euo pipefail; umask 022
version=20261229
case "$(uname -m)" in
  x86_64) sum=f3e2c883e2b62cfebc322c339501d77f78f554542a8f39161638f835b7bcea2d24ced2cbce61b6f3b9bf754bf46e9ff452fbb1cdf7e9f9e8a4bf5dac0327c16e ;;
  *) echo "no fingerprint for $(uname -m) yet"; exit 1 ;;
esac
command -v k3s >/dev/null || { echo "k3s is not installed here"; exit 1; }
settings=/var/lib/rancher/k3s/agent/etc/containerd
grep -q 'config-v3.toml.d/\*.toml' "$settings/config.toml" || { echo "this k3s does not read $settings/config-v3.toml.d"; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/gvisor.tar.bz2" "https://storage.googleapis.com/gvisor/releases/release/$version/$(uname -m)/gvisor.tar.bz2"
echo "$sum  $work/gvisor.tar.bz2" | sha512sum -c - >/dev/null
# With Python, because a fresh Ubuntu server has no bzip2.
python3 -I -c 'import bz2, shutil, sys; shutil.copyfileobj(bz2.open(sys.argv[1]), open(sys.argv[2], "wb"))' "$work/gvisor.tar.bz2" "$work/gvisor.tar"
mkdir "$work/new"; tar -xf "$work/gvisor.tar" -C "$work/new" --no-same-owner
# runsc looks for its parts in the folder beside it.
mkdir -p /usr/local/bin/gvisor-bin
install -m 755 "$work"/new/gvisor-bin/* /usr/local/bin/gvisor-bin/
install -m 755 "$work/new/runsc" "$work/new/containerd-shim-runsc-v1" /usr/local/bin/
mkdir -p "$settings/config-v3.toml.d"
cat > "$settings/config-v3.toml.d/gvisor.toml" <<'T'
[plugins.'io.containerd.cri.v1.runtime'.containerd.runtimes.runsc]
  runtime_type = "io.containerd.runsc.v1"
T
systemctl restart k3s
for _ in $(seq 60); do k3s kubectl get --raw /readyz >/dev/null 2>&1 && { runsc --version | head -1; echo "gVisor is installed. \"cluster up\" checks that it works."; exit 0; }; sleep 2; done
echo "k3s does not answer after its restart. To undo: rm $settings/config-v3.toml.d/gvisor.toml; systemctl restart k3s"; exit 1
