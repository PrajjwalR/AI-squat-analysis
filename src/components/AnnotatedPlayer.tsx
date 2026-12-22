import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { drawOverlay, type OverlayData } from '../overlay';
import type { LoadedVideo } from './UploadStep';

export interface PlayerHandle {
  seek: (t: number) => void;
}

/** Video with a canvas overlay redrawn on every displayed frame. */
export const AnnotatedPlayer = forwardRef<PlayerHandle, { video: LoadedVideo; data: OverlayData }>(function AnnotatedPlayer({ video, data }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [rate, setRate] = useState(1);

  useImperativeHandle(ref, () => ({
    seek(t: number) {
      const v = videoRef.current;
      if (!v) return;
      v.pause();
      v.currentTime = t;
      v.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
  }));

  useEffect(() => {
    const v = videoRef.current!;
    const c = canvasRef.current!;
    const ctx = c.getContext('2d')!;
    let raf = 0;
    const draw = () => {
      if (showOverlay) drawOverlay(ctx, data, v.currentTime);
      else ctx.clearRect(0, 0, c.width, c.height);
    };
    // requestVideoFrameCallback fires once per presented video frame → overlay stays in sync.
    const hasRvfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    let rvfcId = 0;
    const onFrame = () => {
      draw();
      rvfcId = v.requestVideoFrameCallback(onFrame);
    };
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    if (hasRvfc) rvfcId = v.requestVideoFrameCallback(onFrame);
    else raf = requestAnimationFrame(loop);
    v.addEventListener('seeked', draw);
    v.addEventListener('loadeddata', draw);
    draw();
    return () => {
      if (hasRvfc) v.cancelVideoFrameCallback(rvfcId);
      cancelAnimationFrame(raf);
      v.removeEventListener('seeked', draw);
      v.removeEventListener('loadeddata', draw);
    };
  }, [data, showOverlay]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, [rate]);

  return (
    <div className="player">
      <div className="stage" style={{ aspectRatio: `${video.width} / ${video.height}` }}>
        <video ref={videoRef} src={video.url} controls muted playsInline preload="auto" />
        <canvas ref={canvasRef} width={video.width} height={video.height} aria-hidden />
      </div>
      <div className="player-bar">
        <label className="toggle">
          <input type="checkbox" checked={showOverlay} onChange={(e) => setShowOverlay(e.target.checked)} /> Show annotations
        </label>
        <div className="speed" role="group" aria-label="Playback speed">
          {[0.25, 0.5, 1].map((r) => (
            <button key={r} className={`chip ${rate === r ? 'active' : ''}`} onClick={() => setRate(r)}>
              {r}×
            </button>
          ))}
        </div>
      </div>
      <ul className="legend">
        <li><span className="lg dot-solid" /> Observed joint</li>
        <li><span className="lg dot-hollow" /> Low-confidence joint</li>
        <li><span className="lg line-bar" /> Bar path (gap = tracking lost)</li>
        <li><span className="lg line-dash" /> Estimated reference (midfoot, top of kneecap)</li>
      </ul>
    </div>
  );
});
