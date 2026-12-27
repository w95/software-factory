# Features

One file per feature, named `<id>.yaml`. Copy `examples/features/shared-notes.yaml` to start.
Write it from the approved PRD, before any code.

| Status | Meaning |
| --- | --- |
| `planned` | Being written; missing scenarios are only a note |
| `building` | Every criterion needs a hidden scenario or a `manual` reason |
| `live` | Set `released_at`; the review starts `review_after_days` later |
| `retired` | Removed from the product |
