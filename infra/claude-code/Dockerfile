# The sandbox image for the claude-code harness. Holds no key and no code. Node, git and Python are in the base.
FROM node:22-bookworm
RUN npm install -g @anthropic-ai/claude-code@2.1.358
RUN useradd --create-home agent && mkdir /work /task && chown agent /work /task
USER agent
WORKDIR /work
