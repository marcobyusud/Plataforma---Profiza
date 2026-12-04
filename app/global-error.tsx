"use client"

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="pt-BR">
      <body className="grid min-h-svh place-items-center bg-slate-50 p-6 font-sans text-slate-900">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold">Erro crítico na aplicação</h1>
          <p className="mt-2 text-sm text-slate-600">
            Recarregue a página para restabelecer sua sessão no Profiza.
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Recarregar sistema
          </button>
        </div>
      </body>
    </html>
  )
}
