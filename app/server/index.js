import { resolve } from 'node:path'
import express from 'express'
import { createApp } from './api.js'
import { diskStore, r2Store } from './storage.js'
import { telegramClient } from './notifications.js'
import { connectDrive } from './drive.js'

const env = process.env
const dev = process.argv.includes('--dev')
const production = Boolean(env.RENDER) || env.NODE_ENV === 'production'
const fields = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']
const remote = fields.some(field => env[field])
const drive = env.ZIPBOX_DRIVE !== undefined
const temporary = production && !remote && !drive && env.ZIPBOX_TEMPORARY_STORAGE === 'true'
if (production && dev) throw Error('Production uchun npm start ishlating.')
if (drive && remote) throw Error('Faqat bitta omborni tanlang. Google Drive yoki R2.')
if (!drive && (production || remote) && !temporary && fields.some(field => !env[field])) {
  throw Error('Google Drive yoki R2 sozlamalari to‘liq emas. README.md ni ko‘ring.')
}
const minAdminLength = remote ? 12 : 11
if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < minAdminLength) {
  throw Error(`ADMIN_PASSWORD kamida ${minAdminLength} belgidan iborat bo‘lsin. app/.env.example ni ko‘ring.`)
}

let store = remote ? r2Store(env) : diskStore(resolve('../.zipbox'))
if (drive) {
  try {
    store = await connectDrive(JSON.parse(env.ZIPBOX_DRIVE), diskStore(resolve('../.zipbox/drive-local')))
  } catch {
    // Do not print OAuth errors or JSON fragments containing credentials.
    throw Error('Google Drive ulanmagan. ZIPBOX_DRIVE va papka ruxsatlarini tekshiring.')
  }
}
const app = await createApp({
  store,
  adminPassword: env.ADMIN_PASSWORD,
  bot: telegramClient(env.TELEGRAM_BOT_TOKEN?.trim()),
  secure: production, dev, temporary,
  quota: Number(env.STORAGE_LIMIT_MB || 10000) * 1_000_000,
})
async function sweepTrash() {
  try { await app.locals.sweepTrash() }
  catch { console.error('ZipBox: trash cleanup deferred') }
  setTimeout(sweepTrash, 3600_000).unref()
}
setTimeout(sweepTrash, 30_000).unref()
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
const storage = drive ? 'Google Drive' : remote ? 'R2' : temporary ? 'temporary' : 'local'
const server = app.listen(port, host, () => console.log(`ZipBox http://${host}:${port} (${storage})`))
server.requestTimeout = 15 * 60_000
