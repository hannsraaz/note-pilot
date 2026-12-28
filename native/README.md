# NotePilot native apps

These are standalone library clients for the public NotePilot API. Android uses Java platform widgets and PdfRenderer. Windows uses C# and WPF with the registered PDF reader. Neither client hosts a browser.

Search the catalog, filter by branch, semester and subject, then select a note to read or bookmark it. Bookmarks live on this device. Opening a PDF caches it for offline use. Bookmarking alone saves only the reference. Use Export on Android or Save PDF as on Windows for a separate copy. The apps support public Google Drive PDFs up to 100 MiB. Use the website for account features, comments and uploads.

## Build on Windows

Run these commands from the repository root in PowerShell. Use an output directory outside the repository.

~~~powershell
.\native\windows\build.ps1 -Output ..\outputs -NSIS "C:\Program Files (x86)\NSIS\makensis.exe" -Verify
.\native\android\build.ps1 -Output ..\outputs -Jdk $env:JAVA_HOME
~~~

Windows requires the 64-bit .NET Framework 4.8 compiler and WPF assemblies, plus NSIS 3. The optional verification builds a separate installer in a temporary folder with shortcut and registry writes redirected or disabled. It checks both shortcuts and downloads a sample public PDF. The production installer replaces the previous NotePilot browser shortcuts. It leaves the library under %LOCALAPPDATA%\NotePilot\Library on uninstall.

Android requires SDK platform 36, Build Tools 36.0.0 and a JDK (tested with Android Studio JBR 25). Pass -Sdk if the SDK is outside %LOCALAPPDATA%\Android\Sdk. The minimum Android version is 8.0. Increase versionCode before distributing an update. Keep the same signing key for all updates. The first build creates NotePilot-release.p12 and a Windows user-protected password under %LOCALAPPDATA%\NotePilotBuild. Securely back up the key and its password before migrating accounts or machines. The DPAPI file alone cannot recover the password on a different machine. Never commit signing credentials.

Builds produce NotePilot-Windows-Setup.exe and NotePilot-Android.apk. Building does not change the public downloads.
