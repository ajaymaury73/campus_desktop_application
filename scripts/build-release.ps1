
$ErrorActionPreference = "Stop"

# ============================================================
# CAMPUSFLOW ERP DESKTOP - COMPLETE RELEASE BUILDER
#
# Backend          : campusflow
# Main Angular     : campusflow-web
# Business Angular : campusflow-business
# Electron         : campusflow-desktop
# ============================================================

$DesktopDir = Split-Path -Parent $PSScriptRoot
$RootDir = Split-Path -Parent $DesktopDir

$BackendDir = Join-Path $RootDir "campusflow"
$ErpAngularDir = Join-Path $RootDir "campusflow-web"
$BusinessAngularDir = Join-Path $RootDir "campusflow-business"

$BackendOutputDir = Join-Path $DesktopDir "backend"
$FrontendOutputDir = Join-Path $DesktopDir "frontend"

$BackendJar = Join-Path $BackendOutputDir "campusflow-backend.jar"

Write-Host ""
Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "       CAMPUSFLOW DESKTOP RELEASE BUILDER" -ForegroundColor Cyan
Write-Host "====================================================" -ForegroundColor Cyan

Write-Host "Backend          : $BackendDir"
Write-Host "Main Angular     : $ErpAngularDir"
Write-Host "Business Angular : $BusinessAngularDir"
Write-Host "Desktop          : $DesktopDir"

# ------------------------------------------------------------
# FUNCTION: CHECK PROJECT
# ------------------------------------------------------------

function Test-ProjectFiles {
    param(
        [string]$ProjectPath,
        [string[]]$RequiredFiles,
        [string]$ProjectName
    )

    if (!(Test-Path $ProjectPath)) {
        throw "$ProjectName folder not found: $ProjectPath"
    }

    foreach ($File in $RequiredFiles) {
        $FullPath = Join-Path $ProjectPath $File

        if (!(Test-Path $FullPath)) {
            throw "$ProjectName required file missing: $FullPath"
        }
    }

    Write-Host "[OK] $ProjectName verified." -ForegroundColor Green
}

# ------------------------------------------------------------
# FUNCTION: BUILD ANGULAR APPLICATION
# ------------------------------------------------------------

function Build-AngularApplication {
    param(
        [string]$ProjectDir,
        [string]$ProjectName,
        [string]$BaseHref,
        [string]$DestinationDir
    )

    Write-Host ""
    Write-Host "Building $ProjectName..." -ForegroundColor Yellow

    Push-Location $ProjectDir

    try {
        # Install dependencies
        if (Test-Path "package-lock.json") {
            npm ci

            if ($LASTEXITCODE -ne 0) {
                throw "$ProjectName npm ci failed."
            }
        }
        else {
            Write-Host "package-lock.json not found. Using npm install." -ForegroundColor Yellow

            npm install

            if ($LASTEXITCODE -ne 0) {
                throw "$ProjectName npm install failed."
            }
        }

        # Production build with application-specific base href
        npm run build -- --base-href $BaseHref

        if ($LASTEXITCODE -ne 0) {
            throw "$ProjectName production build failed."
        }
    }
    finally {
        Pop-Location
    }

    # Locate generated browser output
    $DistDir = Join-Path $ProjectDir "dist"

    if (!(Test-Path $DistDir)) {
        throw "$ProjectName dist directory not found."
    }

    $BrowserFolders = @(
        Get-ChildItem -Path $DistDir -Directory -Recurse |
        Where-Object {
            $_.Name -eq "browser" -and
            (Test-Path (Join-Path $_.FullName "index.html"))
        }
    )

    if ($BrowserFolders.Count -eq 1) {
        $OutputDir = $BrowserFolders[0].FullName
    }
    elseif ($BrowserFolders.Count -gt 1) {
        throw "$ProjectName has multiple browser output directories."
    }
    else {
        $IndexFiles = @(
            Get-ChildItem -Path $DistDir -Filter "index.html" -File -Recurse
        )

        if ($IndexFiles.Count -ne 1) {
            throw "$ProjectName browser index.html could not be identified uniquely."
        }

        $OutputDir = $IndexFiles[0].Directory.FullName
    }

    # Create destination directory
    if (Test-Path $DestinationDir) {
        Remove-Item -Path $DestinationDir -Recurse -Force
    }

    New-Item -ItemType Directory -Path $DestinationDir -Force |
        Out-Null

    # Copy browser build
    Get-ChildItem -Path $OutputDir -Force | ForEach-Object {
        Copy-Item `
            -Path $_.FullName `
            -Destination $DestinationDir `
            -Recurse `
            -Force
    }

    if (!(Test-Path (Join-Path $DestinationDir "index.html"))) {
        throw "$ProjectName index.html copy failed."
    }

    Write-Host "$ProjectName build copied successfully." -ForegroundColor Green
    Write-Host "Output: $DestinationDir" -ForegroundColor Gray
}

# ------------------------------------------------------------
# STEP 1: VALIDATE PROJECTS
# ------------------------------------------------------------

Write-Host ""
Write-Host "[1/5] Validating projects..." -ForegroundColor Yellow

Test-ProjectFiles $BackendDir @("pom.xml") "Spring Boot Backend"

Test-ProjectFiles $ErpAngularDir @("package.json", "angular.json") "Main ERP Angular"

Test-ProjectFiles $BusinessAngularDir @("package.json", "angular.json") "Business Angular"

Test-ProjectFiles $DesktopDir @("package.json", "main.js", "preload.js") "Electron Desktop"

# ------------------------------------------------------------
# STEP 2: CHECK BUILD TOOLS
# ------------------------------------------------------------

Write-Host ""
Write-Host "[2/5] Checking build tools..." -ForegroundColor Yellow

if (!(Get-Command java -ErrorAction SilentlyContinue)) {
    throw "Java not found. Configure Java and JAVA_HOME."
}

if (!(Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js not found."
}

if (!(Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm not found."
}

java -version
node --version
npm --version

$MavenWrapper = Join-Path $BackendDir "mvnw.cmd"

if (!(Test-Path $MavenWrapper) -and
    !(Get-Command mvn -ErrorAction SilentlyContinue)) {
    throw "Maven or mvnw.cmd not found."
}

Write-Host "Build tools verified." -ForegroundColor Green

# ------------------------------------------------------------
# STEP 3: BUILD SPRING BOOT
# ------------------------------------------------------------

Write-Host ""
Write-Host "[3/5] Building Spring Boot backend..." -ForegroundColor Yellow

Push-Location $BackendDir

try {
    if (Test-Path $MavenWrapper) {
        & $MavenWrapper clean package
    }
    else {
        & mvn clean package
    }

    if ($LASTEXITCODE -ne 0) {
        throw "Spring Boot build failed."
    }
}
finally {
    Pop-Location
}

$JarFiles = @(
    Get-ChildItem -Path (Join-Path $BackendDir "target") `
        -Filter "*.jar" -File |
    Where-Object {
        $_.Name -notmatch '\.original$' -and
        $_.Name -notmatch 'sources|javadoc|tests'
    }
)

if ($JarFiles.Count -ne 1) {
    throw "Expected exactly one executable JAR. Found: $($JarFiles.Count)"
}

New-Item -ItemType Directory -Path $BackendOutputDir -Force |
    Out-Null

Copy-Item `
    -Path $JarFiles[0].FullName `
    -Destination $BackendJar `
    -Force

Write-Host "Backend JAR copied successfully." -ForegroundColor Green

# ------------------------------------------------------------
# STEP 4: BUILD BOTH ANGULAR APPLICATIONS
# ------------------------------------------------------------

Write-Host ""
Write-Host "[4/5] Building Angular applications..." -ForegroundColor Yellow

# Main ERP
Build-AngularApplication `
    -ProjectDir $ErpAngularDir `
    -ProjectName "CampusFlow ERP" `
    -BaseHref "/erp/" `
    -DestinationDir (Join-Path $FrontendOutputDir "erp")

# Business Admin
Build-AngularApplication `
    -ProjectDir $BusinessAngularDir `
    -ProjectName "CampusFlow Business" `
    -BaseHref "/business/" `
    -DestinationDir (Join-Path $FrontendOutputDir "business")

# ------------------------------------------------------------
# STEP 5: VERIFY FINAL PACKAGE
# ------------------------------------------------------------

Write-Host ""
Write-Host "[5/5] Verifying final package..." -ForegroundColor Yellow

$RequiredFiles = @(
    $BackendJar,
    (Join-Path $FrontendOutputDir "erp/index.html"),
    (Join-Path $FrontendOutputDir "business/index.html"),
    (Join-Path $DesktopDir "main.js"),
    (Join-Path $DesktopDir "preload.js"),
    (Join-Path $DesktopDir "package.json")
)

foreach ($File in $RequiredFiles) {
    if (!(Test-Path $File)) {
        throw "Required release file missing: $File"
    }

    Write-Host "[OK] $File" -ForegroundColor Green
}

$ErpFiles = @(
    Get-ChildItem (Join-Path $FrontendOutputDir "erp") -File -Recurse
).Count

$BusinessFiles = @(
    Get-ChildItem (Join-Path $FrontendOutputDir "business") -File -Recurse
).Count

$JarSize = [math]::Round((Get-Item $BackendJar).Length / 1MB, 2)

Write-Host ""
Write-Host "====================================================" -ForegroundColor Green
Write-Host "       CAMPUSFLOW BUILD COMPLETED!" -ForegroundColor Green
Write-Host "====================================================" -ForegroundColor Green

Write-Host ""
Write-Host "Backend JAR       : $JarSize MB"
Write-Host "ERP Frontend      : $ErpFiles files"
Write-Host "Business Frontend : $BusinessFiles files"

Write-Host ""
Write-Host "Next command:"
Write-Host "npm run dist:win" -ForegroundColor Cyan

Write-Host ""
