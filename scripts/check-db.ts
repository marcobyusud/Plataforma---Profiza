import { checkDatabaseConnection, prisma } from "../lib/prisma"

async function main() {
  const health = await checkDatabaseConnection()
  if (!health.ok) {
    console.error("❌ Falha na conexão com PostgreSQL:")
    console.error(`   Configurado: ${health.configured}`)
    console.error(`   Motivo: ${health.error}`)
    process.exit(1)
  }

  console.log(`✅ PostgreSQL conectado com sucesso (${health.latencyMs}ms).`)
  await prisma.$disconnect()
}

main()
