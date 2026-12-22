# Squat Check

Upload a side-view video of barbell squats and get an annotated replay plus rep-by-rep feedback,
judged **only** against the standards in the supplied reference document (`Document_for_skill.pdf`,
"The Squat").

- Tracks shoulder, hip, knee, ankle, heel and toe (MediaPipe Pose, in the browser) and the barbell
  (the user taps the plate once; a template tracker follows it).
- Finds each rep and its bottom position, measures depth, back angle, bar-over-midfoot, bar path,
  knee position, hip drive, pause at the bottom and heel lift.
- Judges each measurement with rules loaded from an editable skill file
  ([`skill/squat-standards.yaml`](skill/squat-standards.yaml)), each citing its source section.
- Says **"cannot assess"** when the video, tracking or camera angle doesn't support a conclusion.
- Optional AI coach summary (Google Gemini by default, or Claude) that explains the findings but cannot
  change verdicts. Works with a server key in `.env`, or users paste their own Gemini key in the
  in-app "AI coach" popup.

## Run locally

Requirements: Node 22+ and a Chromium-based browser or Safari 17+ (Firefox works but is slower).

```bash
npm install          # also downloads the pose model (~9 MB) via postinstall
cp .env.example .env # optional: add GEMINI_API_KEY for the AI coach summary
npm run dev          # web on http://localhost:5173, API on 127.0.0.1:8787
```

**No key is needed to analyse videos.** Keys only enable the AI-written summary.

### Deploy on Vercel (recommended)

The repo is Vercel-ready (`vercel.json` + `api/index.ts`): Vercel serves the built app, pose model
and wasm from its CDN, and runs the Express API as one serverless function with the skill files
bundled in.

1. vercel.com → Add New → Project → import this GitHub repo (no settings to change).
2. Optional: add `GEMINI_API_KEY` under Settings → Environment Variables, then redeploy.

Every push to `main` redeploys. Editing `skill/squat-standards.yaml` and pushing changes the
assessment on the live site. CLI alternative: `vercel login`, then `vercel --prod`.

### Other hosts

```bash
npm run build && npm start          # one Node process serves the app + API on $PORT (default 8787)
# or
docker build -t squat-check . && docker run -p 8787:8787 -e GEMINI_API_KEY=... squat-check
```
`render.yaml` is included for Render as an alternative.

Health check: `GET /api/health`. In production the server binds `0.0.0.0`, sets security headers,
caches the model/wasm/assets long-term, and rate-limits the AI endpoint (10 requests/min per IP).
Any Node or container host works (Render, Fly.io, Railway, Cloud Run): set the env vars below.

Checks: `npm test` (unit tests), `npm run typecheck`, `npm run build`.
Live AI check (costs a fraction of a cent): `npx tsx scripts/coach-smoke.ts`.

### Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Paused while this tab is in the background" | Browsers throttle video decoding in hidden tabs. Keep the tab visible. |
| "Processing stopped responding" / "could not decode" | Unusual codec (e.g. some HEVC/MOV). Convert to MP4 (H.264) or use Chrome. |
| "Could not reach the Squat Check server" | The API isn't running. Start it with `npm run dev`. |
| AI coach says the key was rejected | Fix the key in the "AI coach" popup or in `.env`. |

### Environment variables

| Name | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | No | Server key for the AI coach (preferred provider). |
| `GEMINI_MODEL` | No | Default `gemini-3.5-flash-lite` (~3.5 s per summary). |
| `ANTHROPIC_API_KEY` | No | Used for the coach only if no Gemini key is set. |
| `COACH_MODEL` | No | Claude model (default `claude-opus-5-5`). |
| `PORT` / `HOST` | No | Default 8787; host 127.0.0.1 in dev, 0.0.0.0 in production. |

Without any key, every analysis feature works, and users can still paste their own Gemini key in
the app (kept in that browser tab only, sent only with the coach request, never stored or logged).

## How it works

```
Browser                                                     Node server (Express)
───────                                                     ─────────────────────
UploadStep      validate type/size/duration (≤60 s, ≤300 MB)
MarkBarStep     user taps plate centre (manual step)
processVideo    seek frame-by-frame @15 fps
  ├─ MediaPipe PoseLandmarker → 33 landmarks + visibility
  └─ BarTracker (NCC template match) → plate centre + score
analyze()       quality checks → side → reps → metrics      GET /api/skill  ← skill/squat-standards.yaml
                → rules (values from the skill) → findings                    (re-read every request)
ResultsView     overlay on video, per-rep matrix, evidence   POST /api/coach → Gemini/Claude, schema-validated
```

| Path | What it does |
|---|---|
| `skill/squat-standards.yaml` | The document-derived skill: criteria, reference page numbers (1–35), sections, figures, verbatim quotes, rule values, feedback. **Edit this to change the assessment.** |
| `skill/SKILL.md` | Instructions for the embedded AI coach. |
| `src/analysis/` | Pure TypeScript: landmarks, rep detection, metrics, rule engine, orchestration (unit-tested). |
| `src/pose/` | Browser video processing (MediaPipe) and the bar tracker. |
| `src/overlay.ts` | Draws annotations synced to the video. |
| `server/` | Skill endpoint and AI coach. |

### Changing a rule

Edit a value in `skill/squat-standards.yaml` (e.g. `back_angle_bottom.rule.document.target: 45` →
`60`) and run the analysis again. The skill is fetched fresh for every analysis, so no rebuild or
restart is needed. Invalid YAML is rejected with an error banner naming the bad field. A new
criterion whose `metric` the app doesn't implement shows as "cannot assess" instead of failing.

## Supported input

MP4 / MOV / WebM that the browser can decode, at most 60 s and 300 MB, one lifter, side view, whole
body and plates in frame, camera still and level. The video never leaves the device; only the
numeric findings are sent to the server if the AI coach is enabled.
