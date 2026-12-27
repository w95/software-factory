#!/usr/bin/env bash
# Deploys one pull request. SuperPlane always runs the default branch's copy of this file.
#
# Receives  PREVIEW_REPOSITORY (owner/name), PREVIEW_PR (number), PREVIEW_SHA (commit)
#           plus everything in the "preview-deploy" secret.
# Must      deploy exactly PREVIEW_SHA, make GET /version return it, and print the https
#           address as the last line. Send other output anywhere above it.
set -euo pipefail
echo "deploy-preview.sh is not set up yet: add your deploy commands for ${PREVIEW_REPOSITORY}#${PREVIEW_PR} at ${PREVIEW_SHA}" >&2
exit 1
