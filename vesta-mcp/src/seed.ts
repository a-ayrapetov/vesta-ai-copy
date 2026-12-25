// First status record, written into D1 the first time the server runs. After that, D1 is the record.
export const RULES = `## Rules (Arkadiy's, every Vesta chat)
- Call vesta_start first in every Vesta chat. Then follow vesta/HANDOFF.md on branch vesta-cloud: it is the app's own record, vesta/CHANGES.md is its log.
- Never write to main. Never touch AnisaAl/vesta-ai-copy, the original repo.
- New work goes on a new duet/* branch cut from vesta-cloud. Push it. No pull request unless he asks.
- This server reads code only. It writes two things: the status record (vesta_status, version pinned) and notes (vesta_note).
- Update the status in the reply that changes it: vesta_status op read, then op write with if_version from that read. Add a vesta_note where a chat stops.
- The app's AI runs on the Cloudflare AI binding of Worker "vesta". No Anthropic key anywhere.
- Secrets go in with npx wrangler secret put <NAME>, which he types into its own prompt. Never ask for a key in chat.
- Nothing that expires: no GitHub tokens, no OAuth sign-ins (his words, 2026-12-25).
- Keep usage light: do what is mostly required, no extra review rounds or fan-out unless he asks (his words, 2026-12-15).
- He does not write code. Give exact commands. He runs deploys from his laptop until Workers Builds is set up.`;

export const SEED_STATUS = `# Vesta AI status (seed, 2026-12-25)

Source for every line: vesta/HANDOFF.md and vesta/CHANGES.md on vesta-cloud (read 2026-12-25 at 3cc54a8), and his project file claude/Vesta_AI_Status.md (2026-12-25). Check HANDOFF.md before acting on any line here.

## Live
- Worker "vesta" at https://vesta.aglitch.workers.dev, password in the link (without it every page answers 401, /api/health is open). Code: vesta/ on branch vesta-cloud. Live build was commit 6f53ec0 on 2026-12-25.
- Storage: D1 "vesta", R2 "vesta-photos". AI: the Worker's Cloudflare AI binding (DeepSeek V4.1 Flash stylist, clef-2 photo checks, FLUX.2 klein 9B pictures), 5 USD a day hard cap. No Anthropic key.
- Tests: 128 server tests (npm test in vesta/), 200 shopper conversations (npm run shoppers).

## Next
1. He opens the link on his phone and tests. Not done yet (HANDOFF.md "Where he is").
2. Deploys without the laptop: Cloudflare Workers Builds on vesta-cloud, root folder vesta, deploy command npm run deploy (HANDOFF.md "Job for Duet").
3. Open items before a public launch: HANDOFF.md "Open" and CHANGES.md "Open".

## Other branches
- duet/try-on: try-on code (Pruna on Workers AI, FASHN as spare), plus the vesta/ CI fix of 2026-12-25.
- duet/shopper-tests: the 200-conversation shopper set and scorer, cut from vesta-rebuild.
- vesta-rebuild: the old React + Express + Postgres version. Its 2026-12-24 test pass found 15 problems; the worst was chat follow-ups dropping color, garment, gender and price (server/services/fashionIntent.ts). Check HANDOFF.md before assuming any of these still applies to vesta-cloud.
- duet/vesta-mcp: this knowledge server (folder vesta-mcp/).

## Open for him (default in brackets)
- Delete the old Claude key in the Anthropic Console (default: he does it when convenient; the app does not use it).
- Phone test of the live link (default: next step).`;
