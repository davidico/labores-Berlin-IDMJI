#!/usr/bin/env bash
# Revisión antes de publicar o desplegar: sintaxis de la app, tipos de las funciones y reglas app = conector.
# Uso: bash tools/revisar.sh   (si no hay deno instalado, lo baja con npx)
set -euo pipefail
cd "$(dirname "$0")/.."
DENO="${DENO:-$(command -v deno || echo 'npx -y deno@2')}"
node --check public/app.js
$DENO check supabase/functions/push/index.ts supabase/functions/mcp/index.ts
$DENO run --allow-read tools/test_reglas.ts
echo "Todo bien."
