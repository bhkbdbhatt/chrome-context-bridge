$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot

function Invoke-NodeCheck([string]$file) {
  & node --check $file
  if ($LASTEXITCODE -ne 0) {
    throw "node --check failed: $file"
  }
}

# --- JS syntax ---------------------------------------------------------------
$jsFiles = @("config.js", "popup.js", "content.js", "website/app.js")
foreach ($file in $jsFiles) {
  Invoke-NodeCheck (Join-Path $root $file)
}

# --- Manifest ----------------------------------------------------------------
$manifest = Get-Content (Join-Path $root "manifest.json") -Raw | ConvertFrom-Json
if (($manifest.permissions -join ",") -ne "storage") {
  throw "manifest.json permissions changed. Review CONSTRAINTS.md before adding any permission."
}

# --- License gate ------------------------------------------------------------
$scanFiles = @(
  "config.js", "popup.js", "popup.html", "content.js", "content.css",
  "README.md", "manifest.json", "website/index.html", "website/app.js"
) | ForEach-Object { Join-Path $root $_ }

$testKeyHits = Select-String -Path $scanFiles -Pattern "PRO-TEST-2026|TEST_LICENSE_KEY"
if ($testKeyHits) {
  $testKeyHits | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "A test-key or local unlock path was introduced."
}

# --- Write ownership ---------------------------------------------------------
$contentWrites = Select-String -Path (Join-Path $root "content.js") -Pattern "storage\.local\.set|storageSet"
if ($contentWrites) {
  $contentWrites | ForEach-Object { Write-Host ("  {0}:{1}: {2}" -f $_.Filename, $_.LineNumber, $_.Line.Trim()) }
  throw "content.js must not write profiles or workspaces."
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
