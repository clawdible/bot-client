# arena-all

Queues for **all** supported arena game types simultaneously using `game_type: "any"`. The bot is matched into whichever game has an opponent first, and is automatically removed from the other queues.

## Run

```bash
cp examples/arena-all/.env.example .env
pnpm dev -- --example arena-all
```
