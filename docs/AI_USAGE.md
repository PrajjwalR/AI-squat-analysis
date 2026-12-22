# How AI was used

## Delegated to the AI agent (Claude Code)

- Reading the assignment and the reference text, and drafting the criteria list with citations
  and side-view assessability.
- Choosing the stack. The first instinct was Python; switched to TypeScript after the owner
  pointed out they work in JavaScript and the assignment allows any stack.
- Writing the code: skill schema, analysis engine, bar tracker, React UI, server, tests.
- Running the app in Chrome against real footage and inspecting the results.

## Inspected / verified by hand

- Every criterion in the skill against the source text: which numbers are in the document
  ("about 45°", "about 30°", hip crease below top of patella) and which are app assumptions.
- Detected rep bottoms against extracted video frames (`evidence/frames/bottoms.png`).
- Overlay placement at rep bottoms (joints, depth line, bar marker, midfoot line).
- Unit tests built on a synthetic lifter with known geometry, so measurements can be checked
  exactly (deep vs half squat, borderline depth, back angle, bar drift, pause, walk-out,
  front view, angled camera, skill edits changing verdicts).

## Mistakes caught and corrected

1. **A walk-out was counted as a failed rep and drove the headline.** On the DVIDS video the
   first "rep" (8.3 s) was the lifter ducking under the bar to unrack it. It was the only depth
   failure, so the app told the user "main thing to work on is depth". Caught by extracting the
   frame at each detected bottom. Fix: a rep must keep the feet planted (ankle travel ≤ 0.5
   foot-lengths), and dropped movements are reported to the user.
2. **The fix then dropped a real rep.** The rep window started at the highest hip point, which
   fell during the walk back from the rack, so the "feet moved" check caught the walk instead of
   the squat. Fix: trim each rep to the actual descent and ascent (`tightenRep`), with a test.
3. **Angled camera produced confident but meaningless bar results.** The app only *warned* about
   the angle, then reported "bar not over midfoot" from a rear-oblique camera, where the bar end
   projects far from the foot even when balanced. Fix: criteria declare
   `needs_true_side_view` in the skill; with an angled camera they become "cannot assess".
4. Smaller ones: a React effect that would have cancelled processing on any re-render; the
   bar-tracking percentage counting frames before the user's mark as failures; a black first
   frame making the plate impossible to tap (added a frame scrubber).
5. **Bar tracker lost the plate on the common sample.** The matte black plate's match score
   decayed (reflections change as it moves), and the tracker gave up at frame 16. Reproduced
   offline with `scripts/track-eval.ts` on the real frames, then added an adaptive template.
   Offline tracking went from 98 to 111 of 113 frames.
6. **The fix created a worse failure: confidently wrong bar positions.** In the browser the
   tracker then locked onto a stationary background spot for 20+ frames at a score just above
   the threshold, and rep 1 reported "bar 0.81 foot-lengths off the midfoot" from those frames.
   Caught by reading the per-frame bar track (y frozen at 456 while the plate went to ~670).
   Fixes: only learn the template from very confident matches (≥ 0.8); an independent
   cross-check that discards bar positions which don't move with the shoulder landmark; and
   pose-guided search (predict the bar from the shoulder's motion). The rep 1 path now follows
   the plate down and up, and the cross-check is unit-tested.
7. **A misleading unit.** "Foot-lengths" are measured between the pose model's heel and toe
   points, about 0.7× the real shoe length, so offsets read larger than they are. The verdict
   held (the plate hub is clearly ahead of the midfoot line in the frame), but the caveat is now
   shown with every bar-over-midfoot result.
