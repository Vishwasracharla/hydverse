import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';
import { sendCrashNotes } from './game/crashNotes';

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD) sendCrashNotes();
