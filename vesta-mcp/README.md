# vesta-mcp

Connector that lets any Claude chat, phone included, read this repo in full and keep a shared status record for Vesta AI.
Like a library card: one key gets you in, and the card never expires.

- Worker `vesta-mcp`, separate from the app Worker `vesta`. Same Cloudflare account (aglitch).
- Reads GitHub's public pages for `a-ayrapetov/vesta-ai-copy`. No GitHub token, nothing that expires.
- Code is read-only. It writes only its own status record and notes.
- Storage is one Durable Object (`VestaStore`, its own SQLite): the record, the notes, and each unpacked commit. The deploy creates it; nothing to make by hand.
- One secret, `MCP_KEY`. It never expires. Without it the server answers 503 to everything.

## Tools

| Tool | What it does |
|---|---|
| `vesta_start` | Call first. Rules, status record, branches, recent notes, `vesta/HANDOFF.md`, end of `vesta/CHANGES.md` |
| `vesta_branches` | Every branch with head commit, date, title |
| `vesta_log` | Recent commits on a branch |
| `vesta_tree` | Files on a branch with size and kind |
| `vesta_read` | A file or folder on any branch or commit |
| `vesta_search` | Text or regex search across a branch |
| `vesta_diff` | Files that differ between two branches, or a line diff of one file |
| `vesta_status` | The status record: read, write (version pinned), history |
| `vesta_note` | Short dated notes: add, list |

## Deploy from the phone (Cloudflare Workers Builds)

1. Cloudflare dashboard, Workers & Pages, Create, Import a repository: `a-ayrapetov/vesta-ai-copy`.
2. Project name `vesta-mcp`. Root directory (Path) `vesta-mcp`. Deploy command `npx wrangler deploy`. No build command.
3. After it is created: Settings, Build, Branch control, production branch `duet/vesta-mcp`. The next push to that branch deploys.
4. Make a key (1Password generator, 32+ characters, letters and digits). Worker Settings, Variables and Secrets, add Secret `MCP_KEY`.
5. Check: `https://vesta-mcp.aglitch.workers.dev/` shows `vesta-mcp ok`.

## Deploy from a laptop

```powershell
npm install
npx wrangler deploy
npx wrangler secret put MCP_KEY
```

## Connect in Claude

Settings, Connectors, Add custom connector. Name `Vesta`. URL:
```
https://vesta-mcp.aglitch.workers.dev/mcp?key=<the key>
```
If Claude drops the `?key=` part, use `https://vesta-mcp.aglitch.workers.dev/mcp/<the key>` (the gamedev way).
The query form is better: Cloudflare logs drop the query string, they keep the path.

## Test

```
npm test        # 26 tests, no network
npm run check   # types + tests + deploy dry run
```
