# NotePilot native apps

These are standalone library clients for the public NotePilot API. Android uses Java platform widgets and PdfRenderer. Windows uses C# and WPF with the registered PDF reader. Neither client hosts a browser.

Home shows recent uploads and the top five notes by likes, downloads and recency. Open Semesters to choose a semester or Library to search directly. Use **Back to home** to return. Open the branch picker from the Windows toolbar or the Android menu. Both apps remember the choice on this device and preselect a specific branch for new uploads. Select **All branches** to browse the full catalog.

Search the catalog, filter by branch, semester and subject, then select a note to read or bookmark it. Guest bookmarks stay on this device. Signed-in bookmarks use the NotePilot account. Opening a PDF caches it for offline use. Bookmarking alone saves only the reference. Use Export on Android or Save PDF as on Windows for a separate copy. The apps read public Google Drive and NotePilot PDFs up to 100 MiB.

## Accounts and uploads

Use an email address and password to sign in or create an account. The dashboard shows uploads, saved notes, likes and downloads. Owners can edit details or delete their notes. Open note details to browse related notes and load comments in pages of 20. Signed-in students can like notes, post public comments and delete their own comments. A successful PDF export reports a download when online.

### Continue with Google

Android 1.9.0 uses the system Credential Manager and Google Play services. The signed package must be registered in the same Google Cloud project as the web client returned by `/api/config`. Register the SHA-1 fingerprint for each new signing certificate before distributing builds.

On Windows 2.3, choose **Continue with Google**. Open the profile in NotePilot for Android and choose **Sign in on Windows** from sign-in or the dashboard. Enter the code on your own PC, confirm the displayed code matches, then select the Google account for Windows. Check the email on Windows before saving the session. Never enter a code received from someone else. The Android account stays unchanged.

The deployed Worker requires a GOOGLE_PAIR Durable Object binding. Attempts last three minutes and can be cancelled by closing the PC prompt. The mobile assertion must match the per-attempt nonce and audience and pass Firebase authentication. The Worker holds the resulting NotePilot session in memory for at most 30 seconds of redeemable time, limited by the original deadline. Only the originating PC has the separate secret needed to collect that session once. A Worker restart requires a new code.

On Android, Windows, and the website, choose or drop multiple PDFs, paste public Google Drive PDF links one per line, or mix both. Select **Add links**, review each title, and enter shared course details once. If publishing pauses, keep the form open and use **Retry and continue** to skip completed notes. If a request timed out, check the dashboard first. Link validation checks the URL format only. Set Drive access to **Anyone with the link** before sharing.

Local PDFs can be up to 25 MiB each. Files published from the native file picker are public. The Worker receives the PDF and its metadata together at POST /api/files. It uses its PDF_STORE binding for SQLite-backed file storage and creates a note under the signed-in user. It requests file deletion if the note write fails. Deleting a native upload also requests deletion of the stored PDF. Removing a Drive link leaves the source file in Drive. Local or exported copies remain on readers' devices.

## Build on Windows

Run these commands from the repository root in PowerShell. Use an output directory outside the repository.

~~~powershell
.\native\windows\build.ps1 -Output ..\outputs -NSIS "C:\Program Files (x86)\NSIS\makensis.exe" -Verify
.\native\android\build.ps1 -Output ..\outputs -Jdk $env:JAVA_HOME
~~~

Windows requires the 64-bit .NET Framework 4.8 compiler and WPF assemblies, plus NSIS 3. The optional verification builds a separate installer in a temporary folder with shortcut and registry writes redirected or disabled. It checks both shortcuts and downloads a sample public PDF. The production installer replaces the previous NotePilot browser shortcuts. It leaves the library under %LOCALAPPDATA%\NotePilot\Library on uninstall.

Android requires Gradle 9.3.1 on PATH (or pass the full path to gradle.bat with -Gradle), SDK platform 36, Build Tools 36.0.0 and a JDK (tested with Android Studio JBR 25). Pass -Sdk if the SDK is outside %LOCALAPPDATA%\Android\Sdk. The minimum Android version is 8.0. Increase versionCode before distributing an update. Keep the same signing key for all updates. The first build creates NotePilot-release.p12 and a Windows user-protected password under %LOCALAPPDATA%\NotePilotBuild. Securely back up the key and its password before migrating accounts or machines. The DPAPI file alone cannot recover the password on a different machine. Never commit signing credentials.

Builds produce NotePilot-Windows-Setup.exe and NotePilot-Android.apk. Building does not change the public downloads.
