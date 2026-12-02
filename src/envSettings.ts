/**
 * Non-secret application settings and defaults.
 * Keep secrets and per-deployment overrides in .env (see .env.example).
 */

/** Initial US stock ticker automatically loaded when the app starts. */
export const DEFAULT_TICKER = 'AAPL';

/** Application version displayed in the page footer. */
export const VERSION = '0.1';

const TICKER_PATTERN = /^[A-Z0-9.-]{1,10}$/;
const VERSION_PATTERN = /^\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/;

export interface EnvSettingsValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Verifies that all settings in envSettings.ts are non-empty and match
 * their expected formats. Throws an Error if any setting is invalid.
 */
export function validateEnvSettings(): EnvSettingsValidationResult {
  const errors: string[] = [];

  if (typeof DEFAULT_TICKER !== 'string' || DEFAULT_TICKER.trim().length === 0) {
    errors.push('DEFAULT_TICKER must be a non-empty string (e.g., "AAPL").');
  } else if (!TICKER_PATTERN.test(DEFAULT_TICKER.trim())) {
    errors.push(
      `DEFAULT_TICKER ("${DEFAULT_TICKER}") must be 1–10 uppercase alphanumeric characters (optional "." or "-", e.g., "AAPL" or "BRK-B").`
    );
  }

  if (typeof VERSION !== 'string' || VERSION.trim().length === 0) {
    errors.push('VERSION must be a non-empty string (e.g., "0.1").');
  } else if (!VERSION_PATTERN.test(VERSION.trim())) {
    errors.push(
      `VERSION ("${VERSION}") must follow a standard version template (e.g., "0.1", "1.0.0", or "1.0.0-beta.1").`
    );
  }

  if (errors.length > 0) {
    throw new Error(`Invalid envSettings.ts configuration:\n- ${errors.join('\n- ')}`);
  }

  return { valid: true, errors: [] };
}
