# Agent License

**Cryptographically signed agent-to-tool licenses verified outside the agent by an independent Cedar policy checkpoint, OpenID AuthZEN, and an append-only Merkle decision log.**

- **Live Site & Interactive Spec (no setup):** https://agent-license-seven.vercel.app/
- **Companion Multi-Hop A2A Composition:** [mlescaille/a2a-auth-broker](https://github.com/mlescaille/a2a-auth-broker) (deployed live on Cloudflare Workers)
- **Byte-Level Format Spec:** [spec/LICENSE-FORMAT.md](spec/LICENSE-FORMAT.md)

![Agent License site showing a signed user_goal agent credential verified outside the agent](docs/screenshot.png)

---

## Try It in Two Minutes

### No setup: browse the live site and spec
Open https://agent-license-seven.vercel.app/ to explore the license model, interactive credential card, CLI reference, and OpenID AuthZEN checkpoint flow.

### Run locally (30-second CLI walkthrough + end-to-end demo)
Requires Node.js 22+ and pnpm 9:

```sh
git clone https://github.com/mlescaille/agent-town.git
cd agent-town
pnpm install
pnpm test
pnpm demo
```

`pnpm demo` boots all five local services (issuer, checkpoint, Cedar PDP, Merkle log, upstream tool), runs 11 live allow/deny/delegation/tamper checks, and finishes with `demo: ok`.

Try issuing and dry-running a signed license directly from the CLI:

```sh
pnpm exec agentlicense keys init
pnpm exec agentlicense issue \
  --user alice \
  --agent planner \
  --mandate user_goal \
  --goal "Summarize the primary calendar" \
  --actions calendar.read,calendar.create \
  --locations calendar:primary \
  --budget 10 \
  --ttl 3600 > license.jwt
pnpm exec agentlicense check \
  --license "$(cat license.jwt)" \
  --action calendar.read \
  --location calendar:primary \
  --why "Reading today's events is how the summary gets its facts."
```

Or wrap `fetch` in TypeScript with `@agentlicense/sdk` (full runnable file in [examples/sdk-quickstart/main.mjs](examples/sdk-quickstart/main.mjs)):

```ts
import { licensed } from "@agentlicense/sdk";

const call = licensed(fetch, {
  license,
  agentPrivateKey,
  checkpoint: "http://127.0.0.1:43122",
  why: "Reading the calendar is how the summary is produced.",
});
```

---

## What It Does

An issuer signs a compact Ed25519 JWS license naming the agent, the user, the authority basis (`direct_request`, `user_goal`, or `agent_initiated`), the allowed actions/locations, and the call budget. Each tool call carries that license plus a fresh agent-signed justification. An external **Checkpoint** verifies the signatures, originating user-request hash, delegation attenuation (`act` chain), replay protection, and a **Cedar** policy over **OpenID AuthZEN 1.0**, appends every allow or deny decision to an append-only **Merkle log**, and forwards the call to the upstream tool only on `allow`.

| Authority Basis | Meaning |
| :--- | :--- |
| `direct_request` | The user asked for one exact action and location. |
| `user_goal` | The user set a goal; the agent picks calls inside the granted scope and budget. |
| `agent_initiated` | The agent acts on its own inside a fixed read-only ceiling (writes forbidden by Cedar). |

```mermaid
sequenceDiagram
  participant User
  participant Issuer
  participant Agent
  participant Checkpoint
  participant PDP as Cedar PDP
  participant Log as Merkle Log
  participant Tool
  User->>Issuer: signed request
  Issuer->>Agent: license JWS
  Agent->>Checkpoint: license + signed justification
  Checkpoint->>PDP: OpenID AuthZEN evaluation
  PDP-->>Checkpoint: allow or deny
  Checkpoint->>Log: append decision
  Checkpoint->>Tool: forward only if allowed
```

---

## Design Tradeoffs & What I Would Change at Scale

- **External checkpoint enforcement over in-agent guardrails:** Prompt instructions and tool-wrapper hooks running inside the agent process share the agent's failure domain. Separating issuer, checkpoint, Cedar PDP, and Merkle log guarantees the calling agent can never forge its own grant or skip logging.
- **Three explicit authority types + signed justifications over coarse OAuth scopes:** Standard OAuth scopes say *what* an API permits, while Agent License also records *under whose authority* (`direct_request` vs. `user_goal` vs. `agent_initiated`) and requires the justification basis to match the granted authority before Cedar evaluates the call.
- **Localhost prototype (`127.0.0.1`) with serialized in-memory state:** Keeping budgets (`calls` Map), justification replay (`seen` Set), and Ed25519 keys local lets the entire protocol run in milliseconds with zero cloud dependencies, with bounded timeouts (`AbortSignal.timeout`) on the PDP, decision log, and upstream calls so a slow downstream never deadlocks the checkpoint.
- **What I would change at scale:** Replace in-memory budget/replay state and the single-process promise queue with distributed atomic storage (such as Cloudflare Durable Objects, demonstrated in [`a2a-auth-broker`](https://github.com/mlescaille/a2a-auth-broker), or Redis/Spanner with TTLs), upgrade signatures to hybrid post-quantum (`MLDSA65-Ed25519`) backed by HSM/KMS keys, place the checkpoint in front of real MCP/HTTP tool gateways with mTLS, and replicate Merkle tree heads to an independent transparency witness.

---

## Docs & Repository Layout

| Path | Role |
| :--- | :--- |
| `packages/cli` | The `agentlicense` CLI (`keys`, `issue`, `inspect`, `check`, `dev`) |
| `packages/sdk` | `licensed(fetch)` wrapper for agent tool calls |
| `packages/core` | Compact JWS signing/verification, monotonic attenuation, Merkle proofs |
| `services/` | Independent Issuer, Checkpoint, Cedar AuthZEN PDP, and Merkle Log servers |
| `policies/mandates.cedar` | Cedar policy evaluated by the PDP |
| `examples/demo` | End-to-end 11-scenario walkthrough (`pnpm demo`) |
| `site/` | Static landing page and rendered docs (`site/llms.txt`, `site/sitemap.xml`) |
| `docs/` | [Quickstart](docs/quickstart.md), [Concepts](docs/concepts.md), [CLI](docs/cli.md), [SDK](docs/sdk.md), [Checkpoint](docs/checkpoint.md), [FAQ](docs/faq.md), [Roadmap](ROADMAP.md) |

*(Note: this repository is a reference prototype and binds `agentlicense dev` to `127.0.0.1`.)*
