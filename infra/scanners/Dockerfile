# The three scanners of the "security-scan" check. Every program is fixed to one version by the
# fingerprint of its file, and the rules by their commit. Nothing is fetched while a scan runs.
FROM node:22-bookworm
RUN set -e; \
  case "$(uname -m)" in \
    x86_64) leaks=x64 leaks_sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb; osv=amd64 osv_sum=57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f; grep=x86 grep_sum=c5c4eaa125fb86348107e90faedee4fb8dfcd69b02eede3d035a7dd798e73a74 ;; \
    aarch64|arm64) leaks=arm64 leaks_sum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080; osv=arm64 osv_sum=883a9bd165b837e92a745ec87d7a307d663420009f553d1a78415a399a7d63fc; grep=aarch64 grep_sum=135a399a546e555f386dec49fd66ccd4a569245d0e304b0109974c98d97470ca ;; \
    *) echo "no scanners for $(uname -m)"; exit 1 ;; \
  esac; \
  get() { curl -fsSL --retry 3 -o "$2" "https://github.com/$1"; echo "$3  $2" | sha256sum -c -; }; \
  get gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_$leaks.tar.gz /tmp/gitleaks.tgz $leaks_sum; \
  get google/osv-scanner/releases/download/v2.8.1/osv-scanner_linux_$osv /usr/local/bin/osv-scanner $osv_sum; \
  get opengrep/opengrep/releases/download/v2.2.0/opengrep_linux_$grep /usr/local/bin/opengrep $grep_sum; \
  tar -xzf /tmp/gitleaks.tgz -C /usr/local/bin gitleaks; chmod 755 /usr/local/bin/*; rm /tmp/gitleaks.tgz; \
  git init -q /tmp/rules; cd /tmp/rules; git fetch -q --depth 1 https://github.com/opengrep/opengrep-rules f1d2b562b414783763fd02a6ed2736eaed622efa; git checkout -q FETCH_HEAD; \
  mkdir -p /opt/scan/rules; for l in bash c clojure csharp dockerfile elixir generic go html java javascript json kotlin php python ruby rust scala swift terraform typescript yaml; do [ ! -d $l ] || cp -r $l /opt/scan/rules/; done; \
  find /opt/scan/rules -type f \( -name '*.test.y*ml' -o ! -name '*.y*ml' \) -delete; rm -rf /tmp/rules
COPY scan.mjs gitleaks.toml osv.toml /opt/scan/
RUN useradd --create-home agent && mkdir /scan && chown agent /scan
USER agent
WORKDIR /scan
