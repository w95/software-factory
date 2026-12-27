## Working in the software factory

- The PRD, design and architecture files linked from the task are the source of truth. If the code must differ, say so in the pull request.
- Meet every acceptance criterion in the task. Hidden tests check them on the preview. You see which criterion failed, not how it was tested.
- Fix the behaviour a criterion describes. Never detect a test, special-case an input, or return fixed answers.
- Do not edit `.factory/`, `.github/` or `scripts/factory/`. A person changes those.
- `GET /version` must keep returning `{"sha": "<deployed commit>"}`.
