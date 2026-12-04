#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Profiza SaaS — Backup PostgreSQL (Supabase Direct Connection)
# Uso: DIRECT_URL="postgresql://..." ./scripts/backup-db.sh [diretorio_destino]
# =============================================================================

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "Erro: defina DIRECT_URL (porta 5432 do Supabase) ou DATABASE_URL." >&2
  exit 1
fi

BACKUP_DIR="${1:-./backups}"
mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
OUT_FILE="${BACKUP_DIR}/profiza-${TIMESTAMP}.dump"

echo "Iniciando backup lógico do PostgreSQL..."
pg_dump \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  --file="$OUT_FILE" \
  "$DB_URL"

echo "Backup concluído com sucesso: ${OUT_FILE}"
ls -lh "$OUT_FILE"
