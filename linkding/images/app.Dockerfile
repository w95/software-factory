# The sandbox for linkding: the coding agent's image with the product's packages already in it,
# because sandboxes have no internet. When uv.lock changes later, the factory adds the difference by itself ("packages" in the
# product file). A new number for the image only makes that quicker again.
FROM factory/claude-code:1
USER root
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_PYTHON_INSTALL_DIR=/opt/python UV_PYTHON_PREFERENCE=managed UV_LINK_MODE=copy
COPY pyproject.toml uv.lock /tmp/product/
RUN cd /tmp/product && uv sync --frozen --no-install-project && rm -rf /root/.cache /tmp/product \
  && chown -R agent:agent /opt/venv
# What builds linkding's scripts and styles for the browser. Only previews use it, see "preview" in the product file.
COPY package.json package-lock.json /opt/web/
RUN cd /opt/web && npm ci --ignore-scripts --omit=dev --no-audit --no-fund && rm -rf /root/.npm
ENV PATH=/opt/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1
USER agent
WORKDIR /work
