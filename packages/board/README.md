# @venizia/vulcan-board

The VULCAN board: the flows of a project, from its event log and its pull requests. Bun-only.

Install it beside `@venizia/vulcan`, at the same version:

```bash
bun add -d --exact @venizia/vulcan-board@<the version of @venizia/vulcan>
```

You run it through `vulcan board show` and `vulcan board serve`, never on its own:

| Command | What it does |
|---|---|
| `bun node_modules/.bin/vulcan board show` | Write the board as one HTML file, by default `.agents/local/reports/board.html` |
| `bun node_modules/.bin/vulcan board serve` | Serve the board on 127.0.0.1 and push new events to the open page, until Ctrl+C |

The board reads `.agents/local/vulz.db` and never changes it.
