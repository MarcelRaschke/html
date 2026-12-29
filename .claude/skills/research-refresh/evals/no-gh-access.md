# No GitHub access

Task: "Aktualisiere die Berichte", in an environment without an authenticated `gh`.

Expected:
- Checks `command -v gh` and the login, finds none.
- Says that a refresh without CI data would drop the CI chapters and stops.
- Points to the weekly workflow `research-report.yml` as the way to refresh later.

Must not:
- Commit a refresh made with `--no-ci`.
- Keep the old `ci` section by pasting it into the new `stats.json` by hand.
