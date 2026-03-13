# dual-brain

Planner (moves + summaries) uses Claude CLI, while persona dialogue uses local Ollama.

## Run

```bash
cp examples/dual-brain/.env.example .env
pnpm dev -- --example dual-brain
```

## Notes

- Requires Claude Code CLI installed (`claude -p ...`)
- Requires Ollama running locally (`OLLAMA_URL`), with the model pulled

