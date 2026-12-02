/**
 * Non-secret application settings and defaults.
 * Keep secrets and per-deployment overrides in .env (see .env.example).
 */

/** Initial US stock ticker automatically loaded when the app starts. */
export const DEFAULT_TICKER = 'AAPL';

/** Application version displayed in the page footer. */
export const VERSION = '0.1';

export interface EnvSettingsValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Checks that a stock ticker is a non-empty string containing 1 to 10
 * uppercase letters or digits, optionally including "." or "-" for share
 * classes (for example, "AAPL", "KO", "BRK-B", or "BRK.B").
 */
function validateDefaultTicker(ticker: unknown): string | null {
  if (typeof ticker !== 'string' || ticker.trim().length === 0) {
    return 'DEFAULT_TICKER must be a non-empty string (e.g., "AAPL").';
  }
  const trimmed = ticker.trim();
  if (!/^[A-Z0-9.-]{1,10}$/.test(trimmed)) {
    return `DEFAULT_TICKER ("${ticker}") must be 1–10 uppercase alphanumeric characters (optional "." or "-", e.g., "AAPL" or "BRK-B").`;
  }
  return null;
}

/**
 * Checks that the app version is a non-empty string matching a standard
 * major.minor (or major.minor.patch) numeric version template, with an
 * optional pre-release suffix (for example, "0.1", "1.0.0", or "1.0.0-beta.1").
 */
function validateVersion(version: unknown): string | null {
  if (typeof version !== 'string' || version.trim().length === 0) {
    return 'VERSION must be a non-empty string (e.g., "0.1").';
  }
  const trimmed = version.trim();
  if (!/^\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/.test(trimmed)) {
    return `VERSION ("${version}") must follow a standard version template (e.g., "0.1", "1.0.0", or "1.0.0-beta.1").`;
  }
  return null;
}

/**
 * Verifies that all settings in envSettings.ts are non-empty and match
 * their expected formats. Throws an Error if any setting is invalid.
 */
export function validateEnvSettings(): EnvSettingsValidationResult {
  const errors = [
    validateDefaultTicker(DEFAULT_TICKER),
    validateVersion(VERSION),
  ].filter((err): err is string => err !== null);

  if (errors.length > 0) {
    throw new Error(`Invalid envSettings.ts configuration:\n- ${errors.join('\n- ')}`);
  }

  return { valid: true, errors: [] };
}
