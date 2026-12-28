// Locks after a stretch with no activity. No app imports, so it is tested under Node.
export const IDLE_LOCK_MS = 15 * 60 * 1000;

/** `check` compares clock times, so it also holds after a sleeping laptop or a throttled background tab. */
export function createIdleLock(lock: () => void, ms = IDLE_LOCK_MS, now = () => Date.now()) {
  let last = now();
  const check = () => {
    if (now() - last < ms) return false;
    lock();
    return true;
  };
  return {
    check,
    /** Call on user input. Input after the deadline locks rather than extends. */
    touch() {
      check();
      last = now();
    },
  };
}
