export class ApiClientError extends Error {
  status: number
  code: string
  details?: unknown

  constructor(message: string, status: number, code: string, details?: unknown) {
    super(message)
    this.name = "ApiClientError"
    this.status = status
    this.code = code
    this.details = details
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit & { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const { skipAuthRedirect, headers, ...rest } = options
  const isFormData = typeof FormData !== "undefined" && rest.body instanceof FormData

  const res = await fetch(url, {
    credentials: "include",
    ...rest,
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(headers || {}),
    },
  })

  if (res.status === 401 && !skipAuthRedirect && typeof window !== "undefined") {
    const pathname = window.location.pathname
    if (!pathname.startsWith("/login") && !pathname.startsWith("/menu")) {
      window.dispatchEvent(
        new CustomEvent("profiza:unauthorized", { detail: { next: pathname } })
      )
    }
  }

  const contentType = res.headers.get("content-type") || ""
  const data = contentType.includes("application/json")
    ? await res.json().catch(() => ({}))
    : await res.text().catch(() => "")

  if (!res.ok) {
    const errObj = (data as { error?: { message?: string; code?: string; details?: unknown } })?.error
    throw new ApiClientError(
      errObj?.message || `Erro HTTP ${res.status}`,
      res.status,
      errObj?.code || "HTTP_ERROR",
      errObj?.details
    )
  }

  return data as T
}
