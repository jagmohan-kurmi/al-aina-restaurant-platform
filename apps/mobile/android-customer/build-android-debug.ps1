param(
  [string] $ApiBaseUrl = "http://10.0.2.2:4173",
  [string] $BuildRoot = (Join-Path $env:USERPROFILE "alaina-build"),
  [ValidateSet("Debug", "Release")][string] $BuildType = "Debug",
  [switch] $DemoMode
)

$ErrorActionPreference = "Stop"
$appRoot = (Resolve-Path (Join-Path $PSScriptRoot ".")).Path
$stageRoot = Join-Path $BuildRoot "alaina-mobile-android"
$stageMarker = Join-Path $stageRoot ".alaina-android-build-source"

if ($stageRoot.Length -gt 100) {
  throw "Build staging path is too long for reliable Windows CMake builds: $stageRoot. Pass a shorter -BuildRoot path."
}

if (Test-Path -LiteralPath $stageRoot) {
  $ownedStage = $false
  if (Test-Path -LiteralPath $stageMarker) {
    $recordedRoot = (Get-Content -LiteralPath $stageMarker -Raw).Trim()
    $ownedStage = [string]::Equals($recordedRoot, $appRoot, [System.StringComparison]::OrdinalIgnoreCase)
  }
  if (-not $ownedStage) {
    $stageRoot = Join-Path $BuildRoot ("alaina-mobile-android-" + [guid]::NewGuid().ToString("N").Substring(0,8))
    $stageMarker = Join-Path $stageRoot ".alaina-android-build-source"
  }
}

if (-not (Test-Path -LiteralPath $stageRoot)) {
  New-Item -ItemType Directory -Path $stageRoot | Out-Null
  Set-Content -LiteralPath $stageMarker -Value $appRoot -NoNewline
}

$excludedSourceCaches = @(
  (Join-Path $appRoot ".expo"),
  (Join-Path $appRoot "android\.gradle"),
  (Join-Path $appRoot "android\app\.cxx"),
  (Join-Path $appRoot "android\app\build"),
  (Join-Path $appRoot "artifacts"),
  (Join-Path $appRoot "node_modules\expo-modules-core\android\.cxx")
)
& robocopy.exe $appRoot $stageRoot /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /MT:16 /XD $excludedSourceCaches /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) {
  throw "Could not stage the Android project (robocopy exit code $LASTEXITCODE)."
}

if ([string]::IsNullOrWhiteSpace($env:JAVA_HOME)) {
  $javaCandidates = @()
  if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
    $gradleJdks = Join-Path $env:USERPROFILE ".gradle\jdks"
    if (Test-Path -LiteralPath $gradleJdks) {
      $javaCandidates += Get-ChildItem -LiteralPath $gradleJdks -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match "17" } |
        Sort-Object Name -Descending |
        ForEach-Object { $_.FullName }
    }
  }
  if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
    $javaCandidates += Join-Path $env:ProgramFiles "Android\Android Studio\jbr"
  }
  $env:JAVA_HOME = $javaCandidates | Where-Object { Test-Path -LiteralPath (Join-Path $_ "bin\java.exe") } | Select-Object -First 1
}
if ([string]::IsNullOrWhiteSpace($env:JAVA_HOME) -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
  throw "Java was not found. Install Android Studio or JDK 17+, then set JAVA_HOME."
}

if ([string]::IsNullOrWhiteSpace($env:ANDROID_HOME)) {
  $defaultSdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
  if (Test-Path -LiteralPath $defaultSdk) {
    $env:ANDROID_HOME = $defaultSdk
  }
}
if ([string]::IsNullOrWhiteSpace($env:ANDROID_HOME) -or -not (Test-Path -LiteralPath $env:ANDROID_HOME)) {
  throw "Android SDK was not found. Set ANDROID_HOME to the Android SDK folder."
}

$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = (Join-Path $env:JAVA_HOME "bin") + ";" + $env:PATH
$env:EXPO_HOME = Join-Path $stageRoot ".expo"
New-Item -ItemType Directory -Force -Path $env:EXPO_HOME | Out-Null
$env:EXPO_NO_TELEMETRY = "1"
$env:EXPO_PUBLIC_API_BASE_URL = $ApiBaseUrl
$env:EXPO_PUBLIC_DEMO_CONTENT_MODE = if ($DemoMode) { "true" } else { "false" }

Push-Location (Join-Path $stageRoot "android")
try {
  $gradleTask = "assemble$BuildType"
  & .\gradlew.bat $gradleTask --no-daemon --console=plain
  if ($LASTEXITCODE -ne 0) {
    throw "Gradle Android build failed with exit code $LASTEXITCODE. Staged build files remain at $stageRoot"
  }
} finally {
  Pop-Location
}

$variantDirectory = $BuildType.ToLowerInvariant()
$builtApk = Join-Path $stageRoot "android\app\build\outputs\apk\$variantDirectory\app-$variantDirectory.apk"
if (-not (Test-Path -LiteralPath $builtApk)) {
  throw "Gradle completed without producing the expected APK: $builtApk"
}

$buildTools = Join-Path $env:ANDROID_HOME "build-tools\36.0.0"
$aapt = Join-Path $buildTools "aapt.exe"
$apksigner = Join-Path $buildTools "apksigner.bat"
if ((Test-Path -LiteralPath $aapt) -and (Test-Path -LiteralPath $apksigner)) {
  $badging = & $aapt dump badging $builtApk
  if ($LASTEXITCODE -ne 0 -or (($badging -join "`n") -notmatch "package: name='com\.alaina\.restaurant'")) {
    throw "The generated APK did not identify as com.alaina.restaurant."
  }
  & $apksigner verify --verbose $builtApk
  if ($LASTEXITCODE -ne 0) {
    throw "APK signature verification failed: $builtApk"
  }
}

$artifactDir = Join-Path $appRoot "artifacts"
New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
$artifactName = if ($DemoMode) { "al-aina-customer-demo.apk" } elseif ($BuildType -eq "Release") { "al-aina-customer-release-local.apk" } else { "al-aina-customer-debug.apk" }
$artifactPath = Join-Path $artifactDir $artifactName
Copy-Item -LiteralPath $builtApk -Destination $artifactPath -Force
$artifact = Get-Item -LiteralPath $artifactPath
Write-Host "$BuildType APK saved to $($artifact.FullName) ($([math]::Round($artifact.Length / 1MB, 1)) MB)."
Write-Host "Demo mode: $([bool]$DemoMode). API URL: $ApiBaseUrl"
if ($BuildType -eq "Release") { Write-Host "This local release build is signed with the Android debug key for internal preview only, not store distribution." }
