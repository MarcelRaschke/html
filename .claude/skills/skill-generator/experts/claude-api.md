---
name: claude-api
description: Calling the Claude API from Python with the official SDK
weight: 1
keywords: claude api, anthropic, sdk, messages api, python, refusal, truncated, adaptive thinking, effort, api key, credentials, llm call, model id, prompt, prompts, model call, api call, llm, language model, completion, tokens, streaming, anthropic sdk, rate limit, send a prompt, claude
---

# Claude API expert

Contributes repo facts from `tools/claude-api-python/` for skills that call the Claude API.

## Facts

- `claude_request.py` sends one prompt with the official `anthropic` SDK (`anthropic>=1.0,<2`), adaptive thinking and `effort=high`. Refusals and truncated answers are reported as errors; `main()` shows the error chain from the most specific to the general class.
- Tests use a fake client, so they need neither network nor an API key.
- Credentials come from the environment (`ANTHROPIC_API_KEY`, or `ant auth login`), never from code.

## Commands

```bash
cd tools/claude-api-python && python3 -m unittest -v
```

## Gotchas

- Check model ids and parameters in the current documentation before using them; do not copy them from memory.
- Treat model output as untrusted input in every downstream step.
