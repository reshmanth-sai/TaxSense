// Imported only by errorReporting.ts, on demand, to keep Sentry out of the first download.
import { captureException, dedupeIntegration, eventFiltersIntegration, globalHandlersIntegration, init } from '@sentry/browser';
import { toSafeReport } from './errorReporting';

export { captureException };

export function start(dsn: string): void {
  init({
    dsn,
    environment: window.location.hostname === 'taxsenseindia.vercel.app' ? 'production' : 'preview',
    // Only uncaught errors: no session replay, no click or console history, no page details.
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration(), eventFiltersIntegration(), dedupeIntegration()],
    dataCollection: { userInfo: false },
    enhanceFetchErrorMessages: false,
    sendClientReports: false,
    beforeSend: toSafeReport,
  });
}
