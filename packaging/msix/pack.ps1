# PyInstaller 결과(dist/job-dashboard)를 Microsoft Store에 올릴 MSIX로 묶는다.
# 게시자 값 세 개는 Partner Center의 '제품 ID' 화면에 나온다. 없으면 설치 시험용 임시 값을 쓴다.
param([Parameter(Mandatory = $true)][string]$Version, [switch]$TestInstall)
$ErrorActionPreference = "Stop"

function Value($v, $fallback) { if ([string]::IsNullOrWhiteSpace($v)) { $fallback } else { $v } }
$values = @{
  NAME           = Value $env:MSIX_IDENTITY_NAME "CareerBoard.Test"
  PUBLISHER      = Value $env:MSIX_PUBLISHER "CN=CareerBoardTest"
  PUBLISHER_NAME = Value $env:MSIX_PUBLISHER_NAME "CareerBoard"
  DISPLAY_NAME   = Value $env:MSIX_DISPLAY_NAME "CareerBoard"
  VERSION        = "$Version.0"
}

$stage = "build/msix"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
Copy-Item dist/job-dashboard $stage -Recurse
Copy-Item packaging/msix/Assets "$stage/Assets" -Recurse
$manifest = Get-Content packaging/msix/AppxManifest.xml -Raw -Encoding UTF8
foreach ($k in $values.Keys) {
  $manifest = $manifest.Replace("{{$k}}", [System.Security.SecurityElement]::Escape($values[$k]))
}
[IO.File]::WriteAllText("$PWD/$stage/AppxManifest.xml", $manifest)

$bin = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\makeappx.exe" |
  Sort-Object FullName | Select-Object -Last 1
& $bin.FullName pack /o /d $stage /p job-dashboard-windows.msix
if ($LASTEXITCODE -ne 0) { throw "makeappx 실패" }

if ($TestInstall) {
  # 임시 인증서로 사본에 서명해 실제로 설치되는지만 본다. Store에는 서명 전 파일을 올린다.
  Copy-Item job-dashboard-windows.msix build/test.msix
  $cert = New-SelfSignedCertificate -Type Custom -Subject $values.PUBLISHER -KeyUsage DigitalSignature `
    -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
  Export-Certificate -Cert $cert -FilePath build/test.cer | Out-Null
  Import-Certificate -FilePath build/test.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  & (Join-Path $bin.DirectoryName "signtool.exe") sign /fd SHA256 /sha1 $cert.Thumbprint build/test.msix
  if ($LASTEXITCODE -ne 0) { throw "signtool 실패" }
  Add-AppxPackage build/test.msix
  $app = Get-AppxPackage -Name $values.NAME
  if (-not $app) { throw "설치 확인 실패" }
  Write-Host "설치 확인: $($app.PackageFullName)"
  Remove-AppxPackage $app.PackageFullName
}
