// The version this build reports (`throughline --version`, the update check, Settings → About). The build sets
// THROUGHLINE_VERSION at compile time (scripts/build.ts); a development checkout reads app/package.json.
import pkg from '../package.json' with { type: 'json' };

declare const THROUGHLINE_BUILD_VERSION: string | undefined;

export const VERSION: string = typeof THROUGHLINE_BUILD_VERSION === 'string' ? THROUGHLINE_BUILD_VERSION : pkg.version;
