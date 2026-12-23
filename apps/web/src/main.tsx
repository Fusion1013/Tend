import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App.tsx';
import './style.css';

registerSW({ immediate: true });
// Asks the browser not to clear the offline data when space runs low
void navigator.storage?.persist?.();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
