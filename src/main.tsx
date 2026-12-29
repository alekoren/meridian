import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { boot } from '@/stores/session';
import { startSync } from '@/stores/sync';
import '@/stores/traffic';
import '@/stores/connections';
import '@/stores/proxies';
import '@/stores/rules';
import '@/stores/logs';
import '@/styles/tokens.css';
import '@/styles/base.css';

startSync();
void boot();
createRoot(document.getElementById('root')!).render(<App />);
