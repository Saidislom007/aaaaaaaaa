import { randomBytes, randomUUID, scrypt, createHash, createHmac, timingSafeEqual } from 'node:crypto'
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
import { isZip } from './fileTypes.js'
import { checkFileSize, checkName, installUploads, maxFileSize, partSize, previewArchive, validateArchive } from './uploads.js'
import { notifications } from './notifications.js'
import { duplicate, missing } from './storage.js'

import { enabled, fail, fileName, filePrefix, download, installDownloads, installLibrary,
  libraryFor, serializedByKey } from './library.js'

const derive = promisify(scrypt)
const digest = value => createHash('sha256').update(value).digest('hex')
const hashOptions = { N: 32768, maxmem: 48 * 1024 ** 2 }
const namePattern = /^[a-z0-9_][a-z0-9_.-]{2,31}$/
const tooLarge = 'Fayl ombor hajmidan katta.'
const unauthorized = 'Qaytadan tizimga kiring.'
const busy = 'Server band. Birozdan so‘ng qayta urinib ko‘ring.'

const audit = (actor, action, target) => console.info(JSON.stringify({ time: new Date(), actor, action, target }))
const loginName = input => typeof input === 'string' ? input.trim().toLowerCase() : ''
const userKey = login => 'users/u-' + login + '.json'
const sessionKey = token => 'sessions/' + digest(token)

async function credentials(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(password, salt, 64, hashOptions)).toString('hex')
  return { salt, hash, version: randomUUID() }
}

async function receive(req, path, maxSize, zip) {
  let size = 0
  let signature = Buffer.alloc(0)
  async function* chunks() {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      checkFileSize(size)
      if (size > maxSize) fail(413, tooLarge)
      if (zip && signature.length < 4) signature = Buffer.concat([signature, chunk.subarray(0, 4 - signature.length)])
      yield chunk
    }
  }
  await pipeline(chunks(), createWriteStream(path, { flags: 'wx', mode: 0o600 }))
  if (zip) {
    if (!['504b0304', '504b0506'].includes(signature.toString('hex'))) fail(400, 'ZIP arxivni tekshiring.')
    await validateArchive(path)
  }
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

export async function createApp({ store, adminPassword, bot = null, secure = false, dev = false, temporary = false, quota = 10_000_000_000 }) {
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

  const serialize = serializedByKey()
  const library = libraryFor(store)
  const notify = notifications(bot, library, cookie)
  app.locals.sweepTrash = library.sweep
  // Only persist explicitly remembered sessions. Bind each random token to the
  // current credentials so password resets also invalidate sessions after sleep.
  const rememberKey = (token, login, user) => createHmac('sha256', token)
    .update(login === 'admin' ? adminPassword : user.version).digest('hex')
  const rememberedLogin = token => /^([a-z0-9_][a-z0-9_.-]{2,31})~[a-f0-9]{64}$/.exec(token)?.[1]
  const hashPassword = password => limitedHash(() => credentials(password))
  async function compare(password, user) {
    const check = await limitedHash(() => derive(password, user.salt, 64, hashOptions))
    return timingSafeEqual(check, Buffer.from(user.hash, 'hex'))
  }
  api.get('/health', (_, res) => res.json({ ok: true }))
  installDownloads(api, { store, library, account, compare })

  api.post('/login', limiter, async (req, res) => {
    const login = loginName(req.body?.login)
    const password = req.body?.password
    const reject = () => fail(401, 'Login yoki parol noto‘g‘ri.')
    if (!namePattern.test(login) || typeof password !== 'string' || password.length > 256) reject()
    let user
    try { user = await account(login) } catch (e) { if (!missing(e)) throw e }
    if (!await compare(password, user || admin) || !user || !enabled(user)) reject()
    if (login !== 'admin') await serialize(login, async () => {
      const current = await account(login)
      if (!enabled(current) || current.version !== user.version) reject()
      await store.write(userKey(login), { ...current, lastLogin: Date.now() })
    })
    const remember = req.body.remember === true
    const token = (remember ? login + '~' : '') + randomBytes(32).toString('hex')
    const ttl = (remember ? 168 : 12) * 3600_000
    const expires = Date.now() + ttl
    if (remember) {
      await library.update(login, data => {
        data.sessions ||= {}
        data.sessions[rememberKey(token, login, user)] = expires
      })
    } else await store.write(sessionKey(token), { login, version: user.version, expires })
    res.cookie('zipbox', token, remember ? { ...cookie, maxAge: ttl } : cookie)
    await notify.login(login, req, res)
    res.json({ login, admin: login === 'admin' })
  })

  api.post('/logout', async (req, res) => {
    const token = req.cookies.zipbox
    const login = rememberedLogin(token)
    if (login) {
      const key = rememberKey(token, login, await account(login))
      if ((await library.read(login)).sessions?.[key]) {
        await library.update(login, data => { delete data.sessions[key] })
      }
    } else if (token) await store.remove(sessionKey(token))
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
      const login = rememberedLogin(token)
      if (login) {
        const [user, data] = await Promise.all([account(login), library.read(login)])
        const key = rememberKey(token, login, user)
        if (!enabled(user) || !(data.sessions?.[key] > Date.now())) fail(401, unauthorized)
        req.login = login
        req.user = user
        req.library = data
        return next()
      }
      const session = await store.read(sessionKey(token))
      req.user = await account(session.login)
      if (session.expires <= Date.now() || session.version !== req.user.version || !enabled(req.user)) {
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

  notify.install(api)

  api.use('/users', (req, res, next) => {
    if (req.login !== 'admin') fail(403, 'Faqat admin uchun.')
    next()
  })
  api.get('/users', async (req, res) => {
    const [records, files] = await Promise.all([store.list('users/'), store.list('files/')])
    const users = records.map(({ key, date }) => ({ name: key.slice(8, -5), date, used: 0, count: 0 }))
    const byName = new Map(users.map(user => [user.name, user]))
    let used = 0
    for (const file of files) {
      used += file.size
      const user = byName.get(file.key.split('/')[1].slice(2))
      if (user) { user.used += file.size; user.count++ }
    }
    const page = pageOf(req, users, ['name', 'date', 'used'])
    await Promise.all(page.rows.map(async row => {
      const { limit = null, blocked = false, expiresAt = null, lastLogin = null } = await account(row.name)
      Object.assign(row, { limit, blocked, expiresAt, lastLogin })
    }))
    const usage = users.map(({ name, used }) => ({ name, used }))
    usage.push({ name: 'admin', used: used - usage.reduce((sum, user) => sum + user.used, 0) })
    const leaders = usage.filter(row => row.used).sort((a, b) => b.used - a.used).slice(0, 5)
    res.json({ ...page, temporary, quota, used, leaders, totalUsers: users.length, totalFiles: files.length })
  })
  api.post('/users/settings', async (req, res) => {
    const login = loginName(req.body?.login)
    const { limit, blocked, expiresAt } = req.body || {}
    if (!namePattern.test(login) || login === 'admin' || typeof blocked !== 'boolean' ||
        (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > quota)) ||
        (expiresAt !== null && (!Number.isSafeInteger(expiresAt) || expiresAt < 1 || expiresAt > 253402300799999))) {
      fail(400, 'Login, limit yoki muddat noto‘g‘ri.')
    }
    await serialize(login, async () => {
      const user = await account(login)
      const version = blocked || !enabled(user) || !enabled({ expiresAt }) ? randomUUID() : user.version
      await store.write(userKey(login), { ...user, limit, blocked, expiresAt, version })
    })
    audit(req.login, 'user-settings', { login, limit, blocked, expiresAt })
    res.sendStatus(204)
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
    const user = await hashPassword(password)
    await serialize(login, async () => {
      const previous = reset ? await account(login) : {}
      await store.write(userKey(login), { ...previous, ...user }, !reset)
    })
    audit(req.login, reset ? 'password-reset' : 'create-user', login)
    res.status(reset ? 200 : 201).json({ login })
  })

  const uploads = installUploads(api, store, quota, { account, library, notify })
  api.get('/files', async (req, res) => {
    const prefix = filePrefix(req.login)
    const [all, previous] = await Promise.all([store.list('files/'), req.library || library.read(req.login)])
    const data = await library.purgeExpired(req.login, previous)
    const files = previous === data ? all : await store.list('files/')
    const trash = req.query.trash === '1'
    const used = files.reduce((sum, entry) => sum + entry.size, 0)
    const own = files.filter(({ key }) => key.startsWith(prefix))
    const ownUsed = own.reduce((sum, entry) => sum + entry.size, 0)
    const limit = req.user.limit ?? quota
    const available = Math.max(0, Math.min(quota - used - uploads.reserved(),
      limit - ownUsed - uploads.reserved(null, req.login)))
    const shares = new Map(Object.values(data.links).filter(link => link.expires > Date.now())
      .map(link => [link.id, link.expires]))
    const folders = data.folders.map(folder => ({ ...folder, count: 0 }))
    const byId = new Map(folders.map(folder => [folder.id, folder]))
    let trashCount = 0
    const rows = own.map(({ key, date, size }) => {
      const id = key.slice(prefix.length)
      const folder = byId.get(data.placements[id])
      const until = data.trash?.[id]
      if (until) trashCount++
      else if (folder) folder.count++
      return { id, date, size, until, name: fileName(id), folder: folder?.id || '', shareUntil: shares.get(id) }
    }).filter(row => trash ? row.until : !row.until && (!req.query.folder || row.folder === req.query.folder))
    res.json({ ...pageOf(req, rows, ['name', 'date', 'size']), temporary, quota, available,
      maxFileSize, limit, ownUsed, folders, count: own.length - trashCount, trashCount,
      partSize: store.beginUpload ? partSize : null })
  })

  let uploading = 0
  api.post('/files', async (req, res) => {
    const length = Number(req.get('Content-Length'))
    checkFileSize(length)
    if (length > quota) fail(413, tooLarge)
    const name = req.query.name
    checkName(name)
    if (!req.is(['application/octet-stream', 'application/zip'])) fail(400, 'Faylni ikkilik formatda yuboring.')
    if (uploading >= 3) fail(503, busy)
    uploading++
    let temp
    try {
      temp = await mkdtemp(join(tmpdir(), 'zipbox-'))
      const path = join(temp, 'file')
      const size = await receive(req, path, quota, isZip(name))
      const id = randomUUID() + '.' + Buffer.from(name).toString('base64url')
      await uploads.save(req.login, id, path, size)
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
  installLibrary(api, { store, library, hashPassword, audit })
  api.get('/files/:id/preview', async (req, res) => {
    if (!isZip(fileName(req.params.id))) fail(415, 'Faqat ZIP arxiv tarkibini ko‘rish mumkin.')
    res.json(await previewArchive(await store.archive(req.fileKey), req.query.page))
  })
  api.get('/files/:id', (req, res) => download(store, req.login, req.params.id, res))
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
