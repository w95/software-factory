---
kind: lesson
components: [orders]
stages: [build]
sources: [{ path: services/orders/src/pay.ts }]
review_by: "2027-06-30"
accepted_by: enrike
---
Send an idempotency key with every call to payments. Without it, a retry charges twice.
