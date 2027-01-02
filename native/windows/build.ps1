param([string]$Output,[string]$NSIS="makensis.exe",[switch]$Verify)
$ErrorActionPreference="Stop"
$root=(Resolve-Path "$PSScriptRoot\..\..").Path
$dest=(New-Item -ItemType Directory -Force $Output).FullName
$build=(New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("pilot-"+[guid]::NewGuid()))).FullName
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
Copy-Item "$root\assets\fonts" "$build\fonts" -Recurse
Copy-Item "$root\windows\installer.nsi","$root\windows\NotePilot.ico" $build
Copy-Item "$root\docs\windows-privacy.txt" $build
Push-Location $build
try {
    & "$fx\csc.exe" /nologo /target:winexe /codepage:65001 /optimize /win32icon:NotePilot.ico /out:NotePilot.exe "/lib:$fx\WPF" /r:PresentationCore.dll,PresentationFramework.dll,WindowsBase.dll,System.Xaml.dll,System.Net.Http.dll,System.Web.Extensions.dll,System.Security.dll "/resource:$PSScriptRoot\Main.xaml,Main.xaml" "/resource:$root\assets\app-192.png,logo" "/resource:$root\assets\google-g.png,google" "$PSScriptRoot\GoogleLogin.cs" "/resource:$root\assets\study-background-white.png,art" "/resource:$root\assets\study-background-black.png,night" "$PSScriptRoot\Home.cs" "$PSScriptRoot\Glass.cs" "$PSScriptRoot\Account.cs" "$PSScriptRoot\Live.cs" "$PSScriptRoot\Discussion.cs" "$PSScriptRoot\SubjectGroups.cs" "$PSScriptRoot\App.cs"
    if($LASTEXITCODE){throw "Desktop build failed"}
    & $NSIS /V2 installer.nsi
    if($LASTEXITCODE){throw "Installer build failed"}
    $info = (Get-Item NotePilot-Setup.exe).VersionInfo
    if ($info.ProductName -cne "Syllo" -or $info.ProductVersion -cne "2.9.0.0") {
        throw "Unexpected installer metadata"
    }
    $appInfo = (Get-Item NotePilot.exe).VersionInfo
    if ($appInfo.ProductName -cne $info.ProductName -or
        $appInfo.FileVersion -cne $info.FileVersion -or
        $appInfo.ProductVersion -cne $info.FileVersion) {
        throw "App and installer versions differ. Check the assembly attributes in App.cs and installer.nsi."
    }
    Copy-Item NotePilot-Setup.exe "$dest\NotePilot-Windows-Setup.exe"
    if($Verify){
        & $NSIS /V2 /DVERIFY installer.nsi
        if($LASTEXITCODE){throw "Test installer build failed"}
        $setup=Start-Process "$build\NotePilot-Setup.exe" -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
        $target="$build\test-app\NotePilot.exe"
        foreach($file in 'windows-privacy.txt','manual-refresh'){
            if(!(Test-Path "$build\test-app\$file")){throw "Missing $file"}
        }
        $shell=New-Object -ComObject WScript.Shell
        foreach($link in "Menu","Desktop"){
            if($setup.ExitCode -or $shell.CreateShortcut("$build\test-app\$link.lnk").TargetPath -ne $target){throw "Shortcut failed"}
        }
        $test=Start-Process $target -ArgumentList "--smoke ""$build\cache""" -WindowStyle Hidden -PassThru
        if(!$test.WaitForExit(90000)){throw "Timeout $build"}
        Get-Content "$build\cache\test.txt"
        if($test.ExitCode){throw "Smoke test failed"}
        if(!(Test-Path "$build\cache\Windows-Manual.png")){throw "Manual startup failed"}
        Copy-Item "$build\cache\*.png" $dest
    }
} finally {Pop-Location}
