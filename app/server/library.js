import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import { pipeline } from 'node:stream/promises'
import { missing } from './storage.js'

export const filePrefix = login => 'files/u-' + login + '/'
export const fileName = id => Buffer.from(id.slice(37), 'base64url').toString()
export const fail = (status, message) => { throw Object.assign(Error(message), { status, public: true }) }
export const enabled = user => !user.blocked && (!user.expiresAt || user.expiresAt > Date.now())
const digest = token => createHash('sha256').update(token).digest('hex')
const invalidLink = () => fail(403, 'Havola yoki parol noto‘g‘ri, yoxud havola muddati tugagan.')
const key = login => 'library/u-' + login + '.json'

export function serializedByKey() {
  const queue = new Map()
  return (key, fn) => {
    const task = (queue.get(key) || Promise.resolve()).then(fn)
    const done = task.catch(() => {}).finally(() => {
      if (queue.get(key) === done) queue.delete(key)
    })
    queue.set(key, done)
    return task
  }
}

export function libraryFor(store) {
  const serialize = serializedByKey()
  async function read(login) {
    try { return await store.read(key(login)) } catch (e) {
      if (!missing(e)) throw e
      return { folders: [], placements: {}, links: {}, transfers: {} }
    }
  }
  function update(login, fn) {
    return serialize(login, async () => {
      const data = await read(login)
      for (const [id, link] of Object.entries(data.links)) if (link.expires <= Date.now()) delete data.links[id]
      for (const [id, job] of Object.entries(data.transfers)) if (job.expires <= Date.now()) delete data.transfers[id]
      for (const [id, expires] of Object.entries(data.sessions || {})) if (expires <= Date.now()) delete data.sessions[id]
      const result = await fn(data)
      if (Buffer.byteLength(JSON.stringify(data)) > 8_000_000) fail(507, 'Kutubxona to‘ldi.')
      await store.write(key(login), data)
      return result
    })
  }
  return { read, update }
}

export async function download(store, login, id, res) {
  const { body, size } = await store.open(filePrefix(login) + id)
  res.attachment(fileName(id)).type('application/zip').set('Content-Length', String(size))
  await pipeline(body, res)
}

// Login-independent endpoints. Passwords are POSTed, never included in the shared URL.
export function installDownloads(api, { store, library, account, compare }) {
  const tickets = new Map()
  const limit = rateLimit({ windowMs: 15 * 60_000, limit: 20, skipSuccessfulRequests: true,
    message: { error: 'Urinishlar ko‘payib ketdi. 15 daqiqadan so‘ng qayta urining.' } })
  async function current(login, hash) {
    const link = (await library.read(login)).links[hash]
    if (!link || link.expires <= Date.now() || !enabled(await account(login))) invalidLink()
    return link
  }
  api.post('/shared', limit, async (req, res) => {
    const { login, token, password } = req.body || {}
    if (typeof login !== 'string' || !/^[a-z0-9_][a-z0-9_.-]{2,31}$/.test(login) ||
        typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) ||
        typeof password !== 'string' || password.length > 256) invalidLink()
    const hash = digest(token)
    const link = await current(login, hash)
    if (!await compare(password, link.secret)) invalidLink()
    const ticket = randomBytes(32).toString('hex')
    tickets.set(ticket, { login, hash })
    setTimeout(() => tickets.delete(ticket), 120_000).unref()
    res.json({ ticket, name: fileName(link.id) })
  })
  api.get('/download/:ticket', async (req, res) => {
    const grant = tickets.get(req.params.ticket)
    if (!grant) invalidLink()
    tickets.delete(req.params.ticket)
    const link = await current(grant.login, grant.hash)
    await download(store, grant.login, link.id, res)
  })
}

export function installLibrary(api, { store, library, hashPassword }) {
  async function checkOwner(req) {
    const files = await store.list(filePrefix(req.login))
    if (!files.some(f => f.key === req.fileKey)) fail(404, 'Fayl topilmadi.')
  }
  api.post('/folders', async (req, res) => {
    const { id, name } = req.body || {}
    if (typeof name !== 'string' || !name.trim() || name.length > 64 || /[\\/\p{Cc}]/u.test(name)) {
      fail(400, 'Papka nomi 1–64 belgidan iborat bo‘lsin.')
    }
    const folder = await library.update(req.login, data => {
      const existing = data.folders.find(f => f.id === id)
      if (id && !existing) fail(404, 'Papka topilmadi.')
      if (data.folders.some(f => f.id !== id && f.name.toLowerCase() === name.trim().toLowerCase())) {
        fail(409, 'Bu nomdagi papka mavjud.')
      }
      const folder = existing || { id: randomUUID() }
      folder.name = name.trim()
      if (!existing) data.folders.push(folder)
      return folder
    })
    res.json(folder)
  })
  api.delete('/folders/:folder', async (req, res) => {
    await library.update(req.login, data => {
      data.folders = data.folders.filter(f => f.id !== req.params.folder)
      for (const [id, folder] of Object.entries(data.placements)) {
        if (folder === req.params.folder) delete data.placements[id]
      }
    })
    res.sendStatus(204)
  })
  api.post('/files/:id/move', async (req, res) => {
    await checkOwner(req)
    await library.update(req.login, data => {
      const folder = req.body?.folder
      if (folder === '') delete data.placements[req.params.id]
      else if (data.folders.some(f => f.id === folder)) data.placements[req.params.id] = folder
      else fail(404, 'Papka topilmadi.')
    })
    res.sendStatus(204)
  })
  api.post('/files/:id/share', async (req, res) => {
    const { password, hours } = req.body || {}
    if (![1, 24, 168].includes(hours) || typeof password !== 'string' ||
        password.trim().length < 8 || password.length > 256) fail(400, 'Muddat va kamida 8 belgili parol kiriting.')
    await checkOwner(req)
    const token = randomBytes(32).toString('hex')
    const secret = await hashPassword(password)
    const expires = Date.now() + hours * 3600_000
    await library.update(req.login, data => {
      removeLinks(data, req.params.id)
      data.links[digest(token)] = { id: req.params.id, expires, secret }
    })
    res.status(201).json({ token, login: req.login, expires })
  })
  api.delete('/files/:id/share', async (req, res) => {
    await library.update(req.login, data => removeLinks(data, req.params.id))
    res.sendStatus(204)
  })
}

export function removeLinks(data, id) {
  for (const [hash, link] of Object.entries(data.links)) if (link.id === id) delete data.links[hash]
}
