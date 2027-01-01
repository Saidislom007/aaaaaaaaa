import { randomUUID } from 'node:crypto'
import { isZip, validFileName } from './fileTypes.js'
import yauzl from 'yauzl'
import express from 'express'
import { enabled, fileName, filePrefix, fail } from './library.js'

export const maxFileSize = 300_000_000

export function checkFileSize(size) {
  if (size > maxFileSize) fail(413, 'Bitta fayl hajmi 300 MB dan oshmasligi kerak.')
}

export const partSize = 16 * 1024 * 1024
const full = 'Omborda bo‘sh joy yetarli emas.'

const badZip = 'ZIP arxivni o‘qib bo‘lmadi. Faylni tekshiring.'

export function checkName(name) {
  if (!validFileName(name)) fail(400, 'Fayl nomi noto‘g‘ri yoki 150 baytdan uzun. Papkani ZIP yoki RAR qilib yuklang.')
}

// yauzl reads the central directory and local headers, without extracting any contents.
// Cache a few ranges so adjacent entries don't require separate requests to Drive.
class DriveReader extends yauzl.RandomAccessReader {
  constructor(upload, size) {
    super()
    this.upload = upload
    this.size = size
    this.cache = []
  }
  async bytes(start, length) {
    const end = start + length
    if (start < 0 || end > this.size) throw Error(badZip)
    let block = this.cache.find(b => start >= b.start && end <= b.end)
    if (!block) {
      const until = Math.min(this.size, Math.max(end, start + 1024 * 1024))
      const data = await this.upload.range(start, until)
      if (data.length !== until - start) throw Error(badZip)
      block = { start, end: until, data }
      this.cache.unshift(block)
      if (this.cache.length > 5) this.cache.pop()
    }
    return block.data.subarray(start - block.start, end - block.start)
  }
  read(target, offset, length, position, callback) {
    this.bytes(position, length).then(
      data => callback(null, data.copy(target, offset)),
      callback,
    )
  }
}

// Read directory metadata only. Never decompress a member or use its name as a local path.
export async function previewArchive(source, page) {
  const perPage = 50
  const entries = []
  let zip
  try {
    zip = source.path ? await yauzl.openPromise(source.path)
      : await yauzl.fromRandomAccessReaderPromise(new DriveReader(source, source.size), source.size)
    const total = zip.entryCount
    const pages = Math.max(1, Math.ceil(total / perPage))
    page = Math.min(pages, Math.max(1, parseInt(page, 10) || 1))
    let index = 0
    let work = 0
    for await (const entry of zip.eachEntry()) {
      work += 46 + entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength
      if (work > 32 * 1024 * 1024 || index > 100000) fail(413, 'Arxiv katalogi ko‘rish uchun juda katta.')
      if (index++ < (page - 1) * perPage) continue
      entries.push({ name: entry.fileName.slice(0, 1024), folder: entry.fileName.endsWith('/'),
        size: entry.uncompressedSize, encrypted: entry.isEncrypted() })
      if (entries.length === perPage) break
    }
    return { entries, total, page, pages }
  } catch (error) {
    if (error.public || error.code === 'ENOENT' || error.code?.startsWith?.('DRIVE_')) throw error
    fail(400, badZip)
  } finally { zip?.close() }
}

export async function validateArchive(path, upload, size) {
  let zip
  try {
    zip = upload ? await yauzl.fromRandomAccessReaderPromise(new DriveReader(upload, size), size)
      : await yauzl.openPromise(path)
    for await (const entry of zip.eachEntry()) {
      await zip.readLocalFileHeaderPromise(entry, { minimal: true })
    }
  } catch (e) {
    if (e.code?.startsWith?.('DRIVE_')) throw e
    fail(400, badZip)
  } finally {
    zip?.close()
  }
}

export function installUploads(api, store, quota, { account, library, notify }) {
  const jobs = new Map()
  let pending = Promise.resolve()
  function serialize(work) {
    const task = pending.then(work)
    pending = task.catch(() => {})
    return task
  }

  function reserved(exclude, login) {
    let total = 0
    for (const job of jobs.values()) {
      if (job !== exclude && !job.finished && (!login || job.login === login)) total += job.size
    }
    return total
  }

  async function checkSpace(size, login, exclude) {
    const [files, user] = await Promise.all([store.list('files/'), account(login)])
    if (!enabled(user)) fail(403, 'Hisob faol emas.')
    const used = files.reduce((sum, f) => sum + f.size, 0)
    if (used + reserved(exclude) + size > quota) fail(507, full)
    const own = files.filter(f => f.key.startsWith(filePrefix(login))).reduce((sum, f) => sum + f.size, 0)
    if (user.limit && own + reserved(exclude, login) + size > user.limit) fail(507, 'Shaxsiy limitda joy yetarli emas.')
    return { own, limit: user.limit, used, quota }
  }
  const save = (login, id, path, size) => serialize(async () => {
    const usage = await checkSpace(size, login)
    await store.save(filePrefix(login) + id, path, size)
    notify.uploaded(login, size, usage)
  })
  if (!store.beginUpload) return { save, reserved }

  function expire(job) {
    clearTimeout(job.timer)
    job.timer = setTimeout(() => jobs.delete(job.token), job.finished ? 5 * 60_000 : 30 * 60_000)
    job.timer.unref()
  }

  const expired = () => fail(404, 'Yuklash muddati tugagan.')
  const forget = job => library.update(job.login, data => { delete data.transfers[job.token] })

  api.post(['/uploads', '/uploads/restore'], async (req, res) => {
    const { size, name } = req.body || {}
    checkName(name)
    if (!Number.isSafeInteger(size) || size < 1) fail(400, 'Fayl hajmi noto‘g‘ri.')
    if (isZip(name) && size < 22) fail(400, badZip)
    checkFileSize(size)
    if (size > quota) fail(507, full)
    const login = req.login
    const restore = req.path === '/uploads/restore'
    const token = restore ? req.body.token : randomUUID()
    if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token)) expired()
    await serialize(async () => {
      const existing = jobs.get(token)
      const saved = existing || (restore && (await library.read(login)).transfers[token])
      if (restore && (!saved || (existing && existing.login !== login) || saved.size !== size ||
          fileName(saved.id) !== name || (!existing && saved.expires <= Date.now()))) expired()
      if (existing) return status(existing, res, { token, partSize })
      if ([...jobs.values()].filter(item => !item.finished).length >= 3) fail(503, 'Server band. Keyinroq urinib ko‘ring.')
      const id = saved?.id || randomUUID() + '.' + Buffer.from(name).toString('base64url')
      await checkSpace(size, login)
      const upload = await store.beginUpload(name, login, id.slice(0, 36), size, saved?.location)
      const job = { login, token, size, offset: 0, id, upload }
      if (restore) {
        try { job.offset = await upload.probe() } catch (e) {
          if (['DRIVE_404', 'DRIVE_410'].includes(e.code)) { await forget(job); expired() }
          throw e
        }
      } else {
        await library.update(login, data => {
          data.transfers[token] = { id, size, location: upload.location, expires: Date.now() + 86400_000 }
        })
      }
      jobs.set(token, job)
      if (job.offset === size) {
        job.verifying = true
        void finish(job)
      } else expire(job)
      res.status(restore ? 200 : 201).json({ token, partSize, offset: job.offset })
    })
  })

  function owned(req) {
    const job = jobs.get(req.params.token)
    if (!job || job.login !== req.login) fail(404, 'Yuklash muddati tugagan. Qayta urinib ko‘ring.')
    return job
  }
  function status(job, res, extra) {
    if (job.error) throw job.error
    if (job.finished) return res.json({ ...extra, id: job.id, offset: job.size })
    res.json({ ...extra, offset: job.offset, verifying: !!job.verifying })
  }
  async function finish(job) {
    try {
      if (isZip(fileName(job.id))) await validateArchive(null, job.upload, job.size)
      await serialize(async () => {
        const usage = await checkSpace(job.size, job.login, job)
        await job.upload.publish()
        notify.uploaded(job.login, job.size, usage)
        job.finished = true
      })
    } catch (e) {
      job.error = e
      await job.upload.discard().catch(() => console.error('ZipBox: failed to remove staged file'))
    } finally {
      job.finished = true
      await forget(job).catch(() => console.error("ZipBox: stale upload record"))
      job.upload = null
      expire(job)
    }
  }

  api.get('/uploads/:token', (req, res) => status(owned(req), res))
  api.delete('/uploads/:token', async (req, res) => {
    await serialize(async () => {
      const token = req.params.token
      const job = jobs.get(token)
      if (!job) {
        if (!Object.hasOwn((await library.read(req.login)).transfers, token)) expired()
        await forget({ login: req.login, token })
        return
      }
      if (job.login !== req.login) expired()
      if (job.busy || (job.verifying && !job.finished)) fail(409, 'Bo‘lak saqlanmoqda. Biroz kuting.')
      clearTimeout(job.timer)
      jobs.delete(token)
      if (!job.finished) await forget(job)
    })
    res.sendStatus(204)
  })
  api.post('/uploads/:token', (req, res, next) => {
    const job = owned(req)
    if (job.finished || job.verifying) return status(job, res)
    if (job.busy || Number(req.query.offset) !== job.offset) return res.status(409).json({ offset: job.offset })
    if (!req.is('application/octet-stream')) fail(400, 'Bo‘lak formati noto‘g‘ri.')
    next()
  }, express.raw({ type: 'application/octet-stream', limit: partSize, inflate: false }), async (req, res) => {
    const job = owned(req)
    const start = Number(req.query.offset)
    if (job.busy || start !== job.offset || job.finished || job.verifying) return res.status(409).json({ offset: job.offset })
    if (req.body?.length !== Math.min(partSize, job.size - start)) fail(400, 'Bo‘lak hajmi noto‘g‘ri.')
    if (!start && isZip(fileName(job.id)) && !['504b0304', '504b0506'].includes(req.body.subarray(0, 4).toString('hex'))) fail(400, badZip)
    job.busy = true
    clearTimeout(job.timer)
    try {
      const next = await job.upload.append(start, req.body)
      if (next <= start || next > start + req.body.length) fail(503, 'Bo‘lak saqlanmadi.')
      job.offset = next
      if (next === job.size) {
        job.verifying = true
        void finish(job)
      }
      status(job, res)
    } finally {
      job.busy = false
      if (!job.verifying) expire(job)
    }
  })
  return { save, reserved }
}
