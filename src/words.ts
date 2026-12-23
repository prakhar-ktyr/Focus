// How Focus describes protection. The dashboard and the menu bar say the same.
import { lasting, untilLabel } from './format.js';
import {
  currentTask,
  endOfLock,
  formatLength,
  nextBlock,
  protectedUntil,
  validLength,
  type State,
} from './policy.js';

export const statusText = (state: State, now: number) => {
  const end = protectedUntil(state, now);
  if (end) return 'Protected ' + lasting(end, now);
  const next = nextBlock(state, now);
  return 'Protection off' + (next ? ' until ' + untilLabel(next.start, now) : '');
};

// Whole minutes compare, as the times show minutes.
const later = (a: number, b: number) => Math.floor(a / 60000) > Math.floor(b / 60000);
const extendsTo = (end: number, now: number) =>
  end === Infinity
    ? 'extends protection, and your blocks then keep it on with no end'
    : 'extends protection to ' + untilLabel(end, now);

// The study time a break keeps for later, in whole minutes.
export function timeLeft(state: State, now: number) {
  const session = state.session;
  return session ? Math.max(1, Math.ceil((session.ends - (session.pausedAt ?? now)) / 60000)) : 0;
}

// What the session, or pressing Start for `minutes`, means for the ban list.
export function promiseText(state: State, minutes: number, now: number): string {
  const session = state.session;
  const end = protectedUntil(state, now);
  const left = formatLength(timeLeft(state, now));
  if (session?.pausedAt) {
    if (!end)
      return 'Your ban list is off during this break. Resuming turns it back on for the last ' + left + '.';
    // Resuming keeps the ban list on for at least the time that is left.
    const resumed = protectedUntil(state, now, endOfLock(state, now, now + session.ends - session.pausedAt));
    return (
      'Your ban list stays active ' +
      lasting(end, now) +
      (later(resumed, end)
        ? '. Resuming finishes the last ' + left + ' and ' + extendsTo(resumed, now) + '.'
        : '. Resume anytime to finish the last ' + left + '.')
    );
  }
  if (session)
    return (
      'Your ban list stays active ' + lasting(end, now) + ', even if you take a break or stop the timer.'
    );
  if (!currentTask(state)) {
    if (end) return 'Your ban list is on ' + lasting(end, now) + '.';
    return state.schedule.some((block) => block.on)
      ? 'Add a task to start a session. Your protected hours run without one.'
      : 'Add a task to start a session.';
  }
  if (!validLength(minutes)) return 'Choose a length from 5 minutes to 8 hours.';
  const planned = protectedUntil(state, now, endOfLock(state, now, now + minutes * 60000));
  if (!end) return 'Starting activates your ban list ' + lasting(planned, now) + '. No early unlock.';
  // Protection that is already on can outlast the session, such as an all-day block.
  if (!later(planned, end))
    return 'Protection is already on ' + lasting(end, now) + ', so starting only runs the timer.';
  return 'Starting ' + extendsTo(planned, now) + '. No early unlock.';
}
