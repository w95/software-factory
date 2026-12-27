# Vendored files

`superplane/automation-v2.schema.json` is copied unchanged from
[superplanehq/superplane](https://github.com/superplanehq/superplane) at commit `0c79c9d8`
(`pkg/automationspec/`), Apache License 2.0. The tests use it to check the files in
`.superplane/automations/`. Update it when you upgrade SuperPlane.

The published copy leaves `integrations` empty, because SuperPlane fills that part in when it
builds a release. The test adds `github` using the same file's `integrationBinding` shape.
