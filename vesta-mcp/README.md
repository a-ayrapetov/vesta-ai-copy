# vesta-mcp

Connector that lets any Claude chat, phone included, read this repo in full and keep a shared status record for Vesta AI.
Like a library card: one key gets you in, and the card never expires.

- Worker `vesta-mcp`, separate from the app Worker `vesta`. Same Cloudflare account (aglitch).
- Reads GitHub's public pages for `a-ayrapetov/vesta-ai-copy`. No GitHub token, nothing that expires.
- Code is read-only. It writes only its own status record and notes, in its own D1 database `vesta-mcp`.
- Each commit is unpacked once and cached in R2 bucket `vesta-mcp-cache`.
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

## Deploy (laptop, PowerShell, inside this folder)

```powershell
npm install
npx wrangler deploy
```
The first deploy creates the D1 database and the R2 bucket. Then make the key and keep it in 1Password:
```powershell
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
npx wrangler secret put MCP_KEY
```
Paste the key at the prompt. Check: `https://vesta-mcp.aglitch.workers.dev/` shows `vesta-mcp ok`.

## Connect in Claude

Settings, Connectors, Add custom connector. Name `Vesta`. URL:
```
https://vesta-mcp.aglitch.workers.dev/mcp?key=<the key>
```
If Claude drops the `?key=` part, use `https://vesta-mcp.aglitch.workers.dev/mcp/<the key>` (the gamedev way).
The query form is better: Cloudflare logs drop the query string, they keep the path.

## Test

```
npm test        # 25 tests, no network
npm run check   # types + tests + deploy dry run
```
