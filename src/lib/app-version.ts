/** Sent on window when a save fails because the open app is older than the server. */
export const OLD_VERSION_EVENT = "app-old-version";

/**
 * After an update, a phone that still has the old app open can't save: Next
 * answers 'Server Action "..." was not found on the server'.
 */
export const isOldVersionError = (e: unknown) =>
  /server action.*(not found|failed to find)|failed to find server action/i.test(e instanceof Error ? e.message : String(e ?? ""));

/** Plain words for a failed save; also brings up the Update bar if the app is out of date. */
export function saveErrorText(e: unknown, otherwise: string): string {
  if (!isOldVersionError(e)) return otherwise;
  window.dispatchEvent(new Event(OLD_VERSION_EVENT));
  return "This didn't save because the app was updated. Tap Update at the top, then do it again.";
}
