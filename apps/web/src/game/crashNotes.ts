/** Sends short notes about faults to the game server, so pilot problems can be fixed. At most three a visit. */
export function sendCrashNotes(): void {
  let left = 3;
  const send = (error: unknown) => {
    if (left-- <= 0) return;
    const { message, stack } = error instanceof Error ? error : { message: String(error), stack: '' };
    void fetch('/error', { method: 'POST', body: JSON.stringify({ message, stack, build: __BUILD_ID__ }) }).catch(() => {});
  };
  window.addEventListener('error', (e) => send(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => send(e.reason));
}
