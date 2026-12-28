param([string]$Output,[string]$Sdk="$env:LOCALAPPDATA\Android\Sdk",[string]$Jdk=$env:JAVA_HOME)
$ErrorActionPreference="Stop"
$dest=(New-Item -ItemType Directory -Force $Output).FullName
$build=(New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("pilot-"+[guid]::NewGuid()))).FullName
$bt="$Sdk\build-tools\36.0.0"
$platform="$Sdk\platforms\android-36\android.jar"
function Invoke-BuildStep($tool){
    & $tool @args
    if($LASTEXITCODE){throw "Build failed at $tool"}
}
Push-Location $build
try{
    New-Item -ItemType Directory res\drawable-nodpi,gen,classes | Out-Null
    Copy-Item "$PSScriptRoot\..\..\assets\app-192.png" res\drawable-nodpi\icon.png
    Copy-Item "$PSScriptRoot\..\..\assets\study-background.png" res\drawable-nodpi\study.png
    Copy-Item "$PSScriptRoot\..\..\assets\study-background-dark.png" res\drawable-nodpi\night.png
    Invoke-BuildStep "$bt\aapt2.exe" compile --dir res -o res.zip
    Invoke-BuildStep "$bt\aapt2.exe" link -I $platform --manifest "$PSScriptRoot\AndroidManifest.xml" -o base.apk --java gen res.zip
    $src=(Get-ChildItem $PSScriptRoot,gen -Recurse -Filter *.java).FullName
    Invoke-BuildStep "$Jdk\bin\javac.exe" -encoding UTF-8 --release 8 -classpath $platform -d classes @src
    Invoke-BuildStep "$Jdk\bin\jar.exe" cf classes.jar -C classes .
    Invoke-BuildStep "$Jdk\bin\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib $platform --output . classes.jar
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::Open("$build\base.apk","Update")
    try{[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$build\classes.dex","classes.dex")|Out-Null}finally{$zip.Dispose()}
    Invoke-BuildStep "$bt\zipalign.exe" -f 4 base.apk aligned.apk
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
