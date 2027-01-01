# The sandbox image for the claude-code harness. Holds no key and no code. Node, git and Python are in the base.
FROM node:22-bookworm
RUN npm install -g @anthropic-ai/claude-code@2.1.358
# A browser, because sandboxes have no internet to fetch one: the factory opens prototypes and built screens in it, and agents look at their own work.
# Debian keeps only its newest Chromium, so its version is the one of the day the image was built. What drives it is in src/runner/browser.mjs.
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /opt/browser --ignore-scripts --no-audit --no-fund --save-exact playwright-core@1.66.1 axe-core@4.14.1 && rm -rf /root/.npm
RUN useradd --create-home agent && mkdir /work /task && chown agent /work /task
USER agent
WORKDIR /work
