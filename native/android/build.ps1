param([string]$Output,[string]$Sdk="$env:LOCALAPPDATA\Android\Sdk",[string]$Jdk=$env:JAVA_HOME,[string]$Gradle="")
$ErrorActionPreference="Stop"
$dest=(New-Item -ItemType Directory -Force $Output).FullName
$build=(New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("pilot-"+[guid]::NewGuid()))).FullName
$bt="$Sdk\build-tools\36.0.0"
if(!$Gradle){
    $cached=Get-ChildItem "$env:USERPROFILE\.gradle\wrapper\dists\gradle-9.3.1-bin" -Recurse -Filter gradle.bat -ErrorAction SilentlyContinue | Select-Object -First 1
    $Gradle=if($cached){$cached.FullName}else{"gradle.bat"}
}
$env:ANDROID_HOME=$Sdk
$env:JAVA_HOME=$Jdk
function Invoke-BuildStep($tool){
    & $tool @args
    if($LASTEXITCODE){throw "Build failed at $tool"}
}
Push-Location $build
try{
    $res="src\main\res\drawable-nodpi"
    New-Item -ItemType Directory $res,src\main\java | Out-Null
    Copy-Item "$PSScriptRoot\*.gradle" .
    Copy-Item "$PSScriptRoot\*.java" src\main\java
    Copy-Item "$PSScriptRoot\AndroidManifest.xml" src\main
    Copy-Item "$PSScriptRoot\..\..\assets\app-192.png" "$res\icon.png"
    Copy-Item "$PSScriptRoot\..\..\assets\google-g.png" "$res\google_g.png"
    Copy-Item "$PSScriptRoot\..\..\assets\study-background-white.png" "$res\study.png"
    Copy-Item "$PSScriptRoot\..\..\assets\study-background-black.png" "$res\night.png"
    New-Item -ItemType Directory src\main\assets | Out-Null
    Copy-Item "$PSScriptRoot\..\..\assets\fonts" src\main\assets -Recurse
    Invoke-BuildStep $Gradle --max-workers=3 --console=plain "-Pandroid.useAndroidX=true" assembleRelease
    $apk=Get-ChildItem "build\outputs\apk\release\*-unsigned.apk"
    if($apk.Count -ne 1){throw "Expected one unsigned release APK"}
    Copy-Item $apk.FullName aligned.apk
    $keys=(New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\NotePilotBuild").FullName
    $key="$keys\NotePilot-release.p12"
    $pass="$keys\release.dpapi"
    if(!(Test-Path $pass)){
        if(Test-Path $key){throw "Restore the signing credentials first."}
        $random=New-Object byte[] 36
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($random)
        ConvertTo-SecureString ([Convert]::ToBase64String($random)) -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $pass
    }
    $secret=Get-Content $pass|ConvertTo-SecureString
    $env:NOTEPILOT_KS_PASS=[Net.NetworkCredential]::new("",$secret).Password
    if(!(Test-Path $key)){
        Invoke-BuildStep "$Jdk\bin\keytool.exe" -genkeypair -storetype PKCS12 -keystore $key "-storepass:env" NOTEPILOT_KS_PASS -keyalg RSA -keysize 3072 -validity 10000 -alias notepilot -dname "CN=NotePilot"
    }
    $signer="$bt\lib\apksigner.jar"
    Invoke-BuildStep "$Jdk\bin\java.exe" -jar $signer sign --ks $key --ks-pass env:NOTEPILOT_KS_PASS --ks-key-alias notepilot --out signed.apk aligned.apk
    Invoke-BuildStep "$Jdk\bin\java.exe" -jar $signer verify --verbose signed.apk
    Copy-Item signed.apk "$dest\NotePilot-Android.apk"
}finally{
    $env:NOTEPILOT_KS_PASS=$null
    Pop-Location
}
