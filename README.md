# Focus for Mac

A local study list and distraction blocker. Schedule protected hours, turn protection on after a delay, or start a session of 5 minutes to 8 hours. Only websites and applications on your ban list are restricted. Nothing ends a block before its displayed end: a break pauses the timer and stopping it ends the session, but the ban list stays on. The one exception is YouTube, which a task can open while its timer runs.

![Focus dashboard showing the current task, session lengths and the task list](docs/study.png)

## Set up

Use macOS 13 or newer, Xcode command line tools and Node.js 22 or newer. Run `npm ci` and `npm run build:mac` to build an ad hoc signed app for your Mac’s architecture.

1. Open `dist/Focus.app` and click **Prepare extension**. This copies the extension into your user Library and registers the app with Google Chrome. If you move Focus.app later, repeat this step.
2. In Chrome, open `chrome://extensions`, enable **Developer mode** and click **Load unpacked**. In Focus, click **Copy folder path**. In the file picker, press Shift-Command-G and paste the path.
3. Pin Focus in Chrome. Open **Ban list**, review both tabs and save your choices.
4. Open **Protected hours** and select **Connect menu bar**. Check that the dashboard shows the number of Mac app groups. Switch on the suggested blocks or add your own. Both suggestions start off.

To upgrade, rebuild, click **Prepare extension** and click the circular **Reload** arrow on the Focus for Mac card in `chrome://extensions`. Opening Focus.app shows **Prepare extension** even while Chrome is connected to it. Review any new website permissions and reopen Focus. The new companion replaces a helper still running from the older build. Focus.app serves one Chrome profile at a time, so connect it from one profile on each Mac. Another profile shows **Reconnect Mac** until you disconnect the first.

If the dashboard says **Finish updating Focus**, Chrome is still running an older version in the background. Click **Reload Focus** to finish the upgrade. Reloading keeps your tasks, schedules and active block. Removing the extension deletes your saved data.

For website filtering alone, run `npm ci` and `npm run build` and load `dist/extension` directly in Chrome. The Mac app requires the setup steps above.

## Edit the ban list

| Websites | Mac apps |
| --- | --- |
| ![Website groups and custom domain input](docs/sites.png) | ![Browser and Mac app selections](docs/apps.png) |

- **Websites** includes major social and streaming services. Paste a domain or URL to add another site. Paths are discarded and subdomains are included. Chrome requests permission for custom hosts on save. LinkedIn, WhatsApp and Telegram are optional.
- **Mac apps** includes named browser families such as Safari, Firefox, Brave and Edge, plus entertainment apps such as TV, YouTube, games and media players. Google Chrome remains available. Use **Choose another Mac app** to add an installed app or browser by its bundle identifier.
- **Save ban list** applies both tabs. The list stays fixed while protection is active. An empty category has no restrictions.

## Schedule protected hours

**Protected hours** lists your blocks. Each block turns on your ban list automatically, even when no timer is running.

- **Every week** repeats a block on the days you choose, such as Monday and Wednesday. **Weekdays**, **Weekends** and **Every day** select common sets.
- **On dates** runs a block once on dates you pick from the calendar, such as the coming Saturday and Sunday, up to a year ahead. Past dates leave the block, and a block whose last date has passed leaves the list.
- **After a delay** turns protection on once, such as in 30 minutes for 50 minutes or for the rest of the day. It starts exactly when the delay is over, and you can change or remove it until then.
- Choose **All day**, or a start and end time. An end time earlier than the start time falls on the next day, so a block can run overnight, such as 11 PM to 7 AM.
- Use a block's switch to turn it off without deleting it. Select a block to edit it.

While protection is off, the dashboard and the menu bar say when it next turns on. **Turn on later**, next to the status on the dashboard, sets a delay without opening **Protected hours**, for when you want to watch something first. It reads **Turn on sooner** when another block is coming up, and **Change** when the next block is the delay you set or a one-time block for today. A delay turns on your ban list only. It doesn't start the timer.

The editor says when a block starts. If saving would start protection immediately, the button reads **Save and start now**, or **Save and extend** while protection is on, and the editor says how long protection will then last and how much of it locks in right away. Otherwise it says whether the block changes anything before protection ends. Switching on a block that would start immediately asks first. Blocks that run back to back, such as Saturday and Sunday all day, join into one continuous block. A running block cannot be shortened: switching off, editing or removing it changes later blocks only. To keep a schedule from committing you far ahead, blocks join only up to the end of the next day, so each later day locks in when the day before it begins. The end time Focus shows includes later blocks that continue it. Until they start, switching them off or removing them can end protection sooner, and **Protected hours** says how soon. When blocks never stop, such as every day all day, Focus says protection lasts while your blocks stay on.

## Study

Add tasks in the list under the timer. Type one per line or paste several at once. A link after a title, or a Markdown link, becomes that task's resource. List markers such as `-` and `1.` are dropped. A link to a site on your ban list doesn't open while protection is on, apart from YouTube links that the task can open: a video becomes the task's tutorial, `studio.youtube.com` opens YouTube Studio, and a task that opens all of YouTube can link to any page of it. Select any task to work on it. Switching, finishing or removing a task keeps the timer running, so you can move on before something is done. **Edit task** changes the title, link and next step. Leave a next step before you switch so you know where to pick up.

Choose 10, 25, 50 or 90 minutes, 2 hours, or a custom length of up to 8 hours. Focus offers your last length again. The menu bar shows the current task, time and lock status. You can start your last session length, take a break, resume or stop the timer.

**Take a break** pauses the timer and keeps your ban list on until its displayed end. **Resume** gives back the time that was left. If that runs past the displayed end, protection lasts until the session finishes. A break can outlast the protection. Resuming then turns the ban list back on for the time that was left. **Stop timer** ends the session. The ban list still stays on until its displayed end. When a session runs out, Chrome shows a notification that says whether your ban list stays on. Select it to open Focus.

Focus records study time for each task while a session runs and isn't paused. Each task in the list shows its total, and the current task's total updates as you study. Time is added to whichever task is current, so switching tasks splits the session between them. **History** shows your total study time, the number of tasks done, and every finished task with its time. A task you remove after studying it also stays in History, so its time still counts. History stays until you click **Clear history**. Clearing it removes finished tasks and resets tasks done. Tasks in your list keep their time.

With YouTube selected, add a task with a YouTube link or use **Add tutorial** to save a video to a task in advance. Videos can be saved this way only outside protected windows. Start opens the video when the task has no other link. A task without a saved video can claim one additional video per protected window while studying. Only the current task's video plays. Its page keeps the title and description, and links in the description open, though sites on your ban list stay blocked. Recommendations, comments, the channel and its buttons, and end screens stay hidden, and autoplay stays off. The permission ends when the timer stops, pauses or ends, or when you switch tasks. Starting again switches back to the video's tab, even one that Focus blocked in the meantime, rather than opening another. Direct links open without playlist context.

To work on a channel of your own, put `studio.youtube.com` after a task's title or click **Use YouTube Studio** in **Edit task**. YouTube Studio, where you upload videos and see their stats and comments, then opens while that task's timer runs. Unlike a tutorial, the link can be added while protection is on. The rest of YouTube stays blocked, even where Studio links to it, and players inside Studio don't suggest other videos. When the timer stops, pauses or ends, or you switch tasks, Focus covers Studio without closing or reloading it, so an upload in progress keeps going. Starting again shows the same page. If you don't have a channel yet, create it while protection is off. To block Studio as well, add `studio.youtube.com` to your ban list.

When a task needs more of YouTube, such as looking at what is trending before you make a video, turn on **Open all of YouTube while the timer runs** in **Edit task**. While that task's timer runs, Focus blocks and hides nothing on YouTube. That includes Shorts, recommendations, YouTube players on other sites and YouTube as a web app on your Mac. The rest of your ban list stays blocked. When the timer stops, pauses or ends, or you switch tasks, Focus covers YouTube again at once. Its tabs stay open and show again when you start. Give the task a link to a search or a channel, and Start takes you straight to that page. You can also save a tutorial to it at any time. This can be turned on or off whenever you like, even while protection is on. The task list shows which tasks open YouTube.

## How protection works

- Chrome filters website requests in the enabled profile and covers existing tabs. Enable incognito separately. Guest windows, other Chrome profiles and in-app browsers have separate access. The extension requests the default domains at install and additional domains individually when selected.
- The Mac companion starts a local helper for active blocks and recurring schedules. It hides listed apps on activation and checks again once a second. Tabs and unsaved work stay intact. A window can briefly appear, and background activity such as audio or downloads can continue. This is a foreground restriction, not an OS launch ban.
- The helper keeps enforcing saved rules when Chrome quits during the current Mac login. A shield icon appears while the Chrome companion is away. Its menu says until when apps are blocked or when the next block starts. If the helper quits while it's needed, the companion starts it again. If it keeps quitting, or Focus.app is older than the extension, **Protected hours** shows **Reconnect Mac**. Reopen Chrome after a Mac restart or logout. **Disconnect Mac** is available outside protected windows. A user with control of the Mac can disable the extension or stop the helper.
- Schedule times use the local clock. Chrome may briefly delay alarms after sleep. Removing or shortening a block cannot release a running block. The helper receives the next four weeks of scheduled blocks, so it keeps them while Chrome is closed.
- When a banned site opens, its tab shows the dashboard with a note that the site is blocked and until when. For YouTube Studio, the note says how to open it. When the current task opens all of YouTube, the note says that too.
- Signing in to any Google site passes through `accounts.youtube.com`, so Focus never blocks that address. It only forwards and has no videos.
- Tasks and URLs stay in Chrome. The companion receives the current task, next step, times and selected app identifiers. The helper stores only app identifiers, which of them the running task opens and until when, the scheduled times of the next four weeks, the lock deadline, the companion process ID and a random ID for the Chrome profile. No cloud account, browsing history log or analytics.

To uninstall, disconnect the Mac outside protected hours, remove the extension in Chrome, then delete the app and the two paths below. Removing the extension deletes its tasks.

- `~/Library/Application Support/com.prakharktyr.focus`
- `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.prakharktyr.focus.json`

## Tests

- `npm test` builds TypeScript and checks the policy, migration, schedules and delays across daylight saving changes, breaks, status wording, task parsing, list selection, what a task can open on YouTube, study time and history.
- Run `npx playwright install chromium` once, then `npm run test:browser`. It tests upgrading while an old background worker is running, with tabs open. A separate disposable extension copy with one pre-granted test host checks navigation, custom and excluded domains, open tabs, the lesson page, its description links and its tab, breaks, session lengths, task switching, study time, history, scheduled blocks, protection set for later, restarts, expiry and the session notification. Another profile checks YouTube with stand-in pages: when Studio opens, its frames and sign-in, what stays blocked, that an open Studio page is kept, and a task that opens all of YouTube. The real Studio needs an account, so it isn't tested.
- `npm run test:mac` builds the app and tests a copy with its own helper identifier, so a Focus you use keeps running. It prepares the extension in a temporary profile and tests native messaging, app matching, hiding a disposable test app across Chrome exit, and hiding an app again when the timer of the task that opened it ends. A menu icon may appear briefly.
