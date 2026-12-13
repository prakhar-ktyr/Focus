# Focus for Mac

A local study queue and distraction blocker. Set protected hours once, or start a 10, 25 or 50 minute session. During protection, X, Reddit and YouTube feeds stay closed, even between tasks or while the timer is paused.

![Focus study queue showing the next task and a ten-minute timer](docs/study.png)

## Start on a Mac

Use macOS 13 or newer, the Xcode command line tools and Node.js 22 or newer. Run `npm ci` and `npm run build:mac` to create an ad hoc signed app for your Mac’s architecture.

1. Open `dist/Focus.app`. Click **Prepare extension**. This copies the extension into your user Library and registers the app with Chrome. If you later move the app, run this step again.
2. In Google Chrome, open `chrome://extensions`, enable **Developer mode** and click **Load unpacked**. In Focus, click **Copy folder path**. In the file picker, press Shift-Command-G and paste the path.
3. Open **Protected hours** in the extension and click **Connect menu bar**. Enable the schedules you want, review the end time and save. Both schedules start off.

Chrome starts the SwiftUI menu while the extension is connected. The icon shows the current task, remaining time and lock status. You can start ten minutes, take a break, resume or stop the timer. **Hide menu** disconnects the companion without changing the lock. Chrome owns the timers and schedule, including after a restart.

To update, rebuild, use **Prepare extension** again and click **Reload** in Chrome's extension manager. To uninstall, remove the extension in Chrome, the app, and the following two paths in your user Library. Removing the extension deletes the saved tasks.

- `~/Library/Application Support/com.prakharktyr.focus/Extension`
- `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.prakharktyr.focus.json`

## Run just the Chrome extension

1. Install Node.js 22 or newer. Run `npm ci` and `npm run build`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `dist/extension`. Leave the folder in place.
3. Pin Focus in Chrome. Open **Protected hours** to opt in to a weekday or weekend schedule. Both are off on first use. Check the displayed end time before starting.
4. Use **Tasks** to add a resource and first step. Start opens the resource, if provided. Use **Edit next step** to leave a note for later. Stopping the timer leaves the block intact until its displayed end.

Use **Add tutorial** to save a single watch link to a task in advance. A task without a saved video can claim one additional video per protected window while studying. The video permission expires when the timer stops, pauses or ends. Clicking a different video should bring back the block. Direct links are normalised to a single video without playlist context.

## Scope

- Protection covers only the Chrome profile running the extension. Enable incognito access separately. Other browsers, guest profiles, native apps and disabling or removing the extension are outside its control.
- Existing open pages use a content overlay. Fresh requests use persistent Chrome rules. Reload already-open sites once after installation or an extension update to attach the overlay.
- Schedule times are local and start and end on the same day. Changes cannot shorten an active lock. Chrome may briefly delay alarms after sleep. No recurring protection is enabled by default.
- Tasks, URLs, schedule, timer and completion count stay in browser storage. The optional companion receives the current task title, next step and times over Chrome native messaging. Focus uses host permissions only for the named sites. No analytics or cloud service.

## Development

- `npm test` builds the extension and runs the policy tests.
- `npx playwright install chromium` once, then `npm run test:browser`. This uses a temporary Chromium profile with simulated sites and exercises the installed Manifest V3 extension. It does not test live player changes or your personal browser.
- `npm run test:mac` builds the app, prepares the extension in a temporary directory and checks the Chrome and Swift handshake. A menu icon may appear briefly.
