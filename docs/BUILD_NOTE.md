# Build note

## What it is

A web app: upload a side-view squat video, get an annotated replay and rep-by-rep findings judged
against the standards in `Document_for_skill.pdf`. Each finding has the criterion and its source
section, a status (meets / does not meet / cannot assess), a timestamp, the measurement, the rule
applied, feedback and uncertainty.

## Architecture (critical path)

1. **Upload** (`UploadStep`): validates type, size (≤300 MB) and duration (≤60 s) in the browser.
2. **Mark the bar** (`MarkBarStep`): the user scrubs to a clear frame and taps the plate (or bar
   end). *Manual step, disclosed.*
3. **Process** (`pose/processVideo.ts`): seeks through the video at 15 fps. On each frame:
   - MediaPipe Pose Landmarker (full model, WebAssembly/WebGL in the browser) returns 33 landmarks
     with visibility scores. They are converted to pixels immediately, because angles computed from
     normalised coordinates are wrong on non-square video.
   - `BarTracker` follows the tapped point with normalised cross-correlation template matching.
     A low match score marks the frame "lost"; positions are never interpolated or invented.
4. **Analyse** (`analysis/analyze.ts`, pure TypeScript, unit-tested):
   - Quality gates: person detected in ≥60% of frames; a side-view check from the on-screen
     shoulder spread (front view → reject; angled → only angle-proof criteria are assessed).
   - Pick the body side facing the camera; measure thigh and foot length (used as units).
   - Reps: smoothed hip height with a hysteresis state machine, then trimmed to the actual
     movement. Dips where the feet move (walk-outs, steps) are discarded and reported.
   - For each rep × criterion: compute the metric, then judge it with values **from the skill
     file**. Missing or low-visibility data → "cannot assess" with the reason.
5. **Present** (`ResultsView`, `overlay.ts`): canvas overlay redrawn per video frame
   (`requestVideoFrameCallback`); clicking a finding pauses the video at the evidence frame.
6. **Optional AI coach** (`server/coach.ts`): Gemini (`gemini-3.5-flash-lite`, or Claude if only
   an Anthropic key is set) gets `SKILL.md`, the skill YAML and the findings, and returns a
   JSON-schema-validated summary. It cannot change verdicts, and the server drops any priority
   that isn't a real, failed criterion. Key order: a key the user pasted in the popup, then
   `GEMINI_API_KEY`, then `ANTHROPIC_API_KEY`.

### Changing a rule live

Tracking doesn't depend on the skill, so the results page has **Re-check with latest standards**:
it reloads `skill/squat-standards.yaml` and re-runs the rule engine on the movement already
tracked, in about a second. Example verified on the DVIDS video: changing `no_pause_bottom`
tolerance from 0.5 to 0.35 s flipped reps 1, 2 and 5 (0.40–0.47 s) to "does not meet" and changed
the headline. Results also include an in-app "How this was assessed" section listing the manual
step, what is automatic, every app assumption (read from the skill), and what happens when
information is missing.

### Reliability

Nothing in processing can wait forever: the model load (GPU, falling back to CPU), every frame
seek (with one retry), and every server call have timeouts. A watchdog turns 30 s without
progress into an error with a Retry button. Processing pauses, with a visible notice, while the
tab is hidden (browsers throttle video decoding in background tabs). Videos that don't report
their length (some WebM) are handled. An error boundary catches rendering bugs.

### The skill

Each criterion cites reference page numbers (1–35, i.e. PDF pages 4–38), found by searching the
extracted PDF text for the criterion's quoted passage. All 15 quotes were checked to appear
verbatim in the PDF.

`skill/squat-standards.yaml` is the reusable, inspectable skill. Each criterion has its source
section and figures, the quoted text, whether it can be assessed from a side view, the metric name,
and the rule. Rule values are split into `document` (from the text) and `app_assumption` (our
tolerance, labelled as such in the UI). `skill/SKILL.md` holds the coach instructions. The server
re-reads the YAML for every analysis, so a rule change takes effect on the next run with no
rebuild.

## Key decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Pose in the browser (MediaPipe JS) | No video upload, no GPU server, zero per-video compute cost, privacy | Speed depends on the user's device (~23 frames/s on an M4) |
| Deterministic rules decide pass/fail; the LLM only explains | Reproducible, testable, and it can't hallucinate thresholds | Less flexible wording; the LLM adds polish, not judgment |
| Tap-to-mark bar + template tracking | Reliable in the time box; no plate-detection model needed | A manual step; tracking is lost if the plate is hidden |
| Borderline depth = "cannot assess" | The model gives the hip joint and knee centre, not the shorts crease and top of the kneecap | Some reps get no depth verdict |
| Angled camera → horizontal criteria "cannot assess" | Projection distorts bar-over-midfoot, back angle and knee position | Fewer results on imperfect videos |
| 15 fps sampling | Enough for squat timing; halves processing time | Pause timing resolution ~0.07 s |

## Assumptions (not from the document)

All are shown in the UI as "App assumption" next to the rule they affect:
- The top of the kneecap is 0.10 thigh-lengths above the knee landmark, and ±0.05 is too close to call.
- Bar within ±0.25 foot-lengths of the midfoot counts as "over the midfoot".
- Bar path sideways travel ≤ 0.30 foot-lengths counts as "vertical".
- Back angle "about 45°" accepts ±15°.
- Knees "just a little" forward of the toes = −0.10 to +0.40 foot-lengths.
- Hip drive: back angle opening > 12° in the first third of the ascent suggests the chest is leading.
- A pause is > 0.5 s within 3% of body height of the lowest point.
- Heel lift > 0.12 foot-lengths.
- Camera level (the document assumes a horizontal floor); one lifter; low-bar back squat.

## Time spent

Started 2026-12-22 ~21:15. Working prototype with tests and difficult-video verification by
~22:25 (~1 h 10 min). Production hardening (timeouts, Gemini coach, key popup, Docker), the live
re-check and in-app disclosure took about another 1 h 30 min on 2026-12-23. Total so far ≈ 2 h 40 min
of active build, excluding breaks. Update with the final figure after the common-sample run.

## Costs

- **Build:** $0 in services (all open-source libraries; the pose model is free).
- **Per video:** $0 compute for analysis (it runs on the user's device). The optional AI coach is
  one Gemini Flash-Lite call (~8k input tokens, a few hundred output): a small fraction of a cent
  per video. Measured latency ~3.5 s (larger Gemini Flash models took ~36 s for the same quality).
- **Hosting:** Vercel free tier (static CDN + one serverless function); Docker/Render as alternatives.

## Known limitations

- Bar tracking on a plain black plate is fragile: on the common sample rep 2 ends up "cannot
  assess" for bar criteria, and the tracked point can sit up to ~45 px above the hub (on the plate)
  even when horizontally accurate. A plate/circle detector would be the next improvement.
- "Foot-length" units come from the model's heel and toe points (~0.7× the shoe), so horizontal
  offsets read larger than in shoe-lengths. The tolerances were set in the same unit, so verdicts
  are consistent, but they have not been validated against expert labels.
- The model's hip and knee points sat ~30–40 px below the true crease and kneecap on the common
  sample. Both shift together, so the depth verdict matched visual inspection, but the absolute
  numbers are not anatomical truth.

- Single-camera 2D pose: landmark placement is approximate, especially for the hip under loose
  shorts, and for joints hidden behind plates or the rack.
- Bar tracking needs a visible, textured plate or bar end; it doesn't re-acquire after long
  occlusions, and only tracks forward from the marked frame.
- Side-view check is heuristic (shoulder spread); unusual builds or camera heights could fool it.
- Rep detection assumes a pause at standing height between reps and planted feet.
- Bar position is not checked against the scapular spine (not measurable; listed as not assessable).
- Thresholds marked "app assumption" are not validated against expert labels.
- Very long or high-resolution videos are slow on low-end phones.
