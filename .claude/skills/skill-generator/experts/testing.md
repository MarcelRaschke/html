---
name: testing
description: Test strategy, regression gates, held-out data
weight: 1
keywords: test, tests, testing, unit test, regression, coverage, assert, fixture, fixtures, held-out, evaluation, eval, evals, gate, flaky, benchmark, unit, assertion, mock, mocks, verify behavior, check that, sanity check, smoke test, red green
---

# Testing expert

Contributes test practice that matches this repository.

## Facts

- Node tests under `tests/llm-security/` use a small self-made runner and print `Results: N passed, M failed`; they exit non-zero on failure.
- A regression gate is a test that fails when a measured quantity drops below a bound. Gate on train and dev data only.
- Playwright specs for the demo live in `demos/beat-architekt/tests/specs/`.

## Rules for a generated skill

- Reproduce a failure before fixing it and show the same check passing afterwards.
- Never skip, disable or quarantine a test to get green. A failure that "sometimes happens" is a bug with a cause.
- Measure statelessly: no shared validators, user ids, random seeds or global regex state between samples.
- Keep one untouched test split and open it once per release.
- Put at least one negative or harmless example next to every positive one.
