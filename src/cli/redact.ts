const URL_PATTERN = /[a-z][a-z\d+.-]*:\/\/[^\s"'<>`]+/gi;
const USER_INFO_PATTERN = /^([a-z][a-z\d+.-]*:\/\/)[^/?#]*@/i;
const SENSITIVE_PARAMETER_PATTERN =
  /([?&#;][^=&#;]*(?:token|key|secret|sig|auth|pass|pwd|credential|session|jwt|code)[^=&#;]*=)[^&#;]*/gi;

export const REDACTED = 'REDACTED';

/** Hides user information and sensitive query values in every URL found in a string. */
export function redactUrlCredentials(value: string): string {
  return value.replace(URL_PATTERN, url =>
    url.replace(USER_INFO_PATTERN, `$1${REDACTED}@`).replace(SENSITIVE_PARAMETER_PATTERN, `$1${REDACTED}`)
  );
}

/** Returns a copy with URL credentials hidden in every string value and object key. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactUrlCredentials(value) as T;
  if (Array.isArray(value)) return value.map(item => redactDeep(item) as unknown) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redactUrlCredentials(key), redactDeep(item) as unknown])
    ) as T;
  }
  return value;
}
