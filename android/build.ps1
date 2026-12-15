# Builds XPay.apk using only the Android SDK tools (no Gradle, no Android Studio).
#   powershell -ExecutionPolicy Bypass -File build.ps1
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$sdk  = "C:\Users\hp\android-sdk"
$jdk  = "C:\Users\hp\jdk17\jdk-17.0.21.1+2"
$bt   = Join-Path $sdk "build-tools\34.0.0"
$jar  = Join-Path $sdk "platforms\android-34\android.jar"
$out  = Join-Path $root "build"

$env:Path = (Join-Path $jdk "bin") + ";" + $env:Path
$env:JAVA_HOME = $jdk

Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Join-Path $out "classes"), (Join-Path $out "dex") | Out-Null

Write-Host "[1/7] compiling resources"
& (Join-Path $bt "aapt2.exe") compile --dir (Join-Path $root "res") -o (Join-Path $out "res.zip")

Write-Host "[2/7] linking resources"
& (Join-Path $bt "aapt2.exe") link -o (Join-Path $out "base.apk") -I $jar `
    --manifest (Join-Path $root "AndroidManifest.xml") `
    -R (Join-Path $out "res.zip") --auto-add-overlay

Write-Host "[3/7] compiling java"
$sources = Get-ChildItem -Recurse (Join-Path $root "src") -Filter *.java | ForEach-Object { $_.FullName }
& (Join-Path $jdk "bin\javac.exe") -nowarn -source 8 -target 8 -bootclasspath $jar `
    -d (Join-Path $out "classes") $sources

Write-Host "[4/7] dexing"
$classes = Get-ChildItem -Recurse (Join-Path $out "classes") -Filter *.class | ForEach-Object { $_.FullName }
& (Join-Path $bt "d8.bat") --lib $jar --min-api 23 --output (Join-Path $out "dex") $classes

Write-Host "[5/7] packing + aligning"
Push-Location (Join-Path $out "dex")
& (Join-Path $jdk "bin\jar.exe") uf (Join-Path $out "base.apk") classes.dex
Pop-Location
& (Join-Path $bt "zipalign.exe") -f 4 (Join-Path $out "base.apk") (Join-Path $out "aligned.apk")

Write-Host "[6/7] signing"
$ks = Join-Path $root "xpay-release.jks"
$pwFile = Join-Path $root "keystore-password.txt"
if (-not (Test-Path $ks)) {
    $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 28 | ForEach-Object { [char]$_ })
    Set-Content -Path $pwFile -Value $pw -NoNewline
    & (Join-Path $jdk "bin\keytool.exe") -genkeypair -keystore $ks -storetype PKCS12 `
        -alias xpay -keyalg RSA -keysize 2048 -validity 10950 `
        -storepass $pw -keypass $pw `
        -dname "CN=X Pay, OU=X Pay, O=X Pay, L=Delhi, C=IN"
}
$pw = (Get-Content $pwFile -Raw).Trim()
& (Join-Path $bt "apksigner.bat") sign --ks $ks --ks-key-alias xpay `
    --ks-pass "pass:$pw" --key-pass "pass:$pw" --v4-signing-enabled false `
    --out (Join-Path $root "XPay.apk") (Join-Path $out "aligned.apk")

Write-Host "[7/7] verifying"
& (Join-Path $bt "apksigner.bat") verify --print-certs (Join-Path $root "XPay.apk")

Write-Host ""
Write-Host "APK ready: $(Join-Path $root 'XPay.apk')"
