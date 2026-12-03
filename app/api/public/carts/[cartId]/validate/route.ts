import { NextResponse, type NextRequest } from "next/server"
import { validateCartOnServer } from "@/lib/services/menu.service"
import { handleApiError } from "@/lib/errors"

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ cartId: string }> }
) {
  try {
    const { cartId } = await context.params
    const validation = await validateCartOnServer(cartId)
    return NextResponse.json(validation)
  } catch (error) {
    return handleApiError(error, "POST /api/public/carts/[cartId]/validate")
  }
}
