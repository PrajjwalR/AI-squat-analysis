import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CoachStatus } from '../api';
import { getUserKey, subscribeUserKey } from '../coachKey';
import type { AnalysisResult, Finding, Status } from '../analysis/types';
import type { OverlayData } from '../overlay';
import type { ProcessOutput } from '../pose/processVideo';
import { formatTime, headline, STATUS_LABEL, summariseByCriterion } from '../report';
import { formatSource, isAssessable, type Skill } from '../skill/schema';
import { AnnotatedPlayer, type PlayerHandle } from './AnnotatedPlayer';
import type { LoadedVideo } from './UploadStep';

interface CoachResult {
  headline: string;
  summary: string;
  priorities: { criterionId: string; why: string; cue: string }[];
  model: string;
}

const ICON: Record<Status, string> = { meets: '✓', does_not_meet: '✗', cannot_assess: '?' };

export function ResultsView({
  video,
  output,
  result,
  skill,
  coach,
  onOpenCoachSettings,
  onReassess,
  onRestart,
}: {
  video: LoadedVideo;
  output: ProcessOutput;
  result: AnalysisResult;
  skill: Skill;
  coach: CoachStatus | null;
  onOpenCoachSettings: () => void;
  onReassess: () => Promise<void>;
  onRestart: () => void;
}) {
  const player = useRef<PlayerHandle>(null);
  const [selected, setSelected] = useState<Finding | null>(null);
  const summary = useMemo(() => summariseByCriterion(result), [result]);
  const head = useMemo(() => headline(result, skill), [result, skill]);

  const overlayData: OverlayData = useMemo(() => {
    const depth = skill.criteria.find((c) => c.id === 'depth');
    const patellaOffset = depth && isAssessable(depth) ? (depth.rule.app_assumption?.patella_offset ?? 0) : 0;
    return {
      frames: output.frames,
      bar: output.bar,
      result,
      depthByRep: new Map(result.findings.filter((f) => f.criterionId === 'depth').map((f) => [f.rep, f])),
      patellaOffset,
    };
  }, [output, result, skill]);

  const [reassessState, setReassessState] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });
  const reassess = async () => {
    setReassessState({ busy: true, message: null });
    try {
      await onReassess();
      setSelected(null);
      setReassessState({ busy: false, message: `Re-checked with the latest standards file (version ${skill.version} loaded at ${new Date().toLocaleTimeString()}).` });
    } catch (e) {
      setReassessState({ busy: false, message: (e as Error).message });
    }
  };

  const select = (f: Finding) => {
    setSelected(f);
    player.current?.seek(f.time);
  };

  const notAssessable = skill.criteria.filter((c) => !isAssessable(c));

  return (
    <div className="results">
      <section className={`card verdict tone-${head.tone}`}>
        <div>
          <h1>{head.title}</h1>
          <p>{head.detail}</p>
        </div>
        <div className="actions">
          <button className="btn ghost" onClick={reassess} disabled={reassessState.busy} title="Apply the current skill file to this video's tracked movement">
            {reassessState.busy ? 'Re-checking…' : 'Re-check with latest standards'}
          </button>
          <button className="btn ghost" onClick={() => downloadReport(result, skill, video)}>Download report (JSON)</button>
          <button className="btn primary" onClick={onRestart}>Analyse another video</button>
        </div>
      </section>

      {reassessState.message && (
        <div className="banner ok" role="status">{reassessState.message}</div>
      )}

      {result.quality.issues.length > 0 && (
        <section className={`banner ${result.quality.ok ? 'warn' : 'error'}`} role="status">
          <strong>{result.quality.ok ? 'Notes on this video' : 'Why this video could not be assessed'}</strong>
          <ul>{result.quality.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          {!result.quality.ok && <p>Record again from the side with your whole body and the plates in frame. The requirements are on the upload page.</p>}
        </section>
      )}

      <div className="results-grid">
        <div className="col-video">
          <AnnotatedPlayer ref={player} video={video} data={overlayData} />
          {result.reps.length > 0 && (
            <div className="rep-chips" aria-label="Jump to a rep's bottom position">
              {result.reps.map((r) => (
                <button key={r.number} className="chip" onClick={() => player.current?.seek(output.frames[r.bottomIndex]!.t)}>
                  Rep {r.number} bottom · {formatTime(output.frames[r.bottomIndex]!.t)}
                </button>
              ))}
            </div>
          )}
          {selected && <EvidencePanel finding={selected} skill={skill} onClose={() => setSelected(null)} />}
        </div>

        <div className="col-findings">
          {result.quality.ok && result.findings.length > 0 && <CoachCard result={result} skill={skill} coach={coach} onOpenSettings={onOpenCoachSettings} />}

          {summary.length > 0 && (
            <section className="card">
              <h2>Rep-by-rep findings</h2>
              <p className="muted small">Click any cell to see the evidence and jump to that moment in the video.</p>
              <div className="matrix-wrap">
                <table className="matrix">
                  <thead>
                    <tr>
                      <th scope="col">Standard</th>
                      {result.reps.map((r) => <th key={r.number} scope="col">Rep {r.number}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {summary.map((s) => (
                      <tr key={s.criterionId}>
                        <th scope="row">
                          <span className="crit-name">{s.name}</span>
                          <span className="crit-src">{s.source}</span>
                        </th>
                        {s.byRep.map((f) => (
                          <td key={f.rep}>
                            <button
                              className={`cell st-${f.status} ${selected === f ? 'sel' : ''}`}
                              onClick={() => select(f)}
                              aria-label={`Rep ${f.rep}, ${s.name}: ${STATUS_LABEL[f.status]}${f.measurement ? `, ${f.measurement.display}` : ''}`}
                            >
                              <span aria-hidden>{ICON[f.status]}</span>
                              {f.measurement && <span className="cell-val">{f.measurement.display.replace(/ foot-lengths| thigh-lengths/, '')}</span>}
                            </button>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="legend status-legend">
                <li><span className="cell st-meets mini">✓</span> Meets standard</li>
                <li><span className="cell st-does_not_meet mini">✗</span> Does not meet</li>
                <li><span className="cell st-cannot_assess mini">?</span> Cannot assess (not visible enough or too close to call)</li>
              </ul>
            </section>
          )}

          <HowAssessed skill={skill} barMarked={output.bar !== null} sampleFps={output.fps} />

          <section className="card">
            <h2>Not assessable from a side view</h2>
            <p className="muted small">These standards are in the reference document but can't be judged reliably from this camera angle, so we don't guess.</p>
            <ul className="na-list">
              {notAssessable.map((c) => (
                <li key={c.id}>
                  <strong>{c.name}</strong>
                  <span className="crit-src">{formatSource(c)}</span>
                  <span className="muted">{c.side_view === 'not_assessable' ? c.reason : ''}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Plain-language disclosure of manual steps, automation, assumptions and missing-information behaviour. */
function HowAssessed({ skill, barMarked, sampleFps }: { skill: Skill; barMarked: boolean; sampleFps: number }) {
  const assumptions = skill.criteria.filter(isAssessable).filter((c) => c.rule.app_assumption);
  return (
    <section className="card">
      <details>
        <summary><h2 className="inline">How this was assessed</h2></summary>
        <h3>What was automatic and what was manual</h3>
        <ul className="plain-list">
          <li><strong>Manual step:</strong> {barMarked ? 'you tapped the weight plate once; the app then tracked it automatically from that frame on.' : 'you skipped marking the bar, so bar criteria show "cannot assess".'}</li>
          <li><strong>Automatic:</strong> body landmarks (MediaPipe pose model, on your device, {sampleFps} frames per second), rep detection, every measurement and every pass/fail result.</li>
          <li><strong>AI:</strong> only the optional coach summary. It reads these results and cannot change them. Nothing is mocked or pre-recorded.</li>
        </ul>
        <h3>Where the rules come from</h3>
        <p className="small">
          Every standard comes from the reference document ({skill.document}, skill version {skill.version}) and cites its section. Where the
          document says something without a number (e.g. "about 45°", "just a little forward"), the app needs a tolerance to measure it. Those
          tolerances are <strong>app assumptions</strong>, not document requirements:
        </p>
        <ul className="plain-list small">
          {assumptions.map((c) => (
            <li key={c.id}><strong>{c.name}:</strong> {c.rule.app_assumption!.description}</li>
          ))}
        </ul>
        <h3>When there isn't enough information</h3>
        <ul className="plain-list small">
          <li>A joint the model can't see clearly (visibility below 0.5) is never used. Anything that depends on it shows <strong>cannot assess</strong>, with the reason.</li>
          <li>Results too close to a line to call (e.g. borderline depth) show <strong>cannot assess</strong> instead of a guess.</li>
          <li>An angled camera disables measurements it would distort; a front view is rejected.</li>
          <li>Movements where the feet move (walking out of the rack) aren't counted as reps.</li>
          <li>Standards the document gives that can't be seen from the side are listed below, never scored.</li>
        </ul>
      </details>
    </section>
  );
}

function EvidencePanel({ finding: f, skill, onClose }: { finding: Finding; skill: Skill; onClose: () => void }) {
  const c = skill.criteria.find((x) => x.id === f.criterionId);
  return (
    <section className={`card evidence st-border-${f.status}`} aria-live="polite">
      <div className="ev-head">
        <div>
          <span className={`pill st-${f.status}`}>{STATUS_LABEL[f.status]}</span>
          <h3>Rep {f.rep} · {f.criterionName}</h3>
        </div>
        <button className="btn ghost small" onClick={onClose} aria-label="Close evidence">Close</button>
      </div>
      <dl className="ev-grid">
        <dt>Evidence at</dt>
        <dd>{formatTime(f.time)} (frame {f.frameIndex}); the video is paused there</dd>
        <dt>Measured</dt>
        <dd>{f.measurement ? f.measurement.display : 'Not measurable'}</dd>
        <dt>Rule applied</dt>
        <dd>{f.ruleApplied}</dd>
        <dt>Source</dt>
        <dd>{f.source}</dd>
      </dl>
      {c && <blockquote>"{c.quote}"</blockquote>}
      <p><strong>What happened:</strong> {f.explanation}</p>
      <p><strong>What to do:</strong> {f.feedback}</p>
      {f.uncertainty.length > 0 && (
        <div className="uncertainty">
          <strong>Uncertainty</strong>
          <ul>{f.uncertainty.map((u) => <li key={u}>{u}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function CoachCard({ result, skill, coach, onOpenSettings }: { result: AnalysisResult; skill: Skill; coach: CoachStatus | null; onOpenSettings: () => void }) {
  const userKey = useSyncExternalStore(subscribeUserKey, getUserKey, () => null);
  const hasKey = Boolean(userKey) || Boolean(coach?.serverKey);
  type State = { kind: 'idle' } | { kind: 'loading' } | { kind: 'done'; data: CoachResult } | { kind: 'error'; message: string; needsKey?: boolean };
  const [state, setState] = useState<State>({ kind: 'idle' });

  useEffect(() => {
    if (!hasKey) {
      setState({ kind: 'idle' });
      return;
    }
    let cancelled = false;
    setState({ kind: 'loading' });
    const body = {
      quality: { ok: result.quality.ok, issues: result.quality.issues },
      repCount: result.reps.length,
      findings: result.findings.map((f) => ({
        rep: f.rep,
        criterionId: f.criterionId,
        status: f.status,
        measurement: f.measurement?.display ?? null,
        ruleApplied: f.ruleApplied,
        uncertainty: f.uncertainty,
      })),
    };
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (userKey) headers['x-gemini-key'] = userKey;
    fetch('/api/coach', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) {
          setState({ kind: 'error', message: j.error ?? 'The AI coach is unavailable right now.', needsKey: Boolean(j.needsKey) });
          if (j.needsKey) onOpenSettings(); // key missing or rejected: show the popup
          return;
        }
        setState({ kind: 'done', data: j as CoachResult });
      })
      .catch(() => !cancelled && setState({ kind: 'error', message: 'The AI coach did not respond. Your measured results are unaffected.' }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, hasKey, userKey]);

  const name = (id: string) => skill.criteria.find((c) => c.id === id)?.name ?? id;
  return (
    <section className="card coach">
      <h2>Coach summary <span className="tag">AI-written</span></h2>
      {state.kind === 'idle' && (
        <>
          <p className="muted">Want a short, plain-language summary of these results? Add a free Gemini API key. Your measured results above don't need it.</p>
          <button className="btn primary" onClick={onOpenSettings}>Add AI coach key</button>
        </>
      )}
      {state.kind === 'loading' && <p className="muted">Writing a summary from your results…</p>}
      {state.kind === 'error' && (
        <>
          <p className="muted">{state.message}</p>
          {state.needsKey && <button className="btn ghost" onClick={onOpenSettings}>Update key</button>}
        </>
      )}
      {state.kind === 'done' && (
        <>
          <p className="coach-head">{state.data.headline}</p>
          <p>{state.data.summary}</p>
          {state.data.priorities.length > 0 && (
            <ol className="priorities">
              {state.data.priorities.map((p) => (
                <li key={p.criterionId}>
                  <strong>{name(p.criterionId)}</strong>
                  <span>{p.why}</span>
                  <span className="cue">→ {p.cue}</span>
                </li>
              ))}
            </ol>
          )}
          <p className="muted small">Written by {state.data.model} from the measured findings and the document's standards. Pass/fail results come from measurements, not the AI.</p>
        </>
      )}
    </section>
  );
}

function downloadReport(result: AnalysisResult, skill: Skill, video: LoadedVideo) {
  const report = {
    generatedAt: new Date().toISOString(),
    video: { name: video.file.name, width: video.width, height: video.height, durationSec: video.duration },
    skill: { name: skill.skill, version: skill.version, document: skill.document },
    quality: result.quality,
    reps: result.reps,
    findings: result.findings,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `squat-report-${video.file.name.replace(/\.[^.]+$/, '')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
