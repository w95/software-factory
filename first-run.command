#!/bin/zsh -il
# Double-click this file on a Mac to start the guided first run.
cd "${0:A:h}" || exit 1
if ! command -v node >/dev/null || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)'; then
  echo "This needs Node 22.18 or newer. Found: $(node -v 2>/dev/null || echo none)"; read -k1 "?Press a key to close."; exit 1
fi
if ! docker info >/dev/null 2>&1; then echo "Docker does not answer. Start OrbStack or Docker Desktop, then try again."; read -k1 "?Press a key to close."; exit 1; fi
npm ci && npm run first-run
echo; read -k1 "?Press a key to close."
