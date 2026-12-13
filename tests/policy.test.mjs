import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, update, nextStart, videoID, lesson, permittedVideo } from '../dist/extension/policy.js';

const sat = (hour, minute = 0) => new Date(2026, 11, 19, hour, minute).getTime();
const now = sat(13, 40);
const start = { type: 'start', minutes: 10 };
function scheduled() {
  const state = initial();
  state.schedule.weekends.enabled = true;
  return state;
}
const read = (s, t) => update(s, { type: 'read' }, t);
const act = (s, a) => update(s, typeof a === 'string' ? { type: a } : a, now);
const link = 'https://youtu.be/dQw4w9WgXcQ?list=foo';

test('a fresh profile is idle, with no unrequested restrictions', () => {
  assert.equal(read(initial(), now).until, 0);
  assert.equal(nextStart(initial().schedule, now), undefined);
});
test('late wake, exact boundaries and next local start', () => {
  const s = scheduled();
  assert.equal(read(s, sat(5, 59)).until, 0);
  assert.equal(read(s, sat(6)).until, sat(16));
  assert.equal(read(s, now).until, sat(16));
  assert.equal(read(s, sat(16)).until, 0);
  assert.equal(nextStart(s.schedule, now), sat(30));
});
test('no schedule change, stop, break, task switch or completion releases an active lock', () => {
  let s = act(scheduled(), start);
  s = act(s, { type: 'schedule', schedule: initial().schedule });
  for (const action of ['pause', 'resume', 'stop', start, { type: 'select', id: 'story' }, 'done']) {
    s = act(s, action);
    assert.equal(s.until, sat(16));
  }
  assert.equal(read(s, sat(17)).until, 0);
});
test('manual locks merge with scheduled windows in either direction', () => {
  assert.equal(update(scheduled(), start, sat(5, 55)).until, sat(16));
  assert.equal(update(scheduled(), start, sat(15, 55)).until, sat(16, 5));
  assert.equal(read(act(initial(), start), sat(13, 50)).session, undefined);
});
test('pause freezes elapsed study time, resume never silently extends a lock', () => {
  const s = update(act(initial(), start), { type: 'pause' }, sat(13, 43));
  const resumed = update(s, { type: 'resume' }, sat(13, 45));
  assert.equal(resumed.session.ends, sat(13, 50));
  assert.equal(resumed.session.started, sat(13, 42));
  assert.equal(read(s, sat(14)).session, undefined);
});
test('one extra lesson shared across starts and tasks, cleared only at expiry', () => {
  let s = act(act(scheduled(), start), { type: 'video', link });
  assert.equal(permittedVideo(s), 'dQw4w9WgXcQ');
  assert.equal(permittedVideo(act(s, 'pause')), undefined);
  s = act(act(s, { type: 'select', id: 'story' }), start);
  assert.equal(lesson(s), undefined);
  assert.throws(() => act(s, { type: 'video', link }));
  assert.equal(read(s, sat(16)).extra, undefined);
});
test('saved videos are fixed while protected and available only for active study', () => {
  const s = act(initial(), { type: 'video', link });
  assert.equal(permittedVideo(s), undefined);
  assert.equal(permittedVideo(act(s, start)), videoID(link));
  assert.throws(() => act(act(s, start), 'removeVideo'));
  assert.equal(permittedVideo(read(act(s, start), sat(13, 50))), undefined);
});
test('reject unrelated domains, executable links, malformed times and unsanctioned actions', () => {
  assert.equal(videoID('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=foo'), videoID(link));
  for (const url of [
    'https://youtube.com.bad/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://youtu.be/123',
  ])
    assert.throws(() => videoID(url));
  for (const url of ['javascript:alert(1)', 'file:///tmp/file', 'https://m.reddit.com'])
    assert.throws(() => act(initial(), { type: 'add', title: 'task', note: '', url }));
  const { schedule } = initial();
  schedule.weekdays.end = '29:02';
  assert.throws(() => act(initial(), { type: 'schedule', schedule }));
  assert.throws(() => act(initial(), 'unlock'));
});
