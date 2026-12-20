import test from 'node:test';
import assert from 'node:assert/strict';

// Daylight saving needs a time zone that has it. New York skips 2:00 to 3:00 AM on 14 March 2027.
process.env.TZ = 'America/New_York';
const { windows, upcoming, nextStart } = await import('../dist/extension/schedule.js');
const { endOfLock } = await import('../dist/extension/policy.js');

const block = (fields) => ({ days: [], dates: [], on: true, ...fields });
const march = (day, hour = 0, minute = 0) => new Date(2027, 2, day, hour, minute).getTime();

test('a block inside the hour that daylight saving skips does not run that day', () => {
  assert.equal(new Date(march(14, 12)).getTimezoneOffset(), 240);
  const skipped = [block({ days: [0, 1], start: '02:30', end: '03:00' })];
  // Sunday the 14th has no window. Monday's runs as usual.
  assert.deepEqual(windows(skipped, new Date(2027, 2, 14), 1), []);
  assert.deepEqual(windows(skipped, new Date(2027, 2, 15), 1), [
    { start: march(15, 2, 30), end: march(15, 3) },
  ]);
  assert.equal(nextStart(skipped, march(13, 12)), march(15, 2, 30));
  for (const w of upcoming(skipped, march(13, 12))) assert(w.end > w.start);
  assert.equal(endOfLock({ until: 0, schedule: skipped }, march(14, 3, 10)), 0);
  // A block across the skipped hour is an hour shorter that night.
  const across = [block({ days: [0], start: '01:00', end: '04:00' })];
  const [night] = windows(across, new Date(2027, 2, 14), 1);
  assert.equal(night.end - night.start, 2 * 3600000);
});
