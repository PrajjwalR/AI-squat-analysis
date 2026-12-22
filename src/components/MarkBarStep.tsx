// The user taps the centre of the weight plate on a frame of their choice
// (the first frame is often black or the lifter is still walking out). This
// seeds the bar tracker, which follows the plate from that frame onwards. It is
// a disclosed manual step: automatic plate detection was out of scope.
import { useEffect, useRef, useState } from 'react';
import type { LoadedVideo } from './UploadStep';

export interface BarMark {
  x: number;
  y: number;
  /** Video time (s) of the frame the user marked. */
  t: number;
}

export function MarkBarStep({ video, onDone, onBack }: { video: LoadedVideo; onDone: (p: BarMark | null) => void; onBack: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [point, setPoint] = useState<BarMark | null>(null);
  const [ready, setReady] = useState(false);
  const [time, setTime] = useState(0);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const onLoaded = () => {
      v.currentTime = 0;
    };
    const onSeeked = () => setReady(true);
    v.addEventListener('loadeddata', onLoaded);
    v.addEventListener('seeked', onSeeked);
    return () => {
      v.removeEventListener('loadeddata', onLoaded);
      v.removeEventListener('seeked', onSeeked);
    };
  }, []);

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setPoint({
      x: ((e.clientX - rect.left) / rect.width) * video.width,
      y: ((e.clientY - rect.top) / rect.height) * video.height,
      t: ref.current?.currentTime ?? 0,
    });
  };

  return (
    <section className="card">
      <div className="step-head">
        <div>
          <h1>Tap the centre of the weight plate</h1>
          <p className="lead">
            Pick a frame where the plate is clearly visible (use the slider), then tap the middle of the plate nearest the camera. We follow the bar
            from that moment onwards.
          </p>
        </div>
        <div className="actions">
          <button className="btn ghost" onClick={onBack}>Choose another video</button>
          <button className="btn ghost" onClick={() => onDone(null)}>Skip (no bar path)</button>
          <button className="btn primary" disabled={!point} onClick={() => onDone(point)}>Analyse video</button>
        </div>
      </div>
      <div className="mark-stage" style={{ aspectRatio: `${video.width} / ${video.height}` }} onClick={onClick} role="button" aria-label="Video frame: tap the plate centre" tabIndex={0}>
        <video ref={ref} src={video.url} muted playsInline preload="auto" />
        {!ready && <div className="stage-msg">Loading first frame…</div>}
        {point && (
          <div className="plate-marker" style={{ left: `${(point.x / video.width) * 100}%`, top: `${(point.y / video.height) * 100}%` }} aria-hidden />
        )}
      </div>
      <div className="scrub">
        <label htmlFor="scrub">Frame: {time.toFixed(1)} s</label>
        <input
          id="scrub"
          type="range"
          min={0}
          max={video.duration}
          step={0.1}
          value={time}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTime(t);
            setPoint(null); // a mark only makes sense on the frame it was made
            if (ref.current) ref.current.currentTime = t;
          }}
        />
      </div>
      <p className="muted small">
        {point ? 'Marked. Tap again to adjust, then press Analyse.' : 'Skipping is allowed: depth, angles and the other criteria still work, and bar criteria will show "cannot assess".'}
      </p>
    </section>
  );
}
