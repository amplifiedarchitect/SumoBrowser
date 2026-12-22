# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# msix-test-cert.ps1 -Subject "CN=..." -CerPath <file.cer>
# This PC's MSIX test-signing certificate (make-msix.py): made once in the current user's store,
# its private key not exportable. Writes the public half to -CerPath and prints the thumbprint.
param(
  [Parameter(Mandatory = $true)][string]$Subject,
  [Parameter(Mandatory = $true)][string]$CerPath
)
$ErrorActionPreference = 'Stop'
$cert = Get-ChildItem Cert:\CurrentUser\My |
  Where-Object { $_.Subject -eq $Subject -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddDays(30) } |
  Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $cert) {
  $cert = New-SelfSignedCertificate -Type Custom -Subject $Subject -KeyUsage DigitalSignature `
    -FriendlyName 'Sumo MSIX test signing (this PC only)' -CertStoreLocation Cert:\CurrentUser\My `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}') `
    -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddYears(2)
}
Export-Certificate -Cert $cert -FilePath $CerPath -Force | Out-Null
$cert.Thumbprint
