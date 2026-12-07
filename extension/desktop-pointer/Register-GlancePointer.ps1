param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-p]{32}$')]
    [string] $ExtensionId
)

$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'GlanceDesktopPointer.csproj'
$publishPath = Join-Path $PSScriptRoot 'bin\published'
$executable = Join-Path $publishPath 'GlanceDesktopPointer.exe'
if (!(Test-Path -LiteralPath $executable)) {
    dotnet publish $project --configuration Release --output $publishPath
    if ($LASTEXITCODE -ne 0) { throw 'The Windows helper did not build. Install the .NET 9 SDK and retry.' }
}
$manifestPath = Join-Path $publishPath 'com.glance.desktop_pointer.json'
$manifest = [ordered] @{
    name = 'com.glance.desktop_pointer'
    description = 'Glance Windows pointer for head movement and blink gestures'
    path = $executable
    type = 'stdio'
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestPath -Encoding ascii
$registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.glance.desktop_pointer'
New-Item -Path $registryPath -Force | Out-Null
Set-Item -LiteralPath $registryPath -Value $manifestPath
Write-Host 'Glance Windows pointer is registered. Return to Chrome and press Start in the Windows pointer window.'
