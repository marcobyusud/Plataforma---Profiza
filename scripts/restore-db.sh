#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Profiza SaaS — Restore PostgreSQL (Supabase / Staging / Disaster Recovery)
# Uso: DIRECT_URL="postgresql://..." ./scripts/restore-db.sh ./backups/arquivo.dump
# =============================================================================

BACKUP_FILE="${1:-}"
if [[ -z "$BACKUP_FILE" || ! -f "$BACKUP_FILE" ]]; then
  echo "Uso: DIRECT_URL=\"postgresql://...\" $0 <caminho_do_arquivo.dump>" >&2
  exit 1
fi

DB_URL="${DIRECT_URL:-${DATABASE_URL:-}}"
if [[ -z "$DB_URL" ]]; then
  echo "Erro: defina DIRECT_URL (porta 5432 do Supabase) ou DATABASE_URL." >&2
  exit 1
fi

if [[ "${CONFIRM_RESTORE:-}" != "YES" ]]; then
  echo "ATENÇÃO: Esta operação sobrescreverá dados no banco de destino."
  echo "Para confirmar, execute novamente com CONFIRM_RESTORE=YES." >&2
  exit 1
fi

echo "Restaurando backup ${BACKUP_FILE}..."
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  --single-transaction \
  --dbname="$DB_URL" \
  "$BACKUP_FILE"

echo "Restore concluído com sucesso."
