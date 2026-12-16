# Carga el registro de comercios (DGII) en la base de PRODUCCION de forma guiada. Solo ASCII.
# Uso (PowerShell, dentro de la carpeta del proyecto):
#   powershell -ExecutionPolicy Bypass -File scripts\rnc\cargar-produccion.ps1
# Pide la cadena de conexion y la clave de la base por separado (la clave no se muestra al escribirla), la
# codifica para la URL, ejecuta la carga y BORRA la variable al terminar. No escribe nada en disco.

param([string]$Csv = "C:\Users\HP\Desktop\Personal\hints-comercios.csv")

$ErrorActionPreference = "Stop"
if (-not (Test-Path $Csv)) { Write-Host "No encuentro el archivo: $Csv" -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "1) En Supabase (proyecto de PRODUCCION): boton Connect > Connection string > Session pooler." -ForegroundColor Cyan
Write-Host "   Copia la cadena TAL CUAL (con [YOUR-PASSWORD] dentro) y pegala aqui." -ForegroundColor Cyan
$template = Read-Host "Cadena de conexion"
if ($template -notmatch "^postgres(ql)?://") { Write-Host "Eso no parece una cadena de conexion (debe empezar por postgresql://)." -ForegroundColor Red; exit 1 }
if ($template -notmatch "iqdsxghtgtofgrxngtqo") { Write-Host "Esa cadena NO es del proyecto de produccion (iqdsxghtgtofgrxngtqo). Me detengo." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "2) Escribe la clave de tu base de datos (no se vera mientras escribes)." -ForegroundColor Cyan
$secure = Read-Host "Clave de la base" -AsSecureString
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$encoded = [System.Uri]::EscapeDataString($plain)
$placeholder = "\[YOUR[-_ A-Za-z]*PASSWORD\]"
if ($template -notmatch $placeholder) { Write-Host "La cadena no trae el marcador [YOUR-...PASSWORD]. Copiala tal cual desde Supabase." -ForegroundColor Red; exit 1 }
$env:DATABASE_URL = [regex]::Replace($template, $placeholder, [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $encoded })
$plain = $null

try {
  npx tsx scripts/rnc/load-hints.ts $Csv --prune
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  Write-Host "Variable de conexion borrada." -ForegroundColor DarkGray
}
