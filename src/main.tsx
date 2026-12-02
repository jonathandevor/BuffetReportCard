import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { validateEnvSettings } from './envSettings.ts';
import './index.css';

const rootEl = document.getElementById('root')!;
const root = createRoot(rootEl);

try {
  validateEnvSettings();
  root.render(<App />);
} catch (error) {
  const message =
    error instanceof Error ? error.message : 'Invalid application settings in src/envSettings.ts.';
  console.error(message);
  root.render(
    <div className="min-h-screen bg-[#FAFAF8] text-[#141619] flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-[#FECACA] rounded-lg p-6 space-y-3">
        <h1 className="text-xl font-serif font-semibold text-[#991B1B]">
          Configuration Error
        </h1>
        <p className="text-sm text-[#525866] whitespace-pre-line font-mono">{message}</p>
      </div>
    </div>
  );
}
