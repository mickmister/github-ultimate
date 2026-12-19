import { createContext } from 'react';

/** The retained WebView page, independent of the configured trust scope. */
export const ConnectionDiagnosticsDocument = createContext<string | undefined>(undefined);
