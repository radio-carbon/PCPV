import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './ui/styles.css';
import { AppProvider, Shell, useApp } from './ui/app.tsx';
import { useRoute } from './ui/router.ts';
import { Dashboard } from './ui/screens/Dashboard.tsx';
import { Learn } from './ui/screens/Learn.tsx';
import { Practice } from './ui/screens/Practice.tsx';
import { SessionScreen } from './ui/screens/Session.tsx';
import { Revision } from './ui/screens/Revision.tsx';
import { EntryDetail, Explorer } from './ui/screens/Explorer.tsx';
import { Notebook } from './ui/screens/Notebook.tsx';
import { Analytics } from './ui/screens/Analytics.tsx';
import { Plan } from './ui/screens/Plan.tsx';
import { SettingsScreen } from './ui/screens/Settings.tsx';
import { Welcome } from './ui/screens/Welcome.tsx';
import { Empty } from './ui/components.tsx';

const TITLES: Record<string, string> = {
  '': 'Dashboard', learn: 'Learn', practice: 'Practice', session: 'Session', revision: 'Revision', explore: 'Explorer',
  notebook: 'Mistake Notebook', analytics: 'Analytics', plan: 'Study Plan', settings: 'Settings', welcome: 'Welcome',
};

function Routes() {
  const app = useApp();
  const { parts, path } = useRoute();
  const [head = '', arg] = parts;
  useEffect(() => {
    document.title = `${TITLES[head] ?? 'PCPV'} · PCPV`;
  }, [head]);
  // Leaving a session (or any screen) re-reads progress so every view shows saved state.
  useEffect(() => {
    if (head !== 'session') void app.refresh();
  }, [path]);

  // First run: onboarding, but Settings stays reachable so a backup can be restored.
  if (!app.settings.onboarded && head !== 'session' && head !== 'settings' && app.records.size === 0) return <Welcome />;
  switch (head) {
    case '': return <Dashboard />;
    case 'learn': return <Learn />;
    case 'practice': return <Practice />;
    case 'session': return arg ? <SessionScreen id={arg} /> : <Dashboard />;
    case 'revision': return <Revision />;
    case 'explore': return arg ? <EntryDetail id={decodeURIComponent(arg)} /> : <Explorer />;
    case 'notebook': return <Notebook />;
    case 'analytics': return <Analytics />;
    case 'plan': return <Plan />;
    case 'settings': return <SettingsScreen />;
    case 'welcome': return <Welcome />;
    default:
      return <div className="page page-narrow"><Empty icon="alert" title="Page not found" action={<a className="btn" href="#/">Dashboard</a>}>There is no page at “{path}”.</Empty></div>;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider>
      <Shell>
        <Routes />
      </Shell>
    </AppProvider>
  </StrictMode>,
);
