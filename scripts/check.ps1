$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$failures = New-Object System.Collections.Generic.List[string]

function Invoke-NodeCheck([string]$file) {
  & node --check $file
  if ($LASTEXITCODE -ne 0) {
    throw "node --check failed: $file"
  }
}

function Assert-Equal([string]$actual, [string]$expected, [string]$message) {
  if ($actual -ne $expected) {
    throw "$message (expected '$expected', found '$actual')."
  }
}

# --- JS syntax ---------------------------------------------------------------
$jsFiles = @(
  "config.js",
  "popup.js",
  "content.js",
  "ml-core.js",
  "background.js",
  "website/app.js",
  "server/license-worker/src/core.js",
  "server/license-worker/src/index.js"
)
foreach ($file in $jsFiles) {
  Invoke-NodeCheck (Join-Path $root $file)
}

# --- Manifest ----------------------------------------------------------------
$manifestPath = Join-Path $root "manifest.json"
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json

Assert-Equal ($manifest.permissions -join ",") "storage" "manifest.json permissions changed. Review CONSTRAINTS.md before adding any permission."

$allowedHosts = @(
  "https://chatgpt.com/*",
  "https://claude.ai/*",
  "https://gemini.google.com/*",
  "https://api.gumroad.com/*",
  "https://api.lemonsqueezy.com/*"
)
$actualHosts = @($manifest.host_permissions)
foreach ($hostEntry in $actualHosts) {
  if ($allowedHosts -notcontains $hostEntry) {
    throw "manifest.json has an unapproved host permission: $hostEntry. Review CONSTRAINTS.md."
  }
}

$allowedOptionalHosts = @(
  "https://generativelanguage.googleapis.com/*",
  "https://api.openai.com/*",
  "https://*.workers.dev/*"
)
$actualOptionalHosts = @($manifest.optional_host_permissions)
foreach ($hostEntry in $actualOptionalHosts) {
  if ($allowedOptionalHosts -notcontains $hostEntry) {
    throw "manifest.json has an unapproved optional host permission: $hostEntry. Review CONSTRAINTS.md."
  }
}

if (-not $manifest.background -or $manifest.background.service_worker -ne "background.js") {
  throw "manifest.json must register background.js as the service worker."
}

$contentScriptJs = @($manifest.content_scripts[0].js)
foreach ($required in @("config.js", "ml-core.js", "content.js")) {
  if ($contentScriptJs -notcontains $required) {
    throw "manifest.json content script must include $required for the local fallback."
  }
}

# --- License gate ------------------------------------------------------------
$scanFiles = @(
  "config.js", "popup.js", "popup.html", "content.js", "content.css",
  "background.js", "ml-core.js", "manifest.json",
  "README.md", "website/index.html", "website/app.js"
) | ForEach-Object { Join-Path $root $_ }

$testKeyHits = Select-String -Path $scanFiles -Pattern "PRO-TEST-2026|TEST_LICENSE_KEY"
if ($testKeyHits) {
  $testKeyHits | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "A test-key or local unlock path was introduced."
}

# --- Worker secrets ----------------------------------------------------------
# Only shipped extension files are scanned. Docs may mention secret names to
# explain deployment; the Worker references them through env bindings.
$extensionFiles = @(
  "config.js", "popup.js", "popup.html", "content.js", "content.css",
  "background.js", "ml-core.js", "manifest.json"
) | ForEach-Object { Join-Path $root $_ }

$secretNameHits = Select-String -Path $extensionFiles -Pattern "RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|LICENSE_ENCRYPTION_KEY"
if ($secretNameHits) {
  $secretNameHits | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "A Razorpay/Worker secret name leaked into a shipped extension file."
}

$literalSecretHits = Select-String -Path $extensionFiles -Pattern "rzp_(live|test)_[A-Za-z0-9]{8,}|key_secret\s*[:=]\s*['\`"][^'\`"]{8,}"
if ($literalSecretHits) {
  $literalSecretHits | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "A literal Razorpay credential was committed to a shipped extension file."
}

# --- Write ownership ---------------------------------------------------------
$contentWrites = Select-String -Path (Join-Path $root "content.js") -Pattern "storage\.local\.set|storageSet"
if ($contentWrites) {
  $contentWrites | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "content.js must not write profiles or workspaces."
}

# --- Network ownership -------------------------------------------------------
# content.js must route cloud/payment traffic through the background broker.
$contentSource = Get-Content (Join-Path $root "content.js") -Raw
$networkPatterns = @(
  "\bfetch\s*\(",
  "api\.openai\.com",
  "generativelanguage\.googleapis\.com",
  "api\.gumroad\.com",
  "api\.lemonsqueezy\.com",
  "workers\.dev"
)
foreach ($pattern in $networkPatterns) {
  if ($contentSource -match $pattern) {
    throw "content.js must not call providers or the license service directly (matched '$pattern'). route through background.js."
  }
}

# --- Product limits ----------------------------------------------------------
$config = Get-Content (Join-Path $root "config.js") -Raw
if ($config -notmatch "MAX_FREE_PROFILES:\s*3") {
  throw "config.js must keep MAX_FREE_PROFILES: 3."
}
if ($config -notmatch "MAX_FREE_WORKSPACES:\s*1") {
  throw "config.js must keep MAX_FREE_WORKSPACES: 1."
}
if ($config -notmatch 'currency:\s*"INR"') {
  throw "config.js must keep the INR price."
}
if ($config -notmatch "amount:\s*1\b") {
  throw "config.js must keep the one-time 1 INR price."
}

# --- Local fallback ----------------------------------------------------------
if ($config -notmatch 'DEFAULT_RUNTIME:\s*"heuristic"') {
  throw "config.js must keep the heuristic runtime as the default."
}
$background = Get-Content (Join-Path $root "background.js") -Raw
if ($background -notmatch 'importScripts\("config\.js",\s*"ml-core\.js"\)') {
  throw "background.js must load config.js and ml-core.js for the local fallback."
}

# --- Unit tests --------------------------------------------------------------
& node --test (Join-Path $root "tests/ml-core.test.mjs") (Join-Path $root "tests/background-broker.test.mjs") (Join-Path $root "tests/workspace-handoff.test.mjs") (Join-Path $root "server/license-worker/tests/core.test.mjs")
if ($LASTEXITCODE -ne 0) {
  throw "node --test failed."
}

# --- Manual review aid -------------------------------------------------------
$innerHtmlHits = Select-String -Path (Join-Path $root "popup.js"), (Join-Path $root "content.js") -Pattern "\.innerHTML\s*="
if ($innerHtmlHits) {
  Write-Host ""
  Write-Host "Review these innerHTML assignments (user text must use textContent):"
  $innerHtmlHits | ForEach-Object {
    Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim())
  }
}

Write-Host ""
Write-Host "All constraint checks passed."
