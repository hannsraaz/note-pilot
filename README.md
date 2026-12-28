# NotePilot

[Open NotePilot](https://hannsraaz.github.io/note-pilot/) · [Deployment guide](DEPLOYMENT.md)

NotePilot is a college PDF library. Students can browse eight semesters, find notes by subject, and share their own study materials. The library covers Information Technology, Computer Science & Engineering, Mechanical Engineering, and Electronics and Communication Engineering.

## Find and share notes

- **Browse** — Choose a branch and semester to see available subjects. The site remembers your branch on the device.
- **Search** — Enter a title or subject and filter by category. For example, select **Semester 6** and **Exam Prep** to narrow the results.
- **Read** — Preview a PDF, open it in a new tab, or download it. Sign in to bookmark, like, or comment on notes.
- **Contribute** — Sign in with Google or email, upload one or more PDFs, and manage your uploads and bookmarks from the dashboard.

Each PDF can be up to **25 MB**. Uploads go to Google Drive, where **anyone with the link can view the file**. Only upload material you have permission to share.

## Install NotePilot

- **Android** — Open [NotePilot](https://hannsraaz.github.io/note-pilot/) in a regular Chrome tab. Choose **Download → Install on Android** when available, or use Chrome's **Add to Home screen → Install**.
- **Windows** — Choose **Download → Download for Windows** on the website, then run [`NotePilot-Setup.exe`](https://hannsraaz.github.io/note-pilot/downloads/NotePilot-Setup.exe) to add Start menu and desktop shortcuts for the current user. The shortcuts launch the live site in its own Edge or Chrome window. Remove them through Windows Settings → Apps → Installed apps.

Both versions need an internet connection to access notes. The service worker shows a retry page when a navigation fails offline. It does not save private pages or PDFs for offline use.

To build the Windows installer, install NSIS 3 and run `makensis windows/installer.nsi` from the repository root. The unsigned installer is written to `windows/NotePilot-Setup.exe`. After testing a new build, copy it into `downloads/` for publication. The [installer source](windows/installer.nsi) targets the live GitHub Pages URL.

## Run the frontend locally

The frontend uses HTML, CSS, and JavaScript modules. It needs no build step or npm install.

```sh
git clone https://github.com/hannsraaz/note-pilot.git
cd note-pilot
python -m http.server 5500 --bind 127.0.0.1
```

Open [http://127.0.0.1:5500](http://127.0.0.1:5500/). Use `python3` if that is the Python 3 command on your system.

> **The default frontend connects to the production API.** Uploads, comments, edits, and deletions can affect real data. Use a development backend for write tests.

## Run a development backend

The Cloudflare Worker handles authentication and note metadata through Firebase Authentication and Firestore. Google Drive stores the PDFs. For isolated testing, use a separate Firebase project and a test Google account.

1. Install Node.js and npm. From the repository root, run `cd backend` and `npm ci`.
2. Copy [`backend/.dev.vars.example`](backend/.dev.vars.example) to `backend/.dev.vars`. Set `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` for your development project. Include `http://127.0.0.1:5500` in `ALLOWED_ORIGIN`.
3. For Google sign-in and uploads, configure `GOOGLE_AUTH_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_ID`. Register the frontend origin with your Google OAuth clients and enable the Drive API for uploads.
4. Run `npm run dev` in `backend/`. Check the [Worker health endpoint](http://localhost:8787/api/health).
5. In [`js/env.js`](js/env.js), temporarily set `window.APP_CONFIG.apiUrl` to `http://localhost:8787` and use your development OAuth client IDs. Reload the frontend and confirm requests go to the local Worker.

The configured API URL takes priority over the HTML meta tag and localhost fallback. Restore local changes to `js/env.js` before committing. Keep secrets in the ignored `backend/.dev.vars` file or in Cloudflare Worker secrets. Everything in the frontend is public.

## Test and deploy

Run the automated tests from the repository root with Node.js 24.

```sh
node --test backend/test/*.test.js
```

For a browser check, try the semester and category filters at phone width, then switch between light and dark mode. Clear Liquid Glass is the default. Open [system transparency mode](https://hannsraaz.github.io/note-pilot/?glass=auto) to follow your device preference for the current tab, or [restore clear glass](https://hannsraaz.github.io/note-pilot/?glass=clear).

- **Website** — Pushing to `main` runs the [GitHub Pages workflow](.github/workflows/deploy.yml). It stages the static files and versions JavaScript and CSS URLs with the commit SHA.
- **API** — The Worker deploys separately. Review [`backend/wrangler.toml`](backend/wrangler.toml), configure the production secrets, and run `npm run deploy` from `backend/` using an authorized Cloudflare account.

## Project map

| Location | Purpose |
| --- | --- |
| [`index.html`](index.html) and [`js/main.js`](js/main.js) | Semester browsing, subject grouping, search, and recent uploads |
| [Login](login.html), [dashboard](dashboard.html), [upload](upload.html), [note details](note.html) | Account, contribution, and reading screens |
| [`js/modules/`](js/modules/) | Shared navigation, authentication, API requests, storage, and themes |
| [`css/`](css/) and [`assets/`](assets/) | Layouts, glass styling, backgrounds, and icons |
| [`backend/src/`](backend/src/) and [`backend/test/`](backend/test/) | Worker routes, Firebase integration, and automated tests |

The glass effects adapt the [Liquid Glass skill](https://github.com/xenitV1/liquid-glass-skill). Its MIT license notice is included in [`js/modules/glass.js`](js/modules/glass.js).
