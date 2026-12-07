import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite'

// Serves /api/* from the Vercel function files in dev and preview, so the page talks
// to the same handlers locally as it does on Vercel.
function vercelApi(): Plugin {
  const mount = (server: ViteDevServer | PreviewServer, load: (p: string) => Promise<Record<string, unknown>>) => {
    server.middlewares.use(async (req, res, next) => {
      const m = req.url?.match(/^\/api\/([a-z/]+?)(?:\?|$)/)
      if (!m) return next()
      try {
        const mod = await load(`/api/${m[1]}.ts`)
        const handler = mod.GET as ((r: Request) => Response | Promise<Response>) | undefined
        if (!handler) return next()
        const headers = new Headers()
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
        const out = await handler(new Request(`http://localhost${req.url}`, { headers }))
        res.statusCode = out.status
        out.headers.forEach((v, k) => res.setHeader(k, v))
        res.end(Buffer.from(await out.arrayBuffer()))
      } catch (e) {
        console.error(e)
        res.statusCode = 500
        res.end('api error')
      }
    })
  }
  let dev: ViteDevServer | undefined
  return {
    name: 'vercel-api',
    configureServer(server) { dev = server; mount(server, (p) => server.ssrLoadModule(p)) },
    async configurePreviewServer(server) {
      const { createServer } = await import('vite')
      const ssr = dev ?? (await createServer({ server: { middlewareMode: true }, appType: 'custom', configFile: false }))
      mount(server, (p) => ssr.ssrLoadModule(p))
    },
  }
}

// Preload the two faces the first screen needs (wordmark and body), once they have hashed names.
function preloadFonts(): Plugin {
  return {
    name: 'preload-fonts',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle) return
        return Object.keys(ctx.bundle)
          .filter((f) => /(londrina-solid-latin-900|vt323-latin-400)-normal-[\w-]+\.woff2$/.test(f))
          .map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${f}`, crossorigin: '' }, injectTo: 'head' as const }))
      },
    },
  }
}

export default defineConfig({
  plugins: [vercelApi(), preloadFonts()],
  build: { target: 'es2022', assetsInlineLimit: 0 },
})
