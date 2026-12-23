import test from 'node:test';
import assert from 'node:assert/strict';

// Daylight saving needs a time zone that has it. New York skips 2:00 to 3:00 AM on 14 March 2027
// and repeats 1:00 to 2:00 AM on 7 November.
process.env.TZ = 'America/New_York';
const { delayedBlock, windows, upcoming, nextStart } = await import('../dist/extension/schedule.js');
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

test('a delay across a clock change keeps its real length, or is refused in the repeated hour', () => {
  const minutes = 60000;
  // 1:45 AM and 30 minutes is 3:15 AM, as the hour from 2:00 is skipped.
  assert.equal(delayedBlock(march(14, 1, 45) + 30 * minutes, 50).start, '03:15');
  const across = delayedBlock(march(14, 1, 30), 50);
  assert.equal(across.end, '03:20');
  assert.deepEqual(windows([across], new Date(2027, 2, 14), 1), [
    { start: march(14, 1, 30), end: march(14, 1, 30) + 50 * minutes },
  ]);
  // A local time in the repeated hour means the first one, so a block can't use the second.
  const first = new Date(2027, 10, 7, 1, 45).getTime();
  assert.equal(delayedBlock(first, 10).start, '01:45');
  assert.equal(delayedBlock(first, 30), undefined);
  assert.equal(delayedBlock(first + 30 * minutes, 50), undefined);
  assert.equal(delayedBlock(first + 90 * minutes, 50).start, '02:15');
  const rest = delayedBlock(first - 60 * minutes);
  assert.deepEqual([rest.start, rest.end], ['00:45', '00:00']);
  assert.equal(windows([rest], new Date(2027, 10, 7), 1)[0].end, new Date(2027, 10, 8).getTime());
});
