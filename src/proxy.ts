import { NextResponse, type NextRequest } from "next/server";
import { acceptsHost, isPreview } from "@/lib/security/origin";

export function proxy(request: NextRequest) {
  // A PR hostname can inherit the parent app's production environment.
  if (!acceptsHost(request.headers.get("host"))) {
    return new NextResponse(
      "Este dominio no está habilitado para Azumi Gestión.",
      {
        status: 421,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const response = NextResponse.next();
  if (isPreview()) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}
