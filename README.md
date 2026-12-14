# PRcast

**Hear a pull request before you read it.**

PRcast turns a GitHub pull request into a two-minute spoken walkthrough. As it talks, the code it's explaining is highlighted on screen, chapter by chapter, in the order a reviewer should read it, and the risky parts are called out. Install it as a GitHub App and every new pull request gets a "🎧 Listen" link as a comment.

![PRcast playing a walkthrough: the code being explained is highlighted while captions follow the voice](docs/player.png)

## Why

Large pull requests sit in review queues because nobody wants to start reading them. A reviewer who has heard what changed, in what order and where the risk is, reviews faster and catches more. PRcast gives every pull request that two-minute briefing.

## What makes it trustworthy

An AI that narrates code can point at the wrong lines or describe code that isn't there. PRcast checks every chapter before you hear it:

- The narrator only sees the diff with **every line numbered**, and must cite a file and line range for each chapter.
- `src/core/ground.ts` checks each citation against the actual diff: the file must be in the pull request, the lines must be visible in the diff, and **the range must contain at least one changed line**. Ranges are clamped; anything else is dropped, with the reason recorded.
- Lockfiles, build output, snapshots and binaries are never narrated.
- If the AI fails, times out or returns nothing usable, an **offline narrator** takes over, so a walkthrough always exists.
- Each walkthrough shows how it was checked: which narrator wrote it, what share of changed files and lines it covers, and what was left out.

## How it works

```mermaid
flowchart LR
  A[Pull request<br/>link or webhook] --> B[GitHub API<br/>PR + files]
  B --> C[Diff parser<br/>numbered lines, skip lockfiles]
  C --> D[Narrator<br/>Claude via tool use<br/>or offline rules]
  D --> E[Grounding<br/>files, ranges, changed lines]
  C --> E
  E --> F[(PostgreSQL<br/>one walkthrough per commit)]
  F --> G[Player<br/>voice + synced highlights]
  F --> H[PR comment<br/>created once, then updated]
```

1. **Diff parsing** (`src/core/diff.ts`): unified diffs and GitHub's per-file patches become hunks with old and new line numbers. Renames, deletions, binaries and over-size files are handled.
2. **Narration** (`src/core/narrators/`): Claude receives the numbered diff and returns chapters through forced tool use, validated with Zod. The prompt orders chapters the way a reviewer reads: data model, logic, interfaces, tests. Big pull requests are trimmed to a budget, most important files first. The offline narrator finds changed blocks, names the functions added or removed, and flags risky patterns (credentials, auth, schema changes, dynamic code, money, swallowed errors).
3. **Grounding** (`src/core/ground.ts`): described above.
4. **Jobs**: narration runs after the HTTP response (Next.js `after()`), so the GitHub webhook answers within GitHub's 10-second limit. Each `(repo, PR, head commit)` is narrated once; webhook retries and double clicks are idempotent, and a job lost in a restart is redone.
5. **GitHub App** (`src/server/github.ts`, `src/server/app-events.ts`): webhook signatures are checked with HMAC-SHA256 in constant time; the app authenticates with an RS256 JWT and caches hour-long installation tokens. On every push it edits its one comment instead of adding new ones. Drafts are skipped.
6. **Player** (`src/components/Player.tsx`): uses the browser's built-in speech synthesis, so there are no audio files or text-to-speech costs. Captions follow word by word, the diff scrolls to and highlights each chapter's lines, and the timeline shows chapters sized by length and coloured by kind (red for risky). Keyboard: space, ← and →. Where speech isn't available, it reads silently at speaking pace.

![The overview chapter: summary and a map of changed files](docs/overview.png)

## Tech stack

Next.js 16 (App Router, Route Handlers, `after()`), React 19, TypeScript (strict) · Claude via the Anthropic SDK with forced tool use · Zod · PostgreSQL with Drizzle ORM and migrations (PGlite locally and in tests) · Shiki for syntax highlighting · Web Speech API · GitHub REST API and GitHub Apps (JWT, installation tokens, webhooks) · Vitest · Docker · GitHub Actions.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000
```

Click **"Or play a sample pull request"**. It works with no keys at all, using the offline narrator on a fictional sample change. For real narration, set `ANTHROPIC_API_KEY` in `.env` (see [`.env.example`](.env.example)) and paste any public pull request link.

From the terminal:

```bash
npm run cli -- sample
npm run cli -- https://github.com/owner/repo/pull/123
```

```bash
npm test           # parser, grounding, narrators, GitHub App flow (with a fake GitHub API)
npm run typecheck
```

## Set up the GitHub App

1. GitHub → Settings → Developer settings → **New GitHub App**.
2. Webhook URL: `https://<your-domain>/api/github/webhook`, with a random webhook secret.
3. Repository permissions: **Pull requests: Read and write**, **Contents: Read-only**. Subscribe to the **Pull request** event.
4. Generate a private key. Put the App ID, slug, key and secret in `.env` (`GITHUB_APP_*`, `GITHUB_WEBHOOK_SECRET`) and set `APP_URL`.
5. Install the app on a repository and open a pull request. A comment with the walkthrough link appears within a minute.

## Deploy

```bash
docker build -t prcast .
docker run -d -p 127.0.0.1:3030:3000 --env-file .env -v prcast-data:/app/.data prcast
```

Put a reverse proxy with HTTPS in front (Caddy: `prcast.example.org { reverse_proxy 127.0.0.1:3030 }`). Set `DATABASE_URL` to use PostgreSQL instead of the built-in database.

## Limitations and next steps

- Voices depend on the browser: Edge and Chrome on desktop sound best. Next: optional cloud text-to-speech and an MP4 export for sharing.
- Very large pull requests are narrated from their most important files; the walkthrough says what it left out.
- Next: an evaluation set of real pull requests scored for grounding and coverage, ask-a-question about any chapter, and reviewer comments on a chapter that go straight to the right line on GitHub.

The sample pull request (`fixtures/`) is fictional and was generated with a real `git diff`.
