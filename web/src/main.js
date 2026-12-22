import './styles.css';
import { initSentry } from './sentry.js';
import { start } from './prototype/app.js';
import { keepFresh } from './fresh.js';

initSentry(import.meta.env.VITE_SENTRY_DSN).catch(error => console.warn('Sentry did not start', error));
start();
keepFresh();
