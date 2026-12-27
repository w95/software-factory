# Hidden scenarios

One folder per feature, one file per scenario. **Keep these out of the product repository and
out of any prompt.** An agent that can read a test can satisfy the test instead of the person.

Each step sends one HTTP request to the preview and checks the reply.

- `{{run_id}}` is new on every run. Use it in the data, so fixed answers fail.
- `capture` saves part of a reply for later steps.
- `{{env.ACCEPTANCE_…}}` reads a test credential from the `factory-acceptance` secret.
- JSON checks: a plain value, or `equals`, `contains`, `matches`, `exists`, `min`, `max`, `length`.

Someone other than the building agent writes these. Another AI session may draft them from the
PRD; a person reviews them.
