# Focus for Mac

A local study queue and distraction blocker. Set protected hours once, or start a 10, 25 or 50 minute session. During protection, X, Reddit and YouTube feeds stay closed, even between tasks or while the timer is paused.

## Run the Chrome extension

1. Install Node.js 22 or newer. Run `npm ci` and `npm run build`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `dist/extension`. Leave the folder in place.
3. Pin Focus in Chrome. Open **Protected hours** to opt in to a weekday or weekend schedule. Both are off on first use. Check the displayed end time before starting.
4. Use **Tasks** to add a resource and first step. Start opens the resource, if provided. Use **Edit next step** to leave a note for later. Stopping the timer leaves the block intact until its displayed end.

Use **Add tutorial** to save a single watch link to a task in advance. A task without a saved video can claim one additional video per protected window while studying. The video permission expires when the timer stops, pauses or ends. Clicking a different video should bring back the block. Direct links are normalised to a single video without playlist context.

## Scope

- Protection covers only the Chrome profile running the extension. Enable incognito access separately. Other browsers, guest profiles, native apps and disabling or removing the extension are outside its control.
- Existing open pages use a content overlay. Fresh requests use persistent Chrome rules. Reload already-open sites once after installation or an extension update to attach the overlay.
- Schedule times are local and start and end on the same day. Changes cannot shorten an active lock. Chrome may briefly delay alarms after sleep. No recurring protection is enabled by default.
- Tasks, URLs, schedule, timer and completion count stay in browser storage. Focus uses host permissions for the named sites, not general browsing history. No analytics or cloud service.

## Development

- `npm test` builds the extension and runs the policy tests.
- `npx playwright install chromium` once, then `npm run test:browser`. This uses a temporary Chromium profile with simulated sites and exercises the installed Manifest V3 extension. It does not test live player changes or your personal browser.
- After a rebuild, reload the unpacked extension in Chrome.
