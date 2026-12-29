---
kind: decision
components: [payments, orders]
sources: [{ path: docs/adr/0007-money.md, contains: integer cents }]
accepted_by: enrike
---
Store and send money as integer cents, never as a decimal number.
