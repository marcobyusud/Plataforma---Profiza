import { toast } from "sonner"

export async function downloadAuthenticatedCsv(
  url: string,
  fallbackFilename = "profiza-exportacao.csv"
): Promise<boolean> {
  try {
    const res = await fetch(url, { credentials: "include" })
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null
      toast.error(
        data?.error?.message ||
          (res.status === 403
            ? "Você não tem permissão para exportar este relatório."
            : "Não foi possível exportar o arquivo CSV.")
      )
      return false
    }
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = objectUrl
    a.download = fallbackFilename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(objectUrl)
    toast.success("Download do CSV iniciado!")
    return true
  } catch {
    toast.error("Erro de rede ao exportar CSV.")
    return false
  }
}

export async function copyToClipboardSafe(
  text: string,
  successMessage = "Copiado para a área de transferência!"
): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard API unavailable")
    }
    await navigator.clipboard.writeText(text)
    toast.success(successMessage)
    return true
  } catch {
    toast.error("Não foi possível copiar automaticamente. Copie o texto manualmente.")
    return false
  }
}
