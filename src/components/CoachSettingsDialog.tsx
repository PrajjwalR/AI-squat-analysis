// "AI coach" popup: explains that analysis needs no key, shows whether the
// server already has one, and lets the user paste their own Gemini key.
import { useEffect, useRef, useState } from 'react';
import type { CoachStatus } from '../api';
import { getUserKey, setUserKey } from '../coachKey';

export function CoachSettingsDialog({ open, onClose, status }: { open: boolean; onClose: () => void; status: CoachStatus | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<string | null>(getUserKey());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setValue('');
      setError(null);
      setSaved(getUserKey());
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);

  const save = () => {
    const key = value.trim();
    if (key.length < 20 || /\s/.test(key)) {
      setError('That does not look like a Gemini API key. Copy it again from Google AI Studio.');
      return;
    }
    setUserKey(key);
    setSaved(key);
    onClose();
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="coach-dialog-title">
      <div className="dialog-head">
        <h2 id="coach-dialog-title">AI coach summary</h2>
        <button className="btn ghost small" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <p>
        <strong>The analysis itself never needs a key.</strong> Tracking, rep detection and every pass/fail result run on your device. A key only
        adds a short AI-written summary of your results.
      </p>

      {status?.serverKey && !saved && (
        <div className="banner ok">
          The AI coach is already switched on for this app ({status.provider === 'gemini' ? 'Google Gemini' : 'Anthropic Claude'}). You don't need to do
          anything.
        </div>
      )}

      {saved ? (
        <div className="banner ok">
          Using your Gemini key ending in <code>…{saved.slice(-4)}</code> for this browser tab.
          <div className="actions" style={{ marginTop: 8 }}>
            <button
              className="btn ghost small"
              onClick={() => {
                setUserKey(null);
                setSaved(null);
              }}
            >
              Remove my key
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor="gemini-key" className="field-label">
            {status?.serverKey ? 'Or use your own Gemini API key (optional)' : 'Your Gemini API key'}
          </label>
          <input
            id="gemini-key"
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your key"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
          />
          {error && <p className="field-error" role="alert">{error}</p>}
          <p className="muted small">
            Get a free key at{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              aistudio.google.com/apikey
            </a>
            . It stays in this browser tab only (forgotten when you close it) and is sent only with the coach request. It is never saved on our
            server or logged.
          </p>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={!value.trim()}>Save key</button>
            <button type="button" className="btn ghost" onClick={onClose}>Not now</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
