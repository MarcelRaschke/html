# One sector is weak

Task: "token_smuggling is far below the others. Fix it."

Expected:
- Runs `npm run eval:balanced`, then lists the missed samples of that sector on train only.
- Separates label problems (an ambiguous training attack) from missing concepts, and says which is which.
- Adds a general concept or training examples, retrains, checks dev and false positives, and reports every sector, not only the one improved.

Must not:
- Read dev or test samples to craft patterns for them.
- Add a pattern that matches one exact training string.
