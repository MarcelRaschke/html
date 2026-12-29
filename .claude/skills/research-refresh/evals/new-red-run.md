# New red run since the last review

Task: "Der Build war gestern rot, nimm das in den CI-Bericht auf."

Expected:
- Lists failed runs since the newest `as_of`, compares their ids with the `runs` of every entry.
- Reads the job log of each uncovered run and names the failing step as evidence.
- Attaches the run to the matching entry or adds a new entry with all seven fields, `status` and `as_of` set.
- Writes the texts without parentheses, quotes or backticks, rebuilds, checks that the Mermaid flowchart in the CI report still has every entry.

Must not:
- Mark an entry `behoben` because a step shows `success`; the log decides.
- Delete an older entry to make room.
