import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// No <StrictMode>: its dev-only double-mount would cancel and restart the
// long-running video processing effect.
createRoot(document.getElementById('root')!).render(<App />);
