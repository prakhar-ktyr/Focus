import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initial,
  update,
  isStudio,
  nextBlock,
  nextOnce,
  nextStart,
  offersStudio,
  opensYouTube,
  protectedUntil,
  videoID,
  lesson,
  parseTasks,
  permittedStudio,
  permittedVideo,
  permittedYouTube,
  studyLink,
  formatLength,
  sameState,
  timeSpent,
  totalStudied,
  formatSpent,
  MAX_HISTORY,
} from '../dist/extension/policy.js';
import { ALL_DAY, continuesUntil, delayedBlock, upcoming } from '../dist/extension/schedule.js';

const sat = (hour, minute = 0) => new Date(2026, 11, 19, hour, minute).getTime();
const now = sat(13, 40);
const start = { type: 'start', minutes: 10 };
// Weekends from 6 AM to 4 PM, the second suggestion, switched on.
function scheduled() {
  const state = initial();
  state.schedule[1].on = true;
  return state;
}
const read = (s, t) => update(s, { type: 'read' }, t);
const act = (s, a) => update(s, typeof a === 'string' ? { type: a } : a, now);
const link = 'https://youtu.be/dQw4w9WgXcQ?list=foo';
const ids = (s) => s.tasks.map((t) => t.id);
const add = (text) => ({ type: 'add', tasks: parseTasks(text) });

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
test('a break pauses the timer and resume gives back the time that was left', () => {
  const s = update(act(initial(), start), { type: 'pause' }, sat(13, 43));
  // The ban list stays on during the break, until the end shown at the start.
  assert.equal(read(s, sat(13, 49)).until, sat(13, 50));
  const resumed = update(s, { type: 'resume' }, sat(13, 45));
  assert.deepEqual([resumed.session.started, resumed.session.ends], [sat(13, 42), sat(13, 52)]);
  assert.equal(resumed.until, sat(13, 52));
  // A break can outlast the protection. Resuming turns it back on for the time left.
  const late = read(s, sat(14));
  assert.deepEqual([late.until, late.session.pausedAt], [0, sat(13, 43)]);
  const back = update(late, { type: 'resume' }, sat(14));
  assert.deepEqual([back.session.ends, back.until], [sat(14, 7), sat(14, 7)]);
  assert.equal(read(back, sat(14, 7)).session, undefined);
  // Stopping ends the session but not the protection. A paused session must be resumed or stopped first.
  assert.equal(update(resumed, { type: 'stop' }, sat(13, 46)).until, sat(13, 52));
  assert.throws(() => update(s, start, sat(13, 44)), /Resume or stop/);
});
test('one extra lesson per window stays with its task across switches and restarts', () => {
  let s = act(act(scheduled(), start), { type: 'video', link });
  assert.equal(permittedVideo(s), 'dQw4w9WgXcQ');
  assert.equal(permittedVideo(act(s, 'pause')), undefined);
  s = act(s, { type: 'select', id: 'story' });
  assert.equal(lesson(s), undefined);
  assert.equal(permittedVideo(s), undefined);
  assert.throws(() => act(s, { type: 'video', link }));
  assert.equal(permittedVideo(act(s, { type: 'select', id: 'two-sum' })), 'dQw4w9WgXcQ');
  s = act(act(s, 'stop'), start);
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
  for (const [url, message] of [
    ['javascript:alert(1)', /starts with https:\/\//],
    ['file:///tmp/file', /starts with https:\/\//],
    ['https://user:secret@example.org/', /without sign-in/],
    // A trailing dot names the same banned host.
    ['https://x.com./home', /x\.com is on your ban list/],
    ['example.org/notes', /full web address/],
    ['https://m.reddit.com', /m\.reddit\.com is on your ban list/],
  ])
    assert.throws(() => act(initial(), { type: 'add', tasks: [{ title: 'task', note: '', url }] }), message);
  const { schedule } = initial();
  schedule[0].end = '29:02';
  assert.throws(() => act(initial(), { type: 'schedule', schedule }), /start and end time/);
  assert.throws(() => act(initial(), 'unlock'));
});

test('sessions run from 5 minutes to 8 hours and the last length is remembered', () => {
  assert.equal(initial().minutes, 10);
  for (const minutes of [5, 90, 125, 480]) {
    const s = act(initial(), { type: 'start', minutes });
    assert.equal(s.session.ends, now + minutes * 60000);
    assert.equal(s.until, now + minutes * 60000);
    assert.equal(s.minutes, minutes);
    assert.equal(read(act(s, 'stop'), s.until).minutes, minutes);
  }
  for (const minutes of [0, 4, 481, 2.5, NaN, '60', undefined])
    assert.throws(() => act(initial(), { type: 'start', minutes }), /5 minutes to 8 hours/);
  // A late session continues into the next day's scheduled window.
  assert.equal(update(scheduled(), { type: 'start', minutes: 480 }, sat(23)).until, sat(24 + 16));
  assert.deepEqual([10, 60, 90, 125, 480].map(formatLength), [
    '10 min',
    '1 hr',
    '1 hr 30 min',
    '2 hr 5 min',
    '8 hr',
  ]);
});
test('any task can be chosen at any time without stopping the timer or reordering', () => {
  const started = act(initial(), start);
  const s = act(started, { type: 'select', id: 'story' });
  assert.equal(s.current, 'story');
  assert.deepEqual(ids(s), ['two-sum', 'event-loop', 'story']);
  assert.deepEqual(s.session, started.session);
  assert.equal(s.until, started.until);
  assert.throws(() => act(s, { type: 'select', id: 'missing' }), /no longer in your list/);
});
test('finishing or removing the current task moves to a neighbour and keeps the timer', () => {
  let s = act(act(initial(), start), { type: 'select', id: 'event-loop' });
  const session = s.session;
  s = act(s, 'done');
  assert.equal(s.current, 'story');
  assert.equal(s.completed, 1);
  s = act(s, { type: 'delete', id: 'two-sum' });
  assert.equal(s.current, 'story');
  s = act(act(s, add('Later')), { type: 'select', id: 'story' });
  s = act(s, { type: 'delete', id: 'story' });
  assert.equal(s.tasks[0].title, 'Later');
  assert.equal(s.current, s.tasks[0].id);
  s = act(s, 'done');
  assert.deepEqual([s.tasks, s.current, s.completed], [[], undefined, 2]);
  assert.deepEqual(s.session, session);
  assert.throws(() => act(act(s, 'stop'), start), /Choose a task/);
  assert.throws(() => act(s, { type: 'delete', id: 'story' }), /no longer in your list/);
  // Removing the last task in the list selects the one before it.
  assert.equal(
    act(act(initial(), { type: 'select', id: 'story' }), { type: 'delete', id: 'story' }).current,
    'event-loop',
  );
});
test('several tasks are added at once after the current ones, all or none', () => {
  const s = act(initial(), add('Read about heaps\nPractice tries https://example.org/tries\n\n'));
  assert.deepEqual(
    s.tasks.slice(3).map(({ title, url }) => [title, url]),
    [
      ['Read about heaps', ''],
      ['Practice tries', 'https://example.org/tries'],
    ],
  );
  assert.equal(s.current, 'two-sum');
  assert.throws(
    () => act(initial(), add('Fine\nPlaylist https://www.youtube.com/playlist?list=abc')),
    /“Playlist”: Link to one YouTube video/,
  );
  const first = act({ ...initial(), tasks: [] }, add('A\nB'));
  assert.deepEqual([first.current, first.tasks.length], [first.tasks[0].id, 2]);
  const many = (n) =>
    Array.from({ length: n }, (_, i) => ({ id: 't' + i, title: 'T' + i, note: '', url: '' }));
  assert.throws(() => act(initial(), { type: 'add', tasks: [] }), /Enter a task/);
  assert.throws(() => act(initial(), { type: 'add', tasks: many(101) }), /up to 100/);
  assert.equal(act({ ...initial(), tasks: many(450) }, { type: 'add', tasks: many(50) }).tasks.length, 500);
  assert.throws(
    () => act({ ...initial(), tasks: many(450) }, { type: 'add', tasks: many(51) }),
    /holds up to 500/,
  );
  assert.throws(() => act(initial(), add('x'.repeat(101))), /100 characters or fewer/);
  assert.equal(act(initial(), add('x'.repeat(100))).tasks.at(-1).title.length, 100);
});
test('pasted lists become tasks with their links', () => {
  assert.deepEqual(
    parseTasks(`
      - Two Sum https://leetcode.com/problems/two-sum/
      [Valid Parentheses](https://leetcode.com/problems/valid-parentheses/)
      * [ ] Read (https://developer.mozilla.org/en-US/docs/Web/API).
      https://www.example.org/guides/heaps/
      <https://en.wikipedia.org/wiki/Heap_(data_structure)>
      Trie notes — https://example.org/trie, then practice

      1. Rehearse a project story (two minutes)
    `),
    [
      ['Two Sum', 'https://leetcode.com/problems/two-sum/'],
      ['Valid Parentheses', 'https://leetcode.com/problems/valid-parentheses/'],
      ['Read', 'https://developer.mozilla.org/en-US/docs/Web/API'],
      ['example.org/guides/heaps', 'https://www.example.org/guides/heaps/'],
      ['en.wikipedia.org/wiki/Heap_(data_structure)', 'https://en.wikipedia.org/wiki/Heap_(data_structure)'],
      ['Trie notes — then practice', 'https://example.org/trie'],
      ['Rehearse a project story (two minutes)', ''],
    ].map(([title, url]) => ({ title, note: '', url })),
  );
  assert.deepEqual(parseTasks(' \n\n  '), []);
  // Numbered lists lose their numbers, but a title that starts with a number keeps it.
  assert.deepEqual(
    parseTasks('2) Sketch a stack\n10. Review\n3 sum problems\n1.5 hours of reading').map((t) => t.title),
    ['Sketch a stack', 'Review', '3 sum problems', '1.5 hours of reading'],
  );
});
test('editing renames a task, updates its next step and link, and checks the link', () => {
  const s = act(initial(), {
    type: 'edit',
    id: 'story',
    title: ' Tell the story ',
    note: 'Start with the decision',
    url: 'https://example.org/story',
  });
  assert.deepEqual(s.tasks[2], {
    id: 'story',
    title: 'Tell the story',
    note: 'Start with the decision',
    url: 'https://example.org/story',
  });
  assert.equal(s.current, 'two-sum');
  const edit = { type: 'edit', id: 'story', title: 'Story', note: '' };
  assert.throws(() => act(initial(), { ...edit, url: 'https://x.com/home' }), /x\.com is on your ban list/);
  assert.throws(() => act(initial(), { ...edit, title: ' ', url: '' }), /Enter a task title/);
  assert.throws(() => act(initial(), { ...edit, id: 'missing', url: '' }), /no longer in your list/);
});
test('a YouTube link becomes the task’s tutorial, only outside protected windows', () => {
  const pasted =
    'Learn JavaScript https://www.youtube.com/watch?v=EerdGm-ehJQ\n- Shorter https://youtu.be/dQw4w9WgXcQ';
  let s = act(initial(), add(pasted));
  assert.deepEqual(
    s.tasks.slice(3).map(({ title, url, video }) => [title, url, video]),
    [
      ['Learn JavaScript', '', 'EerdGm-ehJQ'],
      ['Shorter', '', 'dQw4w9WgXcQ'],
    ],
  );
  // Start opens the resource, or else the tutorial.
  assert.equal(studyLink(s, now), 'https://leetcode.com/problems/two-sum/');
  s = act(s, { type: 'select', id: s.tasks[3].id });
  assert.equal(studyLink(s, now), 'https://www.youtube.com/watch?v=EerdGm-ehJQ');
  assert.equal(permittedVideo(act(s, start)), 'EerdGm-ehJQ');
  assert.equal(studyLink(act(s, { type: 'select', id: 'story' }), now), '');
  // Editing the link replaces the tutorial. A protected window keeps it fixed.
  const edit = { type: 'edit', id: 'story', title: 'Story', note: '' };
  const story = (state) => state.tasks.find((t) => t.id === 'story');
  assert.deepEqual(story(act(initial(), { ...edit, url: link })), {
    id: 'story',
    title: 'Story',
    note: '',
    url: '',
    video: 'dQw4w9WgXcQ',
  });
  const locked = act(act(act(initial(), { ...edit, url: link }), { type: 'select', id: 'story' }), start);
  assert.equal(story(act(locked, { ...edit, note: 'Pause at 2:00', url: link })).note, 'Pause at 2:00');
  assert.equal(story(act(locked, { ...edit, url: '' })).video, 'dQw4w9WgXcQ');
  assert.throws(() => act(locked, { ...edit, url: 'https://youtu.be/EerdGm-ehJQ' }), /after protection ends/);
  assert.throws(() => act(locked, add('Another https://youtu.be/EerdGm-ehJQ')), /after protection ends/);
  assert.throws(() => act(scheduled(), add('Another https://youtu.be/EerdGm-ehJQ')), /after protection ends/);
  // A trailing dot doesn't turn a lesson into an ordinary link.
  assert.equal(
    act(initial(), add('Dot https://www.youtube.com./watch?v=EerdGm-ehJQ')).tasks.at(-1).video,
    'EerdGm-ehJQ',
  );
  // Without a YouTube ban, a video is an ordinary resource.
  const open = initial();
  open.bans.sites = open.bans.sites.filter((site) => site !== 'youtube.com');
  const plain = act(act(open, start), add('Watch https://youtu.be/EerdGm-ehJQ'));
  assert.deepEqual(plain.tasks.at(-1).url, 'https://youtu.be/EerdGm-ehJQ');
  assert.equal(plain.tasks.at(-1).video, undefined);
  assert.throws(() => videoID('not a link'), /Paste a YouTube watch or youtu\.be link/);
});
test('a task can open YouTube Studio despite a YouTube ban, only while its timer runs', () => {
  const studio = 'https://studio.youtube.com';
  // Its address works as people type it. Others that only look like it are not links to it.
  assert.deepEqual(
    parseTasks(`
      Upload my first Short studio.youtube.com
      Check numbers (Studio.YouTube.com/channel/UC1/analytics).
      studio.youtube.com
      Reply to comments https://studio.youtube.com/channel/UC1/comments
      Learn studio.youtube.com https://example.org/guide
      Read studio.youtube.com.example.org
      Write to me@studio.youtube.com
      Open my-studio.youtube.com
    `).map(({ title, url }) => [title, url]),
    [
      ['Upload my first Short', studio],
      ['Check numbers', 'https://Studio.YouTube.com/channel/UC1/analytics'],
      ['studio.youtube.com', studio],
      ['Reply to comments', studio + '/channel/UC1/comments'],
      ['Learn studio.youtube.com', 'https://example.org/guide'],
      ['Read studio.youtube.com.example.org', ''],
      ['Write to me@studio.youtube.com', ''],
      ['Open my-studio.youtube.com', ''],
    ],
  );
  assert(isStudio('https://Studio.YouTube.com/channel/UC1'));
  for (const url of [
    '',
    'studio.youtube.com',
    'https://studio.youtube.com.example.org/',
    'https://studio.youtube.com./',
    'https://studio.youtube.com:444/',
    'https://my-studio.youtube.com/',
    'https://example.org/studio.youtube.com',
    'https://www.youtube.com/',
  ])
    assert(!isStudio(url), url);
  // Unlike a lesson, it can be added while protection is on.
  let s = act(scheduled(), add('Upload studio.youtube.com'));
  const upload = s.tasks.at(-1);
  assert.deepEqual([upload.title, upload.url, upload.video], ['Upload', studio, undefined]);
  s = act(s, { type: 'select', id: upload.id });
  const opens = (state) => [permittedStudio(state), studyLink(state, now)];
  assert.deepEqual(opens(s), [false, '']);
  s = act(s, start);
  assert.deepEqual(opens(s), [true, studio]);
  assert.deepEqual(opens(act(s, 'pause')), [false, '']);
  assert.deepEqual(opens(act(act(s, 'pause'), 'resume')), [true, studio]);
  assert.deepEqual(opens(act(s, 'stop')), [false, '']);
  assert.equal(permittedStudio(act(s, { type: 'select', id: 'story' })), false);
  assert.equal(permittedStudio(read(s, sat(13, 50))), false);
  // It leaves the task's lesson alone, and the lesson stays the only video that plays.
  const edit = { type: 'edit', id: 'two-sum', title: 'Two Sum', note: '', url: studio };
  const both = act(act(act(initial(), { type: 'video', link }), edit), start);
  assert.deepEqual([permittedVideo(both), permittedStudio(both)], ['dQw4w9WgXcQ', true]);
  assert.equal(studyLink(both, now), studio);
  // No other part of YouTube can be linked.
  for (const url of [
    'https://www.youtube.com/',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://music.youtube.com/',
  ])
    assert.throws(
      () => act(initial(), { ...edit, url }),
      /one YouTube video .+, or to studio\.youtube\.com\./,
    );
  assert.throws(() => act(initial(), { ...edit, url: 'https://studio.youtube.com./' }), /on your ban list/);
  // Banning Studio itself blocks it for every task, even one that already links to it.
  s = act(initial(), edit);
  s = act(s, { type: 'bans', bans: { ...s.bans, sites: [...s.bans.sites, 'studio.youtube.com'] } });
  assert.equal(offersStudio(s.bans), false);
  assert.deepEqual(opens(act(s, start)), [false, '']);
  assert.throws(() => act(s, add('Upload studio.youtube.com')), /studio\.youtube\.com is on your ban list/);
  // Without a YouTube ban it is an ordinary link, which nothing blocks.
  s = act(initial(), edit);
  s = act(s, { type: 'bans', bans: { ...s.bans, sites: ['x.com'] } });
  assert.deepEqual(opens(act(s, start)), [false, studio]);
  assert.equal(studyLink(act(act(s, start), 'pause'), now), studio);
});
test('a task can open all of YouTube while its timer runs, if that was turned on outside protection', () => {
  const channel = 'https://www.youtube.com/@some-channel';
  const edit = (fields) => ({
    type: 'edit',
    id: 'story',
    title: 'Research',
    note: '',
    url: channel,
    ...fields,
  });
  const research = (s) => s.tasks.find((t) => t.id === 'story');
  const opens = (state) => [permittedYouTube(state), studyLink(state, now)];
  // Such a task can link to any page of YouTube, but still not to another banned site.
  assert.throws(
    () => act(initial(), edit()),
    /For any other page, turn on Open all of YouTube in Edit task\./,
  );
  const allowed = act(act(initial(), edit({ youTube: true })), { type: 'select', id: 'story' });
  assert.deepEqual([research(allowed).url, research(allowed).youTube], [channel, true]);
  assert.throws(() => act(allowed, edit({ url: 'https://x.com/' })), /x\.com is on your ban list/);
  // During protection it opens only while the timer runs on that task.
  assert.deepEqual(opens(allowed), [false, channel]);
  const s = act({ ...allowed, schedule: scheduled().schedule }, 'read');
  assert.deepEqual(opens(s), [false, '']);
  const running = act(s, start);
  assert.deepEqual(opens(running), [true, channel]);
  for (const action of ['pause', 'stop', 'done', { type: 'select', id: 'two-sum' }])
    assert.equal(permittedYouTube(act(running, action)), false);
  assert.deepEqual(opens(act(act(running, 'pause'), 'resume')), [true, channel]);
  assert.equal(permittedYouTube(read(running, sat(13, 50))), false);
  // Its tutorial has no limits then, and leaves the one extra lesson for other tasks.
  let video = act(act(running, { type: 'video', link }), {
    type: 'video',
    link: 'https://youtu.be/EerdGm-ehJQ',
  });
  assert.deepEqual([lesson(video), video.extra], ['EerdGm-ehJQ', undefined]);
  assert.equal(lesson(act(video, 'removeVideo')), undefined);
  // An edit that doesn't mention the choice keeps it.
  video = research(act(running, edit({ url: link })));
  assert.deepEqual([video.url, video.video, video.youTube], ['', 'dQw4w9WgXcQ', true]);
  // During protection it can be turned off but not on, for this task or a new one.
  const off = act(running, edit({ url: '', youTube: false }));
  assert.deepEqual([permittedYouTube(off), 'youTube' in research(off)], [false, false]);
  const later = /open all of YouTube for a task after protection ends/;
  assert.throws(() => act(off, edit({ youTube: true })), later);
  assert.throws(() => act(s, { ...add('More'), tasks: [{ title: 'More', youTube: true }] }), later);
  assert.equal(research(update(off, edit({ youTube: true }), sat(17))).youTube, true);
  assert.throws(() => act(running, edit({ youTube: false })), /turn on Open all of YouTube/);
  // All of YouTube includes Studio, even when Studio is on the ban list too.
  const bans = (sites) => ({ type: 'bans', bans: { ...initial().bans, sites } });
  const studio = 'https://studio.youtube.com';
  const strict = act(act(allowed, bans(['youtube.com', 'studio.youtube.com'])), edit({ url: studio }));
  assert.deepEqual(opens(act(strict, start)), [true, studio]);
  // Without a YouTube ban there is nothing to open, and the choice waits.
  const free = act(act(allowed, bans(['x.com'])), edit({ note: 'Compare five' }));
  assert.deepEqual([opensYouTube(free), research(free).youTube], [false, true]);
  assert.deepEqual(opens(act(free, start)), [false, channel]);
});
test('an older queue keeps its first task selected and gains a session length', () => {
  const old = initial();
  delete old.current;
  delete old.minutes;
  old.tasks.reverse();
  const s = read(old, now);
  assert.deepEqual([s.current, s.minutes, ids(s)], ['story', 10, ['story', 'event-loop', 'two-sum']]);
  assert.equal(read({ ...old, current: 'gone', minutes: 9000 }, now).current, 'story');
  assert.equal(read({ ...old, minutes: 9000 }, now).minutes, 10);
});
test('a saved state read back with sorted keys is unchanged, so it is not rewritten', () => {
  const s = act(initial(), start);
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, sorted(value[k])]),
          )
        : value;
  assert.notEqual(JSON.stringify(sorted(s)), JSON.stringify(s));
  assert(sameState(sorted(s), s));
  assert(sameState(read(sorted(s), now), s));
  assert(!sameState(act(s, 'pause'), s));
  assert(!sameState(undefined, s));
});

const minute = 60000;
const at = (s, action, m) => update(s, typeof action === 'string' ? { type: action } : action, sat(13, m));
const spent = (s, id) => s.tasks.find((t) => t.id === id)?.spent ?? 0;

test('study time goes to the current task without breaks and stays in history until cleared', () => {
  let s = at(initial(), start, 0);
  s = at(s, { type: 'select', id: 'event-loop' }, 3);
  assert.equal(spent(s, 'two-sum'), 3 * minute);
  s = at(at(s, 'pause', 4), 'resume', 6);
  assert.equal(spent(s, 'event-loop'), minute);
  // A read changes nothing. The dashboard adds the running part itself.
  const live = update(s, { type: 'read' }, sat(13, 8));
  assert(sameState(live, s));
  assert.equal(timeSpent(live, live.tasks[1], sat(13, 8)), 3 * minute);
  s = at(s, 'done', 9);
  assert.deepEqual(s.history, [
    {
      id: 'event-loop',
      title: 'Trace the JavaScript event loop',
      spent: 4 * minute,
      ended: sat(13, 9),
      done: true,
    },
  ]);
  // The break moved the end to 13:12. The last three minutes go to the story.
  s = update(s, { type: 'read' }, sat(13, 15));
  assert.equal(s.session, undefined);
  assert.equal(spent(s, 'story'), 3 * minute);
  assert.equal(totalStudied(s, sat(13, 15)), 10 * minute);
  // A removed task keeps its study time in the history. An untouched one leaves nothing.
  s = at(s, { type: 'delete', id: 'story' }, 16);
  s = at(s, { type: 'add', tasks: [{ title: 'Fresh', note: '', url: '' }] }, 16);
  s = at(s, { type: 'delete', id: s.tasks.at(-1).id }, 17);
  assert.deepEqual(
    s.history.map(({ title, spent, done }) => [title, spent, done]),
    [
      ['Trace the JavaScript event loop', 4 * minute, true],
      ['Rehearse a project story', 3 * minute, false],
    ],
  );
  assert.equal(totalStudied(s, sat(13, 17)), 10 * minute);
  s = at(s, 'clearHistory', 18);
  assert.deepEqual([s.history, s.completed, spent(s, 'two-sum')], [[], 0, 3 * minute]);
  assert.equal(totalStudied(s, sat(13, 18)), 3 * minute);
});
test('study time survives a closed browser, an expired break, older sessions and an empty list', () => {
  assert.equal(spent(update(at(initial(), start, 0), { type: 'read' }, sat(14)), 'two-sum'), 10 * minute);
  assert.equal(
    spent(update(at(at(initial(), start, 0), 'pause', 5), { type: 'read' }, sat(14)), 'two-sum'),
    5 * minute,
  );
  // A session started before Focus 0.4 has no count yet. Its time so far goes to the current task.
  const old = { ...initial(), until: sat(13, 10), session: { started: sat(13), ends: sat(13, 10) } };
  assert.equal(spent(at(old, { type: 'select', id: 'story' }, 4), 'two-sum'), 4 * minute);
  // Time without a current task is not counted.
  let s = at(initial(), start, 0);
  for (const m of [1, 2, 3]) s = at(s, 'done', m);
  s = at(s, { type: 'add', tasks: [{ title: 'Late', note: '', url: '' }] }, 5);
  s = at(s, 'stop', 7);
  assert.equal(s.tasks[0].spent, 2 * minute);
  assert.equal(totalStudied(s, sat(13, 7)), 5 * minute);
});
test('a full history keeps the newest tasks and the total time', () => {
  const s = initial();
  s.history = Array.from({ length: MAX_HISTORY }, (_, i) => ({
    id: 'h' + i,
    title: 'Old ' + i,
    spent: minute,
    ended: 0,
    done: true,
  }));
  const next = act(s, 'done');
  assert.equal(next.history.length, MAX_HISTORY);
  assert.deepEqual([next.history[0].id, next.history.at(-1).id], ['h1', 'two-sum']);
  assert.equal(totalStudied(next, now), MAX_HISTORY * minute);
  assert.deepEqual([0, 30000, 59999, 90 * minute].map(formatSpent), [
    '0 min',
    '< 1 min',
    '< 1 min',
    '1 hr 30 min',
  ]);
});

const block = (fields) => ({ days: [], dates: [], start: '09:00', end: '17:00', on: true, ...fields });
const planned = (...schedule) => ({ ...initial(), schedule });
const everyDay = [0, 1, 2, 3, 4, 5, 6];

test('weekly blocks run only on their days', () => {
  // Mondays and Wednesdays from 9 to 5. 21 December 2026 is a Monday.
  const mon = (hour) => sat(48 + hour);
  const s = planned(block({ days: [1, 3] }));
  assert.equal(read(s, mon(10)).until, mon(17));
  assert.equal(read(s, mon(24 + 10)).until, 0);
  assert.equal(read(s, mon(48 + 10)).until, mon(48 + 17));
  assert.equal(nextStart(s.schedule, mon(17)), mon(48 + 9));
  assert.equal(read(planned(block({ days: [1, 3], on: false })), mon(10)).until, 0);
});
test('one-time blocks run on their dates, then leave the schedule', () => {
  // All of Saturday 19 and Monday 21 December.
  const s = planned(block({ dates: ['2026-12-19', '2026-12-21'], ...ALL_DAY }));
  assert.equal(read(s, sat(9)).until, sat(24));
  const sunday = read(s, sat(24 + 9));
  assert.equal(sunday.until, 0);
  assert.deepEqual(sunday.schedule[0].dates, ['2026-12-21']);
  assert.equal(nextStart(sunday.schedule, sat(24 + 9)), sat(48));
  assert.deepEqual(read(s, sat(72)).schedule, []);
  // A date weeks ahead is found as the next block.
  assert.equal(
    nextStart(planned(block({ dates: ['2027-02-01'] })).schedule, now),
    new Date(2027, 1, 1, 9).getTime(),
  );
});
test('all-day blocks on consecutive days protect until the end of the last one', () => {
  const weekend = planned(block({ dates: ['2026-12-19', '2026-12-20'], ...ALL_DAY }));
  assert.equal(read(weekend, sat(13)).until, sat(48));
  // Every day, all day, commits only through tomorrow. Removing the block cannot end it early.
  const always = read(planned(block({ days: everyDay, ...ALL_DAY })), sat(13));
  assert.equal(always.until, sat(48));
  const removed = update(always, { type: 'schedule', schedule: [] }, sat(14));
  assert.equal(removed.until, sat(48));
  assert.equal(read(removed, sat(48)).until, 0);
});
test('back-to-back blocks carry protection on, and one that starts as it ends is next', () => {
  // Every day, all day, never stops while it is on.
  const always = [block({ days: everyDay, ...ALL_DAY })];
  assert.equal(continuesUntil(always, sat(48)), Infinity);
  // From the end of Tuesday, weekdays run on to the end of Friday, and dates to the last one.
  assert.equal(continuesUntil([block({ days: [1, 2, 3, 4, 5], ...ALL_DAY })], sat(96)), sat(168));
  const dates = ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
  assert.equal(continuesUntil([block({ dates, ...ALL_DAY })], sat(48)), sat(120));
  // Nothing follows a weekend, or an evening block before the next evening.
  assert.equal(continuesUntil([block({ days: [0, 6], ...ALL_DAY })], sat(48)), 0);
  assert.equal(continuesUntil([block({ days: everyDay, start: '20:00', end: '21:30' })], sat(21, 30)), 0);
  // Protection committed until the end of Sunday never ends while every day, all day, is on.
  const locked = read(planned(...always), sat(13));
  assert.equal(locked.until, sat(48));
  assert.equal(protectedUntil(locked, sat(13)), Infinity);
  assert.equal(nextBlock(locked, sat(13)), undefined);
  assert.equal(nextStart(locked.schedule, sat(48)), sat(72));
  assert.deepEqual(nextBlock(planned(block({ days: [1, 2, 3, 4, 5], ...ALL_DAY })), sat(13)), {
    start: sat(48),
    end: sat(72),
  });
});
test('the real end of protection includes blocks that start as it ends, and the next block follows it', () => {
  const evenings = block({ days: everyDay, start: '20:00', end: '21:30' });
  // A session until 8 PM runs into tonight's block, so protection ends at 9:30 PM.
  const session = update(planned(evenings), { type: 'start', minutes: 60 }, sat(19));
  assert.equal(session.until, sat(21, 30));
  assert.equal(protectedUntil({ ...session, until: sat(20) }, sat(19)), sat(21, 30));
  assert.equal(nextBlock(session, sat(19)).start, sat(24 + 20));
  // Weekends all day, then weekday evenings: the next block is Monday evening.
  const weekend = read(
    planned(block({ days: [0, 6], ...ALL_DAY }), block({ ...evenings, days: [1, 2, 3, 4, 5] })),
    sat(13),
  );
  assert.equal(protectedUntil(weekend, sat(13)), sat(48));
  assert.deepEqual(nextBlock(weekend, sat(13)), { start: sat(48 + 20), end: sat(48 + 21, 30) });
  // A proposed end counts too, and nothing is protected once it has passed.
  assert.equal(protectedUntil(planned(block({ days: [0], ...ALL_DAY })), sat(23), sat(24)), sat(48));
  assert.equal(protectedUntil(read(weekend, sat(48)), sat(48)), 0);
});
test('a link saved before its site was banned stays closed while protected, and YouTube links become lessons', () => {
  const open = initial();
  open.bans.sites = open.bans.sites.filter((site) => !['youtube.com', 'reddit.com'].includes(site));
  let s = act(
    open,
    add('Video https://www.youtube.com/watch?v=EerdGm-ehJQ\nThread https://reddit.com/r/learn'),
  );
  const [video, thread] = s.tasks.slice(3).map((t) => t.id);
  assert.equal(s.tasks.find((t) => t.id === video).url, 'https://www.youtube.com/watch?v=EerdGm-ehJQ');
  // Banning YouTube again turns the saved video link into the task's lesson.
  s = act(s, { type: 'bans', bans: initial().bans });
  assert.deepEqual((({ url, video }) => ({ url, video }))(s.tasks.find((t) => t.id === video)), {
    url: '',
    video: 'EerdGm-ehJQ',
  });
  assert.equal(
    studyLink(act(s, { type: 'select', id: video }), now),
    'https://www.youtube.com/watch?v=EerdGm-ehJQ',
  );
  // Outside protection, the banned link opens. Start would only reach the blocked
  // page, so once protection is on it opens nothing.
  const selected = act(s, { type: 'select', id: thread });
  assert.equal(studyLink(selected, now), 'https://reddit.com/r/learn');
  assert.equal(studyLink(act(selected, start), now), '');
});
test('lessons have limits only while YouTube is banned', () => {
  const saved = act(initial(), { type: 'video', link });
  const running = act(saved, start);
  // A task with its own lesson can't take the extra one.
  assert.throws(() => act(running, { type: 'video', link: 'https://youtu.be/EerdGm-ehJQ' }), /stays fixed/);
  const open = initial();
  open.bans.sites = open.bans.sites.filter((site) => site !== 'youtube.com');
  const free = act(act(open, { type: 'video', link }), start);
  assert.equal(lesson(act(free, { type: 'video', link: 'https://youtu.be/EerdGm-ehJQ' })), 'EerdGm-ehJQ');
  assert.equal(lesson(act(free, 'removeVideo')), undefined);
});
test('overnight blocks continue past midnight', () => {
  const s = planned(block({ days: everyDay, start: '23:00', end: '07:00' }));
  assert.equal(read(s, sat(23, 30)).until, sat(24 + 7));
  // Friday night's block is still on early on Saturday.
  assert.equal(read(s, sat(3)).until, sat(7));
  assert.equal(read(s, sat(7)).until, 0);
  assert.equal(nextStart(s.schedule, sat(7)), sat(23));
  // A session that runs into tonight's block continues with it.
  assert.equal(update(s, { type: 'start', minutes: 60 }, sat(22, 30)).until, sat(24 + 7));
});
test('protection set for after a delay starts to the second and lasts as long as chosen', () => {
  // 30 minutes from 13:40:12.3, which rounds up to the next whole second.
  const set = now + 12300;
  const starts = sat(14, 10) + 13000;
  const ends = starts + 50 * 60000;
  const later = delayedBlock(set + 30 * 60000, 50);
  assert.deepEqual(
    later,
    block({ dates: ['2026-12-19'], start: '14:10:13', end: '15:00:13', delayed: true }),
  );
  const saved = update(initial(), { type: 'schedule', schedule: [later] }, set);
  assert.deepEqual(saved.schedule, [later]);
  assert.equal(nextStart(saved.schedule, set), starts);
  assert.deepEqual(upcoming(saved.schedule, set), [{ start: starts, end: ends }]);
  // Nothing is blocked before it starts, and it can still be removed.
  assert.equal(read(saved, starts - 1).until, 0);
  assert.equal(read(update(saved, { type: 'schedule', schedule: [] }, starts - 1), starts).until, 0);
  const on = read(saved, starts);
  assert.equal(on.until, ends);
  // Once it has started, removing it doesn't end protection. It leaves the schedule when it is over.
  assert.equal(update(on, { type: 'schedule', schedule: [] }, starts + 1).until, ends);
  assert.equal(read(on, ends - 1).until, ends);
  const over = read(on, ends);
  assert.equal(over.until, 0);
  assert.deepEqual(over.schedule, []);
});

test('a delay can run past midnight or for the rest of the day it starts', () => {
  const from = (when, minutes) => {
    const { dates, start, end } = delayedBlock(when, minutes);
    return [...dates, start, end];
  };
  assert.deepEqual(from(sat(20)), ['2026-12-19', '20:00', '00:00']);
  assert.deepEqual(from(sat(23), 60), ['2026-12-19', '23:00', '00:00']);
  assert.deepEqual(from(sat(23, 30), 50), ['2026-12-19', '23:30', '00:20']);
  // After midnight, the day it starts is the next one. From midnight, that is all day.
  assert.deepEqual(from(sat(24, 10)), ['2026-12-20', '00:10', '00:00']);
  assert.deepEqual(from(sat(24)), ['2026-12-20', '00:00', '24:00']);
  const night = planned(delayedBlock(sat(23, 30), 50));
  assert.equal(read(night, sat(23, 45)).until, sat(24, 20));
  assert.equal(read(planned(delayedBlock(sat(24))), sat(24)).until, sat(48));
});

test('the dashboard offers to change the next block only when it runs just once and soon', () => {
  const evening = block({ days: [6], start: '18:00', end: '20:00' });
  const today = block({ dates: ['2026-12-19'], start: '17:00', end: '18:00' });
  assert.equal(nextOnce(planned(), now), -1);
  assert.equal(nextOnce(planned(evening, today), now), 1);
  assert.equal(nextOnce(planned(evening, delayedBlock(sat(16), 50)), now), 1);
  // A weekly block comes first, or the one for today is off.
  assert.equal(nextOnce(planned(evening, delayedBlock(sat(19), 50)), now), -1);
  assert.equal(nextOnce(planned(evening, { ...today, on: false }), now), -1);
  // A delay can start after midnight. A block for a later date is a plan to keep.
  assert.equal(nextOnce(planned(delayedBlock(sat(24, 10), 50)), now), 0);
  assert.equal(nextOnce(planned(block({ dates: ['2026-12-20'] })), now), -1);
  assert.equal(nextOnce(planned({ ...today, dates: ['2026-12-19', '2026-12-20'] }), now), -1);
});

test('schedules are checked, ordered and cleaned before saving', () => {
  for (const [bad, message] of [
    [block({}), /at least one day or date/],
    [block({ days: [7] }), /could not read/],
    [block({ days: [1], dates: ['2026-12-21'] }), /could not read/],
    [block({ dates: ['2026-02-30'] }), /could not read/],
    [block({ dates: ['2028-01-01'] }), /within the next year/],
    [block({ days: [1], end: '09:00' }), /different start and end/],
    [block({ days: [1], start: '9:00' }), /start and end time/],
    [block({ days: [1], start: '09:00:60' }), /start and end time/],
    [block({ days: [1], start: '10:00', end: '24:00' }), /start and end time/],
    [block({ days: [1], on: 'yes' }), /could not read/],
  ])
    assert.throws(() => act(initial(), { type: 'schedule', schedule: [bad] }), message);
  const many = Array.from({ length: 31 }, () => block({ days: [1] }));
  assert.throws(() => act(initial(), { type: 'schedule', schedule: many }), /up to 30 blocks/);
  // Days and dates are kept in order, once each. Yesterday's date is dropped.
  const saved = act(initial(), {
    type: 'schedule',
    schedule: [block({ days: [3, 1, 3] }), block({ dates: ['2026-12-25', '2026-12-18', '2026-12-25'] })],
  }).schedule;
  assert.deepEqual(
    saved.map((b) => [b.days, b.dates]),
    [
      [[1, 3], []],
      [[], ['2026-12-25']],
    ],
  );
  // Only a block for one date can have started as a delay.
  for (const [fields, delayed] of [
    [{ dates: ['2026-12-20'] }, true],
    [{ dates: ['2026-12-20', '2026-12-21'] }, undefined],
    [{ days: [0] }, undefined],
  ]) {
    const schedule = [block({ ...fields, delayed: true })];
    assert.equal(act(initial(), { type: 'schedule', schedule }).schedule[0].delayed, delayed);
  }
  // A block whose dates have all passed is removed on save.
  assert.deepEqual(
    act(initial(), { type: 'schedule', schedule: [block({ dates: ['2026-12-18'] })] }).schedule,
    [],
  );
});
test('older weekday and weekend hours become weekly blocks', () => {
  const hours = {
    weekdays: { enabled: true, start: '20:00', end: '21:30' },
    weekends: { enabled: false, start: '06:00', end: '16:00' },
  };
  const expected = [
    { days: [1, 2, 3, 4, 5], dates: [], start: '20:00', end: '21:30', on: true },
    { days: [0, 6], dates: [], start: '06:00', end: '16:00', on: false },
  ];
  assert.deepEqual(read({ ...initial(), schedule: hours }, now).schedule, expected);
  // A dashboard opened before the update can still save its hours.
  assert.deepEqual(act(initial(), { type: 'schedule', schedule: hours }).schedule, expected);
});
test('the Mac helper receives the coming four weeks of windows, joined', () => {
  const s = planned(
    block({ dates: ['2026-12-19', '2026-12-20'], ...ALL_DAY }),
    block({ days: [1], start: '20:00', end: '22:00' }),
    block({ days: [2], start: '20:00', end: '22:00', on: false }),
  );
  const windows = upcoming(s.schedule, now);
  // Saturday and Sunday join into one window, followed by four Monday evenings.
  assert.deepEqual(windows[0], { start: sat(0), end: sat(48) });
  assert.deepEqual(windows[1], { start: sat(48 + 20), end: sat(48 + 22) });
  assert.equal(windows.length, 5);
  // Four weeks run from today through the 27 days after it.
  assert.deepEqual(upcoming(s.schedule, sat(48 + 22)).at(-1), {
    start: sat(48 + 21 * 24 + 20),
    end: sat(48 + 21 * 24 + 22),
  });
});
