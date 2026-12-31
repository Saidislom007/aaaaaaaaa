import { resolve } from 'node:path'
import express from 'express'
import { createApp } from './api.js'
import { diskStore, r2Store } from './storage.js'

const env = process.env
const dev = process.argv.includes('--dev')
const production = Boolean(env.RENDER) || env.NODE_ENV === 'production'
const fields = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']
const remote = production || fields.some(field => env[field])
if (production && dev) throw Error('Production uchun npm start ishlating.')
if (remote && fields.some(field => !env[field])) throw Error('R2 sozlamalari to‘liq emas. README.md ni ko‘ring.')
if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
  throw Error('ADMIN_PASSWORD kamida 12 belgidan iborat bo‘lsin. app/.env.example ni ko‘ring.')
}

const app = await createApp({
  store: remote ? r2Store(env) : diskStore(resolve('../.zipbox')),
  adminPassword: env.ADMIN_PASSWORD,
  secure: production, dev,
  quota: Number(env.STORAGE_LIMIT_MB || 9000) * 1_000_000,
})
if (dev) {
  const { createServer } = await import('vite')
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' })
  app.use(vite.middlewares)
} else {
  app.use('/assets', express.static('dist/assets', { immutable: true, maxAge: '1y' }))
  app.use(express.static('dist'))
}
const port = Number(env.PORT || 5173)
const host = production ? '0.0.0.0' : '127.0.0.1'
const server = app.listen(port, host, () => console.log(`ZipBox http://${host}:${port} (${remote ? 'R2' : 'local'})`))
server.requestTimeout = 15 * 60_000
