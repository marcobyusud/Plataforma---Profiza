export type RoleKey =
  | "SUPER_ADMIN"
  | "OWNER"
  | "ADMIN"
  | "MANAGER"
  | "ATTENDANT"
  | "KITCHEN"
  | "FINANCE"

export const ALL_PERMISSIONS = [
  "dashboard:read",
  "orders:read",
  "orders:create",
  "orders:update",
  "orders:status",
  "orders:cancel",
  "orders:reopen",
  "orders:delete",
  "kitchen:read",
  "kitchen:operate",
  "products:read",
  "products:write",
  "products:delete",
  "stock:manage",
  "menu:read",
  "menu:manage",
  "customers:read",
  "customers:write",
  "customers:delete",
  "customers:lgpd",
  "whatsapp:read",
  "whatsapp:send",
  "whatsapp:manage",
  "payments:read",
  "payments:create",
  "payments:confirm",
  "payments:refund",
  "reports:read",
  "reports:export",
  "admin:stores",
  "admin:users",
  "admin:roles",
  "admin:integrations",
  "admin:audit",
  "admin:settings",
  "superadmin:tenants",
  "superadmin:subscriptions",
] as const

export type Permission = (typeof ALL_PERMISSIONS)[number]

export interface RoleDefinition {
  label: string
  description: string
  permissions: Permission[]
}

export const DEFAULT_ROLE_MATRIX: Record<RoleKey, RoleDefinition> = {
  SUPER_ADMIN: {
    label: "Super Admin",
    description: "Acesso global à plataforma SaaS, empresas, planos e auditoria.",
    permissions: [...ALL_PERMISSIONS],
  },
  OWNER: {
    label: "Proprietário",
    description: "Controle completo da empresa, lojas, equipe, financeiro e integrações.",
    permissions: ALL_PERMISSIONS.filter((p) => !p.startsWith("superadmin:")),
  },
  ADMIN: {
    label: "Administrador",
    description: "Gestão administrativa completa da empresa, catálogo, pedidos e usuários.",
    permissions: ALL_PERMISSIONS.filter(
      (p) => !p.startsWith("superadmin:") && p !== "orders:delete"
    ),
  },
  MANAGER: {
    label: "Gerente",
    description: "Gestão operacional de pedidos, cozinha, cardápio, estoque, clientes e relatórios.",
    permissions: [
      "dashboard:read",
      "orders:read",
      "orders:create",
      "orders:update",
      "orders:status",
      "orders:cancel",
      "orders:reopen",
      "kitchen:read",
      "kitchen:operate",
      "products:read",
      "products:write",
      "stock:manage",
      "menu:read",
      "menu:manage",
      "customers:read",
      "customers:write",
      "whatsapp:read",
      "whatsapp:send",
      "payments:read",
      "payments:create",
      "reports:read",
      "reports:export",
    ],
  },
  ATTENDANT: {
    label: "Atendente",
    description: "Atendimento de clientes, WhatsApp e criação/acompanhamento de pedidos.",
    permissions: [
      "dashboard:read",
      "orders:read",
      "orders:create",
      "orders:update",
      "orders:status",
      "products:read",
      "menu:read",
      "customers:read",
      "customers:write",
      "whatsapp:read",
      "whatsapp:send",
      "payments:read",
      "payments:create",
    ],
  },
  KITCHEN: {
    label: "Operador de cozinha",
    description: "Operação do painel KDS, preparo e conclusão de comandas.",
    permissions: [
      "orders:read",
      "orders:status",
      "kitchen:read",
      "kitchen:operate",
      "products:read",
    ],
  },
  FINANCE: {
    label: "Financeiro",
    description: "Pagamentos, estornos, conciliação financeira e relatórios gerenciais.",
    permissions: [
      "dashboard:read",
      "orders:read",
      "customers:read",
      "payments:read",
      "payments:create",
      "payments:confirm",
      "payments:refund",
      "reports:read",
      "reports:export",
      "admin:audit",
    ],
  },
}

export function resolveEffectivePermissions(
  role: RoleKey,
  isSuperAdmin: boolean,
  customGranted: string[] = [],
  customDenied: string[] = []
): Set<Permission> {
  if (isSuperAdmin || role === "SUPER_ADMIN") {
    return new Set(ALL_PERMISSIONS)
  }
  const base = DEFAULT_ROLE_MATRIX[role]?.permissions ?? []
  const set = new Set<Permission>(base)
  const validSet = new Set<string>(ALL_PERMISSIONS)
  for (const perm of customGranted) {
    if (validSet.has(perm) && !perm.startsWith("superadmin:")) {
      set.add(perm as Permission)
    }
  }
  for (const perm of customDenied) {
    set.delete(perm as Permission)
  }
  return set
}
