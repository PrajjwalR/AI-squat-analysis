import { useRef, useState } from 'react';

export interface LoadedVideo {
  file: File;
  url: string;
  width: number;
  height: number;
  duration: number;
}

export const MAX_SECONDS = 60;
export const MAX_MB = 300;
const ACCEPT = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.m4v';

export function UploadStep({ onLoaded }: { onLoaded: (v: LoadedVideo) => void }) {
  const [status, setStatus] = useState<{ kind: 'idle' | 'loading' | 'error'; message?: string; progress?: number }>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handle = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      setStatus({ kind: 'error', message: `"${file.name}" is not a video file. Use MP4, MOV or WebM.` });
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setStatus({ kind: 'error', message: `This file is ${(file.size / 1048576).toFixed(0)} MB. The limit is ${MAX_MB} MB; trim the video to the set you want analysed.` });
      return;
    }
    setStatus({ kind: 'loading', progress: 0 });
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.src = url;
    const fail = (message: string) => {
      clearTimeout(timer);
      v.onloadedmetadata = v.onerror = v.ondurationchange = null;
      URL.revokeObjectURL(url);
      setStatus({ kind: 'error', message });
    };
    v.onprogress = () => {
      if (v.duration && v.buffered.length) setStatus({ kind: 'loading', progress: v.buffered.end(v.buffered.length - 1) / v.duration });
    };
    v.onerror = () =>
      fail('Your browser could not read this video. iPhone videos recorded in HEVC sometimes need converting to MP4 (H.264). Try Chrome, or export as "Most compatible".');
    const check = () => {
      if (!v.videoWidth || !v.videoHeight) return fail('This file has no video track.');
      if (v.duration > MAX_SECONDS + 0.5) return fail(`This video is ${v.duration.toFixed(0)} s long. Please trim it to one set of at most ${MAX_SECONDS} seconds.`);
      if (v.duration < 2) return fail('This video is shorter than 2 seconds; it needs at least one full rep.');
      clearTimeout(timer);
      onLoaded({ file, url, width: v.videoWidth, height: v.videoHeight, duration: v.duration });
    };
    const timer = setTimeout(() => fail('This video took too long to open. Try converting it to MP4 (H.264).'), 20_000);
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) return check();
      // Some recordings (e.g. browser/phone WebM) don't store their length.
      // Seeking far past the end makes the browser work it out.
      v.ondurationchange = () => {
        if (!Number.isFinite(v.duration)) return;
        v.ondurationchange = null;
        v.currentTime = 0;
        check();
      };
      v.currentTime = 1e9;
    };
  };

  return (
    <section className="card upload">
      <div className="upload-grid">
        <div>
          <h1>Check your squat against the standard</h1>
          <p className="lead">
            Upload a side-view video of your barbell squats. We track your hips, knees, ankles, torso and the bar, find each rep and its bottom
            position, and check each rep against the squat standards in our reference document.
          </p>

          <div
            className={`dropzone ${dragOver ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              handle(e.dataTransfer.files[0]);
            }}
          >
            <p className="dz-title">Drop your video here</p>
            <p className="muted">or</p>
            <button className="btn primary" onClick={() => inputRef.current?.click()} disabled={status.kind === 'loading'}>
              Choose a video
            </button>
            <input ref={inputRef} type="file" accept={ACCEPT} hidden onChange={(e) => handle(e.target.files?.[0])} data-testid="file-input" />
            <p className="muted small">MP4, MOV or WebM · up to {MAX_SECONDS} seconds · up to {MAX_MB} MB</p>
          </div>

          {status.kind === 'loading' && (
            <div className="progress-block" aria-live="polite">
              <div className="progress-label">Loading video… {Math.round((status.progress ?? 0) * 100)}%</div>
              <div className="progress"><div style={{ width: `${(status.progress ?? 0) * 100}%` }} /></div>
            </div>
          )}
          {status.kind === 'error' && (
            <div className="banner error" role="alert">
              {status.message}
            </div>
          )}
        </div>

        <aside className="requirements">
          <h2>For a reliable result</h2>
          <ul className="checklist">
            <li><strong>Side view.</strong> Camera at 90° to the lifter, not angled from the front or back.</li>
            <li><strong>Whole body and plates in frame</strong> from head to feet, for the whole set.</li>
            <li><strong>Camera still and level,</strong> roughly at hip height (a tripod or a bench is ideal).</li>
            <li><strong>One lifter</strong> in view, with good light and nothing blocking the legs.</li>
            <li><strong>One set,</strong> any number of reps, trimmed to {MAX_SECONDS} s or less.</li>
          </ul>
          <p className="muted small">
            Some standards (stance width, toe angle, knees out, grip) need a front view and are listed as "cannot assess". If the video is unclear,
            we say so instead of guessing.
          </p>
        </aside>
      </div>
    </section>
  );
}
