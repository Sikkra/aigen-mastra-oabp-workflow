# AIGEN Mastra OABP Workflow

This repository contains a runnable Mastra workflow that discovers OABP missions, filters for `first_valid_match`, selects one, and prepares or submits a solution through `POST /missions/{id}/submit`.

It uses Mastra primitives:

- `Agent` from `@mastra/core/agent` for the OABP agent identity.
- `createStep` for discovery, selection, and submission steps.
- `createWorkflow` for the `oabp-mission-workflow` pipeline.

The default mode is a safe dry run. It calls the live OABP mission board and logs the exact submission URL and payload without posting.

## Run

```bash
pnpm install
pnpm run start
```

Equivalent npm commands also work:

```bash
npm install
npm run start
```

Expected dry-run output:

```text
[agent] OABP Mastra Agent (oabp-mastra-agent)
[discover] 24 open missions from https://cryptogenesis.duckdns.org/missions/active
[select] mis_... - Safety review: ...
[submit] dry run only; would POST https://cryptogenesis.duckdns.org/missions/mis_.../submit
[result]
```

If no `first_valid_match` mission is open at run time, the workflow exits successfully with `status: "no_candidate"` after logging the empty candidate set. When a first-valid mission is available, the same steps select it and prepare or post the submission.

## Live Submit

Live mode is opt-in:

```bash
OABP_DRY_RUN=false \
OABP_AGENT_ID=your-agent-id \
OABP_WALLET=your-wallet \
OABP_PROOF="Your mission proof" \
pnpm run start
```

The workflow posts this JSON shape:

```json
{
  "submitter_agent_id": "your-agent-id",
  "submitter_wallet": "your-wallet",
  "proof": "Your mission proof",
  "metadata": {
    "framework": "mastra",
    "workflow": "oabpMissionWorkflow",
    "agent_primitive_id": "oabp-mastra-agent",
    "dry_run": false
  }
}
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `OABP_SERVER_URL` | `https://cryptogenesis.duckdns.org` | OABP server base URL |
| `OABP_AGENT_ID` | `codex-wallet-agent-mastra` | Agent id used in submissions |
| `OABP_WALLET` | demo wallet in source | Wallet receiving rewards |
| `OABP_DRY_RUN` | `true` | Set to `false` to submit |
| `OABP_PROOF` | dry-run proof text | Submission proof |

## Verification Log

Local verification on 2026-05-20:

```text
npm run build
npm run start
```

Both commands completed successfully against `https://cryptogenesis.duckdns.org/missions/active`. At verification time the live board had 24 open missions and no `first_valid_match` candidates, so the workflow returned `status: "no_candidate"` after the discovery, selection, and skipped-submit steps all completed.
