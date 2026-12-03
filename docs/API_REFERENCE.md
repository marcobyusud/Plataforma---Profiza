# Referência de APIs — Profiza SaaS

Todas as rotas autenticadas exigem o cookie de sessão `profiza_session` válido no PostgreSQL e validam permissões RBAC no servidor.

## Saúde & Tempo Real
- `GET /api/health` — Verifica conexão real com PostgreSQL e latência.
- `GET /api/events` — Stream SSE por tenant (suporta `Last-Event-ID`).
- `POST /api/uploads` — Upload validado de imagens, PDFs e áudios (máx. 5MB).

## Autenticação & Sessões
- `POST /api/auth/register` — Cria usuário proprietário, empresa, loja, assinatura trial e E-Cardápio rascunho.
- `POST /api/auth/login` — Autentica credenciais com proteção contra força bruta.
- `POST /api/auth/logout` — Revoga sessão no PostgreSQL e limpa cookie.
- `GET /api/auth/me` — Retorna ator autenticado, permissões, empresas vinculadas e badges em tempo real.
- `PATCH /api/auth/me` — Alterna empresa ativa na sessão (multi-tenant).
- `GET /api/auth/sessions` — Lista sessões/dispositivos ativos do usuário.
- `DELETE /api/auth/sessions` — Revoga sessão específica.
- `POST /api/auth/forgot-password` — Gera token de redefinição com validade de 1 hora.
- `POST /api/auth/reset-password` — Redefine senha e revoga sessões anteriores.
- `POST /api/auth/verify-email` — Valida token de verificação de e-mail.

## Pedidos & Cozinha (KDS)
- `GET /api/orders` — Lista paginada com busca, filtros de status/canal e contadores.
- `POST /api/orders` — Cria pedido com cálculo server-side, baixa atômica de estoque e idempotência (`X-Idempotency-Key`).
- `GET /api/orders/[id]` — Detalhes completos + itens + histórico + pagamentos.
- `PATCH /api/orders/[id]` — Edita observações, prioridade, endereço, desconto e taxa.
- `PATCH /api/orders/[id]/status` — Executa transição válida de status (ou reabertura autorizada).
- `DELETE /api/orders/[id]` — Exclusão lógica (apenas novos/cancelados).
- `GET /api/kitchen` — Fila ativa KDS (ordenável por prioridade) + histórico recente.

## Catálogo & Estoque
- `GET / POST /api/products` — Listagem e criação de produtos com variantes e adicionais.
- `PATCH / DELETE /api/products/[id]` — Atualização e exclusão lógica com log de auditoria.
- `GET / POST /api/products/[id]/stock` — Histórico e movimentação transacional (`IN`, `OUT`, `ADJUSTMENT`).
- `GET / POST /api/categories` e `PATCH / DELETE /api/categories/[id]`
- `GET / POST /api/modifiers` — Grupos de adicionais e opções.
- `GET / POST /api/combos` — Combos compostos.

## Clientes (CRM & LGPD)
- `GET / POST /api/customers` — Lista paginada com métricas agregadas e cadastro sem duplicidade.
- `GET / PATCH / POST /api/customers/[id]` — Detalhes, edição/bloqueio e cadastro de endereços.
- `GET / POST /api/customers/[id]/lgpd` — Exportação JSON e anonimização irreversível (LGPD Art. 18).

## WhatsApp & Webhooks
- `GET /api/whatsapp/conversations` — Conversas, status da integração Meta e templates aprovados.
- `GET / POST / PATCH /api/whatsapp/conversations/[id]` — Mensagens, envio (texto/mídia/template com validação da janela 24h) e arquivamento.
- `GET / POST /api/whatsapp/config` — Testa conexão real na Graph API e salva credenciais criptografadas.
- `POST /api/whatsapp/sandbox/inbound` — Simulador autenticado QA/Sandbox do chatbot E-Cardápio.
- `GET / POST /api/webhooks/whatsapp/meta` — Webhook oficial da Meta (verificação `hub.challenge` + assinatura `X-Hub-Signature-256`).

## E-Cardápio Público & Gestão
- `GET / PATCH /api/menu-management` — Dashboard de funil real, personalização e publicação validada.
- `GET /api/public/menus/[slug]` — Catálogo público isolado por tenant (sem login).
- `POST /api/public/carts` — Cria/recupera carrinho server-side por sessão.
- `GET / PATCH /api/public/carts/[cartId]` — Consulta e atualiza dados de entrega/pagamento.
- `POST /api/public/carts/[cartId]/items` — Adiciona item com revalidação server-side de preços e adicionais obrigatórios.
- `PATCH / DELETE /api/public/carts/[cartId]/items/[itemId]` — Atualiza quantidade/observação ou remove item.
- `POST /api/public/carts/[cartId]/validate` — Revalida estoque e detecta alterações de preço.
- `POST /api/public/carts/[cartId]/handoffs` — Gera referência criptografada `PF-XXXXXX` e link WhatsApp sem expor valores.
- `POST /api/internal/carts/[cartId]/confirm` — Confirmação idempotente da sacola em pedido oficial (`DIGITAL_MENU`).

## Pagamentos, Relatórios & Administração
- `GET / POST /api/payments` — Lista transações/resumo financeiro e cria cobranças idempotentes.
- `POST /api/payments/[id]/confirm` — Confirmação manual de pagamentos presenciais/conciliados.
- `POST /api/payments/[id]/refund` — Reembolso/estorno total ou parcial.
- `POST /api/webhooks/payments/[provider]` — Webhook assinado para `mercado_pago` e `pagarme`.
- `GET /api/reports` — Relatórios dinâmicos (`?preset=today|yesterday|7d|30d|this_month|last_month|custom&format=csv`).
- `GET / PATCH /api/admin/workspace` — Configurações da empresa, lojas, equipe e integrações.
- `POST /api/admin/stores` — Cadastro/edição de unidades.
- `POST / PATCH /api/admin/members` — Convite/criação de usuários e gestão de papéis/permissões.
- `POST /api/admin/integrations/payments` — Configuração criptografada de Mercado Pago / Pagar.me.
- `GET /api/admin/audit` — Logs de auditoria.
- `GET / POST / PATCH /api/admin/tenants` — Gestão global de empresas e assinaturas (Super Admin).
- `GET / PATCH /api/notifications` — Central de notificações.
