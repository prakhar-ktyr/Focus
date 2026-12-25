import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, update } from '../dist/extension/policy.js';
import { promiseText, statusText } from '../dist/extension/words.js';
import { helperWindows, NO_END } from '../dist/extension/menu.js';
import { clockTime, dateLabel, startLabel, untilLabel } from '../dist/extension/format.js';
import { ALL_DAY, delayedBlock } from '../dist/extension/schedule.js';

// Saturday 19 December 2026, at local hours from midnight.
const sat = (hour, minute = 0) => new Date(2026, 11, 19, hour, minute).getTime();
const block = (fields) => ({ days: [], dates: [], start: '09:00', end: '17:00', on: true, ...fields });
const planned = (...schedule) => ({ ...initial(), schedule });
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const act = (s, action, now) => update(s, typeof action === 'string' ? { type: action } : action, now);

test('the status and Start say when protection really ends', () => {
  const always = act(planned(block({ days: everyDay, ...ALL_DAY })), 'read', sat(13));
  assert.equal(statusText(always, sat(13)), 'Protected while your blocks stay on');
  assert.equal(
    promiseText(always, 25, sat(13)),
    'Protection is already on while your blocks stay on, so starting only runs the timer.',
  );
  // On Friday night, two hours run into a weekend of all-day blocks.
  const weekend = planned(block({ days: [0, 6], ...ALL_DAY }));
  assert.equal(statusText(weekend, sat(-1)), 'Protection off until midnight');
  assert.match(
    promiseText(weekend, 120, sat(-1)),
    /^Starting activates your ban list until the end of \S+\. No early unlock\.$/,
  );
  assert.match(promiseText(weekend, 3, sat(-1)), /from 5 minutes to 8 hours/);
  // A session that ends after a block extends protection to its own end.
  const evening = act(
    planned(block({ dates: ['2026-12-19'], start: '13:00', end: '14:00' })),
    'read',
    sat(13, 30),
  );
  assert.match(
    promiseText(evening, 60, sat(13, 30)),
    /^Starting extends protection to .+\. No early unlock\.$/,
  );
  // While protection is off, the status says when it next turns on, if it does.
  assert.equal(statusText(planned(), sat(13)), 'Protection off');
  assert.equal(statusText(planned(block({ days: everyDay, on: false })), sat(13)), 'Protection off');
  assert.equal(
    statusText(planned(delayedBlock(sat(13, 30) + 20000, 50)), sat(13)),
    'Protection off until ' + clockTime(sat(13, 30)),
  );
  assert.equal(
    statusText(planned(block({ days: [1] })), sat(13)),
    'Protection off until ' + untilLabel(sat(48 + 9), sat(13)),
  );
  // With no task, Start has nothing to start.
  const empty = { ...planned(), tasks: [] };
  delete empty.current;
  assert.equal(promiseText(empty, 25, sat(13)), 'Add a task to start a session.');
  assert.match(
    promiseText({ ...empty, schedule: weekend.schedule }, 25, sat(-1)),
    /protected hours run without one/,
  );
});

test('a break says whether resuming extends protection', () => {
  const running = act(planned(), { type: 'start', minutes: 60 }, sat(13));
  assert.match(
    promiseText(running, 60, sat(13, 1)),
    /^Your ban list stays active until .+, even if you take a break or stop the timer\.$/,
  );
  const paused = act(running, 'pause', sat(13, 20));
  // As the break starts, the time left fits inside the protection.
  assert.match(
    promiseText(paused, 60, sat(13, 20)),
    /^Your ban list stays active until .+\. Resume anytime to finish the last 40 min\.$/,
  );
  // Each minute of break moves the end of the last 40 minutes later.
  assert.match(
    promiseText(paused, 60, sat(13, 50)),
    /^Your ban list stays active until .+\. Resuming finishes the last 40 min and extends protection to .+\.$/,
  );
  // Protection that outlasts the time left, such as an all-day block, needs no extension.
  const covered = act(
    { ...paused, schedule: [block({ dates: ['2026-12-19'], ...ALL_DAY })] },
    'read',
    sat(13, 50),
  );
  assert.match(
    promiseText(covered, 60, sat(13, 50)),
    /^Your ban list stays active until midnight\. Resume anytime/,
  );
  // After protection ends, the break leaves the ban list off.
  const expired = act(paused, 'read', sat(14, 30));
  assert.equal(
    promiseText(expired, 60, sat(14, 30)),
    'Your ban list is off during this break. Resuming turns it back on for the last 40 min.',
  );
});

test('the promise says when a task opens YouTube', () => {
  const idle = planned();
  idle.tasks[0].youTube = true;
  const promise = (s, at = sat(13)) => promiseText(s, 60, at);
  assert.match(promise(idle), /No early unlock\. YouTube stays open while the timer runs\.$/);
  const running = act(idle, { type: 'start', minutes: 60 }, sat(13));
  assert.match(
    promise(running),
    /^YouTube is open while the timer runs\. The rest of your ban list stays active until \S+/,
  );
  const paused = act(running, 'pause', sat(13, 20));
  assert.match(promise(paused, sat(13, 20)), /YouTube opens again when you resume\.$/);
  assert.match(
    promise(act(paused, 'read', sat(14, 30)), sat(14, 30)),
    /for the last 40 min, apart from YouTube\.$/,
  );
  // Protection that is already on, with and without a session that outlasts it.
  const locked = act({ ...idle, until: sat(13, 30) }, 'read', sat(13));
  assert.match(promise(locked), /No early unlock\. YouTube opens while the timer runs\.$/);
  assert.match(
    promiseText(locked, 10, sat(13)),
    /^Protection is already on until .+\. Starting opens YouTube while the timer runs\.$/,
  );
  // Without a YouTube ban there is nothing to say.
  idle.bans.sites = ['x.com'];
  assert.doesNotMatch(promise(idle), /YouTube/);
});

test('the Mac helper keeps the real end of blocks that run past its four weeks', () => {
  // Every day, all day, has no end.
  assert.equal(helperWindows(planned(block({ days: everyDay, ...ALL_DAY })), sat(13)).at(-1).end, NO_END);
  // Dates from 14 to 20 January run past the four weeks and end with the 20th.
  const dates = [
    '2027-01-14',
    '2027-01-15',
    '2027-01-16',
    '2027-01-17',
    '2027-01-18',
    '2027-01-19',
    '2027-01-20',
  ];
  const last = helperWindows(planned(block({ dates, ...ALL_DAY })), sat(13)).at(-1);
  assert.deepEqual(last, { start: new Date(2027, 0, 14).getTime(), end: new Date(2027, 0, 21).getTime() });
  // An evening block ends where it ends.
  const evenings = helperWindows(planned(block({ days: everyDay, start: '20:00', end: '21:30' })), sat(13));
  assert.equal(evenings.at(-1).end - evenings.at(-1).start, 90 * 60000);
});

test('starts, ends and dates read naturally', () => {
  const now = sat(13);
  // A block that runs all day starts on the day. One that starts at midnight but ends earlier keeps its time.
  assert.match(startLabel(sat(48), now, true), /^\S+$/);
  assert.match(startLabel(sat(48), now), / at /);
  assert.equal(dateLabel(new Date(2026, 11, 19), now), 'today');
  assert.equal(dateLabel(new Date(2026, 11, 20), now), 'tomorrow');
  // Dates half a year or more away name their year.
  assert.match(dateLabel(new Date(2027, 11, 18), now), /2027/);
  assert.doesNotMatch(dateLabel(new Date(2027, 0, 5), now), /2027/);
  assert.match(untilLabel(new Date(2027, 10, 1, 9).getTime(), now), /2027/);
});
