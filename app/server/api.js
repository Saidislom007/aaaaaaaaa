import { randomBytes, randomUUID, scrypt, createHash, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { rateLimit } from 'express-rate-limit'
import yauzl from 'yauzl'
import { duplicate, missing } from './storage.js'

const derive = promisify(scrypt)
const digest = value => createHash('sha256').update(value).digest('hex')
const maxSize = 100_000_000
const hashOptions = { N: 32768, maxmem: 48 * 1024 ** 2 }
const namePattern = /^[a-z0-9_][a-z0-9_.-]{2,31}$/
const tooLarge = 'Fayl hajmi 100 MB dan oshmasligi kerak.'
const unauthorized = 'Qaytadan tizimga kiring.'
const busy = 'Server band. Birozdan so‘ng qayta urinib ko‘ring.'
const fail = (status, message) => { throw Object.assign(new Error(message), { status, public: true }) }
const audit = (actor, action, target) => console.info(JSON.stringify({ time: new Date(), actor, action, target }))
const loginName = input => typeof input === 'string' ? input.trim().toLowerCase() : ''
const userKey = login => 'users/u-' + login + '.json'
const sessionKey = token => 'sessions/' + digest(token)
const filePrefix = login => 'files/u-' + login + '/'

async function credentials(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(password, salt, 64, hashOptions)).toString('hex')
  return { salt, hash, version: randomUUID() }
}

async function validateArchive(path) {
  let zip
  try {
    zip = await yauzl.openPromise(path)
    // Inspect directory and local headers lazily. Never extract untrusted content.
    for await (const entry of zip.eachEntry()) {
      await zip.readLocalFileHeaderPromise(entry, { minimal: true })
    }
  } catch {
    fail(400, 'ZIP arxivni o‘qib bo‘lmadi. Faylni tekshiring.')
  } finally {
    zip?.close()
  }
}

async function receive(req, path) {
  let size = 0
  let signature = Buffer.alloc(0)
  async function* chunks() {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > maxSize) fail(413, tooLarge)
      if (signature.length < 4) signature = Buffer.concat([signature, chunk.subarray(0, 4 - signature.length)])
      yield chunk
    }
  }
  await pipeline(chunks(), createWriteStream(path, { flags: 'wx', mode: 0o600 }))
  if (!['504b0304', '504b0506'].includes(signature.toString('hex'))) fail(400, 'ZIP fayl tanlang.')
  await validateArchive(path)
  return size
}

function pageOf(req, rows, fields) {
  const term = String(req.query.q || '').trim().toLowerCase()
  const filtered = rows.filter(row => row.name.toLowerCase().includes(term))
  const sort = fields.includes(req.query.sort) ? req.query.sort : 'date'
  const direction = req.query.order === 'asc' ? 1 : -1
  filtered.sort((a, b) => direction * (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]))
  const pages = Math.max(1, Math.ceil(filtered.length / 12))
  const page = Math.max(1, Math.min(pages, parseInt(req.query.page, 10) || 1))
  return { rows: filtered.slice((page - 1) * 12, page * 12), page, pages }
}

export async function createApp({ store, adminPassword, secure = false, dev = false, temporary = false, quota = 9_000_000_000 }) {
  if (!Number.isSafeInteger(quota) || quota < 1) throw Error('STORAGE_LIMIT_MB noto‘g‘ri')
  const admin = await credentials(adminPassword)
  const account = login => login === 'admin' ? admin : store.read(userKey(login))
  const cookie = { httpOnly: true, sameSite: 'strict', secure, path: '/' }
  const app = express()
  if (secure) app.set('trust proxy', 1)
  app.use(helmet({ contentSecurityPolicy: dev ? false : {
    directives: { upgradeInsecureRequests: secure ? [] : null, frameAncestors: ["'none'"] },
  }, strictTransportSecurity: secure }))
  app.get('/health', (_, res) => res.sendStatus(200))
  const api = express.Router()
  app.use('/api', api)
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method) && req.get('X-ZipBox') !== '1') {
      return res.status(403).json({ error: 'So‘rov rad etildi.' })
    }
    next()
  }, cookieParser(), express.json({ limit: '4kb' }))
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: 15, skipSuccessfulRequests: true,
    message: { error: 'Juda ko‘p urinish. 15 daqiqadan so‘ng qayta urining.' },
  })
  let hashing = 0
  async function limitedHash(work) {
    if (hashing >= 3) fail(503, busy)
    hashing++
    try { return await work() } finally { hashing-- }
  }

  api.post('/login', limiter, async (req, res) => {
    const login = loginName(req.body?.login)
    const password = req.body?.password
    const reject = () => fail(401, 'Login yoki parol noto‘g‘ri.')
    if (!namePattern.test(login) || typeof password !== 'string' || password.length > 256) reject()
    let user
    try { user = await account(login) } catch (e) { if (!missing(e)) throw e }
    const check = await limitedHash(() => derive(password, (user || admin).salt, 64, hashOptions))
    if (!timingSafeEqual(check, Buffer.from((user || admin).hash, 'hex')) || !user) reject()
    const token = randomBytes(32).toString('hex')
    const remember = req.body.remember === true
    const ttl = (remember ? 168 : 12) * 3600_000
    await store.write(sessionKey(token), { login, version: user.version, expires: Date.now() + ttl })
    res.cookie('zipbox', token, remember ? { ...cookie, maxAge: ttl } : cookie)
    res.json({ login, admin: login === 'admin' })
  })

  api.post('/logout', async (req, res) => {
    if (req.cookies.zipbox) await store.remove(sessionKey(req.cookies.zipbox))
    res.clearCookie('zipbox', cookie).sendStatus(204)
  })
  api.get('/me', (req, res, next) => {
    if (!req.cookies.zipbox) return res.json({ login: null })
    next()
  })
  api.use(async (req, res, next) => {
    const token = req.cookies.zipbox
    if (!token) fail(401, unauthorized)
    try {
      const session = await store.read(sessionKey(token))
      if (session.expires <= Date.now() || session.version !== (await account(session.login)).version) {
        await store.remove(sessionKey(token))
        fail(401, unauthorized)
      }
      req.login = session.login
    } catch (e) {
      if (missing(e)) fail(401, unauthorized)
      throw e
    }
    next()
  })
  api.get('/me', (req, res) => res.json({ login: req.login, admin: req.login === 'admin' }))

  api.use('/users', (req, res, next) => {
    if (req.login !== 'admin') fail(403, 'Faqat admin uchun.')
    next()
  })
  api.get('/users', async (req, res) => {
    const users = (await store.list('users/')).map(({ key, date }) => ({ name: key.slice(8, -5), date }))
    res.json({ ...pageOf(req, users, ['name', 'date']), temporary })
  })
  api.post('/users', async (req, res) => {
    const login = loginName(req.body?.login)
    const password = req.body?.password
    if (!namePattern.test(login) || login.endsWith('.')) fail(400, 'Login 3–32 belgi bo‘lsin. Lotin harflari, raqam, nuqta, - va _ ishlating.')
    if (login === 'admin') fail(409, 'Bu login band.')
    if (typeof password !== 'string' || password.trim().length < 8 || password.length > 256) {
      fail(400, 'Parol 8–256 belgidan iborat bo‘lsin.')
    }
    const reset = req.body.reset === true
    if (reset) await account(login)
    const user = await limitedHash(() => credentials(password))
    await store.write(userKey(login), user, !reset)
    audit(req.login, reset ? 'password-reset' : 'create-user', login)
    res.status(reset ? 200 : 201).json({ login })
  })

  api.get('/files', async (req, res) => {
    const prefix = filePrefix(req.login)
    const rows = (await store.list(prefix)).map(({ key, date, size }) => {
      const id = key.slice(prefix.length)
      return { id, date, size, name: Buffer.from(id.slice(37), 'base64url').toString() }
    })
    res.json({ ...pageOf(req, rows, ['name', 'date', 'size']), temporary })
  })

  // Serialize quota checks and commits on the single free Render instance.
  let lastCommit = Promise.resolve()
  let uploading = 0
  api.post('/files', async (req, res) => {
    if (Number(req.get('Content-Length')) > maxSize) fail(413, tooLarge)
    const name = req.query.name
    if (typeof name !== 'string' || !/^.+\.zip$/i.test(name) || /[\\/:*?"<>|\p{Cc}]/u.test(name)
      || Buffer.byteLength(name) > 150 || !req.is('application/zip')) {
      fail(400, 'Faqat .zip fayl tanlang. Fayl nomi 150 baytdan oshmasin.')
    }
    if (uploading >= 3) fail(503, busy)
    uploading++
    let temp
    try {
      temp = await mkdtemp(join(tmpdir(), 'zipbox-'))
      const path = join(temp, 'archive')
      const size = await receive(req, path)
      const id = randomUUID() + '.' + Buffer.from(name).toString('base64url')
      const commit = lastCommit.then(async () => {
        const used = (await store.list('files/')).reduce((sum, f) => sum + f.size, 0)
        if (used + size > quota) fail(507, 'Omborda bo‘sh joy yetarli emas. Admin bilan bog‘laning.')
        await store.save(filePrefix(req.login) + id, path, size)
      })
      lastCommit = commit.catch(() => {})
      await commit
      res.status(201).json({ id })
    } finally {
      uploading--
      if (temp) await rm(temp, { recursive: true, force: true })
    }
  })
  api.param('id', (req, res, next, id) => {
    if (!/^[a-f0-9-]{36}\.[\w-]{1,200}$/.test(id)) fail(404, 'Fayl topilmadi.')
    req.fileKey = filePrefix(req.login) + id
    next()
  })
  api.get('/files/:id', async (req, res) => {
    const { body, size } = await store.open(req.fileKey)
    const name = Buffer.from(req.params.id.slice(37), 'base64url').toString()
    res.attachment(name).type('application/zip').set('Content-Length', String(size))
    await pipeline(body, res)
  })
  api.delete('/files/:id', async (req, res) => {
    await store.remove(req.fileKey)
    audit(req.login, 'delete-file', req.params.id.slice(0, 36))
    res.sendStatus(204)
  })
  api.use((req, res) => res.status(404).json({ error: 'Topilmadi.' }))
  api.use((e, req, res, next) => {
    if (res.headersSent) return next(e)
    if (e.public) return res.status(e.status).json({ error: e.message })
    if (duplicate(e)) return res.status(409).json({ error: 'Bu login band.' })
    if (missing(e)) return res.status(404).json({ error: 'Topilmadi.' })
    if (e.type === 'entity.parse.failed' || e.type === 'entity.too.large') {
      return res.status(400).json({ error: 'Noto‘g‘ri ma’lumot.' })
    }
    console.error('ZipBox', e.name, e.code, e.$metadata?.httpStatusCode)
    res.status(500).json({ error: 'Server bilan muammo yuz berdi. Qayta urinib ko‘ring.' })
  })
  return app
}
