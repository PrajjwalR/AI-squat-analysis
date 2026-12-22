import { useEffect, useRef, useState } from 'react';
import { loadPoseModel, processVideo, withTimeout, type ProcessOutput } from '../pose/processVideo';
import type { BarMark } from './MarkBarStep';
import type { LoadedVideo } from './UploadStep';

type Stage = 'model' | 'tracking' | 'analysing' | 'error';

/** No progress for this long (while the tab is visible) = stalled. */
const STALL_MS = 30_000;

export function ProcessingStep({
  video,
  barPoint,
  onDone,
  onCancel,
}: {
  video: LoadedVideo;
  barPoint: BarMark | null;
  onDone: (o: ProcessOutput) => Promise<void>;
  onCancel: () => void;
}) {
  // Bumping `attempt` remounts the run below, which restarts processing (Retry).
  const [attempt, setAttempt] = useState(0);
  return <ProcessingRun key={attempt} video={video} barPoint={barPoint} onDone={onDone} onCancel={onCancel} onRetry={() => setAttempt((a) => a + 1)} />;
}

function ProcessingRun({
  video,
  barPoint,
  onDone,
  onCancel,
  onRetry,
}: {
  video: LoadedVideo;
  barPoint: BarMark | null;
  onDone: (o: ProcessOutput) => Promise<void>;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [stage, setStage] = useState<Stage>('model');
  const [progress, setProgress] = useState({ done: 0, total: 1 });
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const trackingStartedAt = useRef<number | null>(null);
  const lastProgressAt = useRef(Date.now());
  // Keep the latest callback in a ref so the effect runs once per mount; a new
  // onDone identity on re-render must not cancel processing.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const abort = new AbortController();
    const v = ref.current!;
    const fail = (message: string) => {
      abort.abort();
      setStage('error');
      setError(message);
    };

    // Watchdog: anything that stops making progress while the tab is visible
    // becomes a visible error instead of an endless spinner.
    const tick = setInterval(() => {
      setNow(Date.now());
      if (document.hidden) lastProgressAt.current = Date.now();
      else if (Date.now() - lastProgressAt.current > STALL_MS) {
        clearInterval(tick);
        fail('Processing stopped responding. This can happen with unusual video formats or when the computer is very busy. Retry, or convert the video to MP4 (H.264).');
      }
    }, 1000);

    (async () => {
      try {
        await loadPoseModel();
        lastProgressAt.current = Date.now();
        if (v.readyState < 2) {
          await withTimeout(
            new Promise((r) => v.addEventListener('loadeddata', r, { once: true })),
            20_000,
            'The browser could not start decoding this video. Try converting it to MP4 (H.264) or use Chrome.',
          );
        }
        setStage('tracking');
        trackingStartedAt.current = Date.now();
        const out = await processVideo({
          video: v,
          barPoint,
          signal: abort.signal,
          onProgress: (done, total) => {
            lastProgressAt.current = Date.now();
            setProgress({ done, total });
          },
          onPausedChange: setPaused,
        });
        setStage('analysing');
        lastProgressAt.current = Date.now();
        await onDoneRef.current(out);
      } catch (e) {
        if ((e as Error).name === 'AbortError' || abort.signal.aborted) return;
        fail((e as Error).message || 'Something went wrong while processing the video.');
      } finally {
        clearInterval(tick);
      }
    })();
    return () => {
      clearInterval(tick);
      abort.abort(); // unmount (Cancel / Start over / Retry) stops processing
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pct = Math.round((progress.done / progress.total) * 100);
  const elapsed = Math.round((now - startedAt) / 1000);
  const t0 = trackingStartedAt.current;
  const eta =
    stage === 'tracking' && t0 && progress.done >= 10
      ? Math.max(1, Math.round(((progress.total - progress.done) * ((now - t0) / progress.done)) / 1000))
      : null;

  const steps: [Stage, string][] = [
    ['model', 'Loading the pose model (first time only)'],
    ['tracking', `Tracking body and bar, frame by frame${stage === 'tracking' ? ` (${progress.done}/${progress.total})` : ''}`],
    ['analysing', 'Finding reps and checking each against the standards'],
  ];
  const order: Stage[] = ['model', 'tracking', 'analysing'];

  return (
    <section className="card processing">
      <h1>{stage === 'error' ? 'Processing failed' : 'Analysing your squat…'}</h1>
      {stage !== 'error' && (
        <>
          <div className="progress big" role="progressbar" aria-valuenow={stage === 'tracking' ? pct : stage === 'analysing' ? 100 : 0} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${stage === 'model' ? 3 : stage === 'tracking' ? pct : 100}%` }} />
          </div>
          <p className="timing" aria-live="polite">
            {elapsed}s elapsed{eta !== null ? ` · about ${eta}s left` : ''}
          </p>
          {paused && (
            <div className="banner warn" role="status">
              <strong>Paused while this tab is in the background.</strong> Browsers slow down video decoding in hidden tabs. Keep this tab open
              and visible; processing continues automatically.
            </div>
          )}
          <ol className="stage-list">
            {steps.map(([s, label]) => {
              const k = order.indexOf(s);
              const cur = order.indexOf(stage);
              return (
                <li key={s} className={k < cur ? 'done' : k === cur ? 'current' : ''}>
                  <span className="dot">{k < cur ? '✓' : k === cur ? '•' : ''}</span>
                  {label}
                </li>
              );
            })}
          </ol>
          <p className="muted small">Runs on your device; nothing is uploaded. Keep this tab open and visible until it finishes.</p>
          <button className="btn ghost" onClick={onCancel}>Cancel</button>
        </>
      )}
      {stage === 'error' && (
        <>
          <div className="banner error" role="alert">{error}</div>
          <div className="actions">
            <button className="btn primary" onClick={onRetry}>Retry</button>
            <button className="btn ghost" onClick={onCancel}>Choose another video</button>
          </div>
        </>
      )}
      {/* Off-screen video used only for frame-by-frame processing. */}
      <video ref={ref} src={video.url} muted playsInline preload="auto" className="offscreen" />
    </section>
  );
}
