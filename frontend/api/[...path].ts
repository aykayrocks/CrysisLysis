const allowedMethods = new Set(["GET", "POST", "PATCH"])
const responseHeaders = [
  "content-type", "cache-control", "content-disposition", "content-security-policy",
  "x-content-type-options", "referrer-policy", "x-frame-options",
]

export default {
  async fetch(request: Request): Promise<Response> {
    const backend = process.env.BACKEND_URL
    if (!backend) return Response.json({ error: "API backend is not configured." }, { status: 503 })
    if (!allowedMethods.has(request.method)) return Response.json({ error: "Method not allowed." }, { status: 405 })

    let base: URL
    let body: ArrayBuffer | undefined
    if (request.method !== "GET") {
      body = await request.arrayBuffer()
      if (body.byteLength > 4096) return Response.json({ error: "Request too large." }, { status: 413 })
    }

    try {
      base = new URL(backend)
      if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || !["", "/"].includes(base.pathname)) {
        throw new Error("Invalid backend URL")
      }
    } catch {
      return Response.json({ error: "API backend configuration is invalid." }, { status: 503 })
    }

    const incoming = new URL(request.url)
    if (!incoming.pathname.startsWith("/api/")) return Response.json({ error: "Not found." }, { status: 404 })
    const upstream = new URL(`${incoming.pathname}${incoming.search}`, `${base.origin}/`)
    const headers = new Headers()
    for (const name of ["cookie", "content-type", "x-requested-with", "accept"]) {
      const value = request.headers.get(name)
      if (value) headers.set(name, value)
    }
    const clientIp = request.headers.get("x-vercel-forwarded-for")
    const proxySecret = process.env.MS_PROXY_SECRET
    if (clientIp && proxySecret) {
      headers.set("X-MS-Client-IP", clientIp)
      headers.set("X-MS-Proxy-Secret", proxySecret)
    }

    try {
      const result = await fetch(upstream, {
        method: request.method,
        headers,
        body,
        redirect: "manual",
        cache: "no-store",
      })
      const outgoing = new Headers()
      for (const name of responseHeaders) {
        const value = result.headers.get(name)
        if (value) outgoing.set(name, value)
      }
      for (const cookie of result.headers.getSetCookie()) outgoing.append("set-cookie", cookie)
      return new Response(result.body, { status: result.status, headers: outgoing })
    } catch {
      return Response.json({ error: "API backend is unavailable." }, { status: 502 })
    }
  },
}
