// App flow: upload → mark the bar → processing → results (or error).
import { Component, useEffect, useState, type ReactNode } from 'react';
import { analyze } from './analysis/analyze';
import { getSkill, type CoachStatus } from './api';
import { CoachSettingsDialog } from './components/CoachSettingsDialog';
import type { AnalysisResult } from './analysis/types';
import { MarkBarStep, type BarMark } from './components/MarkBarStep';
import { ProcessingStep } from './components/ProcessingStep';
import { ResultsView } from './components/ResultsView';
import { UploadStep, type LoadedVideo } from './components/UploadStep';
import type { ProcessOutput } from './pose/processVideo';
import type { Skill } from './skill/schema';

type Step =
  | { name: 'upload' }
  | { name: 'mark'; video: LoadedVideo }
  | { name: 'processing'; video: LoadedVideo; barPoint: BarMark | null }
  | { name: 'results'; video: LoadedVideo; output: ProcessOutput; result: AnalysisResult; skill: Skill };

export default function App() {
  const [step, setStep] = useState<Step>({ name: 'upload' });
  const [skillError, setSkillError] = useState<string | null>(null);
  const [coach, setCoach] = useState<CoachStatus | null>(null);
  const [coachDialog, setCoachDialog] = useState(false);

  useEffect(() => {
    getSkill()
      .then((j) => setCoach(j.coach))
      .catch((e: Error) => setSkillError(e.message));
  }, []);

  const reset = () => {
    if (step.name !== 'upload') URL.revokeObjectURL(step.video.url);
    setStep({ name: 'upload' });
  };

  /** The skill is fetched again for every analysis, so edits to the YAML apply immediately. */
  const onProcessed = async (video: LoadedVideo, output: ProcessOutput) => {
    const { skill, coach: status } = await getSkill();
    setCoach(status);
    setSkillError(null);
    const result = analyze({ frames: output.frames, bar: output.bar, fps: output.fps, durationSec: output.durationSec, skill });
    // Dev only: expose raw tracking + result for inspection and evidence export.
    if (import.meta.env.DEV) Object.assign(window, { __squat: { output, result } });
    setStep({ name: 'results', video, output, result, skill });
  };

  /**
   * Re-apply the current skill file to the movement already tracked. Tracking
   * doesn't depend on the skill, so a rule edit can be checked in a second
   * without re-processing the video.
   */
  const reassess = async () => {
    if (step.name !== 'results') return;
    const { skill, coach: status } = await getSkill();
    setCoach(status);
    const { output } = step;
    const result = analyze({ frames: output.frames, bar: output.bar, fps: output.fps, durationSec: output.durationSec, skill });
    if (import.meta.env.DEV) Object.assign(window, { __squat: { output, result } });
    setStep({ ...step, result, skill });
  };

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={reset} aria-label="Start over">
          <span className="logo" aria-hidden>▲</span> Squat Check
        </button>
        <div className="topbar-right">
          <Stepper current={step.name} />
          <button className="btn ghost small" onClick={() => setCoachDialog(true)}>
            AI coach
          </button>
        </div>
      </header>
      <CoachSettingsDialog open={coachDialog} onClose={() => setCoachDialog(false)} status={coach} />

      {skillError && (
        <div className="banner error" role="alert">
          <strong>Can't load the squat standards.</strong> {skillError}
        </div>
      )}

      <main>
        {step.name === 'upload' && <UploadStep onLoaded={(video) => setStep({ name: 'mark', video })} />}
        {step.name === 'mark' && (
          <MarkBarStep video={step.video} onBack={reset} onDone={(barPoint) => setStep({ name: 'processing', video: step.video, barPoint })} />
        )}
        {step.name === 'processing' && (
          <ProcessingStep
            video={step.video}
            barPoint={step.barPoint}
            onCancel={reset}
            onDone={(output) => onProcessed(step.video, output)}
          />
        )}
        {step.name === 'results' && (
          <ErrorBoundary onReset={reset}>
            <ResultsView
              video={step.video}
              output={step.output}
              result={step.result}
              skill={step.skill}
              coach={coach}
              onOpenCoachSettings={() => setCoachDialog(true)}
              onReassess={reassess}
              onRestart={reset}
            />
          </ErrorBoundary>
        )}
      </main>

      <footer className="footer">
        Video is processed in your browser and never uploaded. Feedback is based only on the reference document's standards.
      </footer>
    </div>
  );
}

function Stepper({ current }: { current: Step['name'] }) {
  const steps: [Step['name'], string][] = [
    ['upload', 'Upload'],
    ['mark', 'Mark bar'],
    ['processing', 'Analyse'],
    ['results', 'Feedback'],
  ];
  const idx = steps.findIndex(([n]) => n === current);
  return (
    <ol className="stepper" aria-label="Progress">
      {steps.map(([n, label], k) => (
        <li key={n} className={k < idx ? 'done' : k === idx ? 'current' : ''} aria-current={k === idx ? 'step' : undefined}>
          <span className="dot">{k < idx ? '✓' : k + 1}</span>
          <span className="label">{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Last line of defence: a rendering bug shows a recoverable message, not a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode; onReset: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section className="card">
        <h1>Something went wrong showing the results</h1>
        <div className="banner error" role="alert">{this.state.error.message}</div>
        <button className="btn primary" onClick={this.props.onReset}>Analyse another video</button>
      </section>
    );
  }
}
