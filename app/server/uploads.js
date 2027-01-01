import { randomUUID } from 'node:crypto'
import yauzl from 'yauzl'
import express from 'express'

export const partSize = 16 * 1024 * 1024
const full = 'Omborda bo‘sh joy yetarli emas.'
const fail = (status, message) => { throw Object.assign(Error(message), { status, public: true }) }
const badZip = 'ZIP arxivni o‘qib bo‘lmadi. Faylni tekshiring.'

export function checkName(name) {
  if (typeof name !== 'string' || !/^.+\.zip$/i.test(name) || /[\\/:*?"<>|\p{Cc}]/u.test(name)
      || Buffer.byteLength(name) > 150) fail(400, 'Faqat .zip fayl tanlang. Fayl nomi 150 baytdan oshmasin.')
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

export function installUploads(api, store, quota) {
  const jobs = new Map()
  let pending = Promise.resolve()
  function serialize(work) {
    const task = pending.then(work)
    pending = task.catch(() => {})
    return task
  }

  function reserved(exclude) {
    let total = 0
    for (const job of jobs.values()) {
      if (job !== exclude && !job.finished) total += job.size
    }
    return total
  }

  async function checkSpace(size, exclude) {
    const used = (await store.list('files/')).reduce((sum, f) => sum + f.size, 0)
    if (used + reserved(exclude) + size > quota) fail(507, full)
  }
  const save = (key, path, size) => serialize(async () => {
    await checkSpace(size)
    await store.save(key, path, size)
  })
  if (!store.beginUpload) return { save, reserved }

  function expire(job) {
    clearTimeout(job.timer)
    job.timer = setTimeout(() => jobs.delete(job.token), job.finished ? 5 * 60_000 : 30 * 60_000)
    job.timer.unref()
  }

  api.post('/uploads', async (req, res) => {
    const { size, name } = req.body || {}
    checkName(name)
    if (!Number.isSafeInteger(size) || size < 22) fail(400, badZip)
    if (size > quota) fail(507, full)
    const login = req.login
    const uuid = randomUUID()
    const token = randomUUID()
    const job = { login, token, size, offset: 0, id: uuid + '.' + Buffer.from(name).toString('base64url') }
    await serialize(async () => {
      if ([...jobs.values()].filter(item => !item.finished).length >= 3) fail(503, 'Server band. Keyinroq urinib ko‘ring.')
      await checkSpace(size)
      job.upload = await store.beginUpload(name, login, uuid, size)
      jobs.set(token, job)
      expire(job)
    })
    res.status(201).json({ token, partSize })
  })

  function owned(req) {
    const job = jobs.get(req.params.token)
    if (!job || job.login !== req.login) fail(404, 'Yuklash muddati tugagan. Qayta urinib ko‘ring.')
    return job
  }
  function status(job, res) {
    if (job.error) throw job.error
    if (job.finished) return res.json({ id: job.id, offset: job.size })
    res.json({ offset: job.offset, verifying: !!job.verifying })
  }
  async function finish(job) {
    try {
      await validateArchive(null, job.upload, job.size)
      await serialize(async () => {
        await checkSpace(job.size, job)
        await job.upload.publish()
        job.finished = true
      })
    } catch (e) {
      job.error = e
      await job.upload.discard().catch(() => console.error('ZipBox: failed to remove staged ZIP'))
    } finally {
      job.finished = true
      job.upload = null
      expire(job)
    }
  }

  api.get('/uploads/:token', (req, res) => status(owned(req), res))
  api.delete('/uploads/:token', (req, res) => {
    const job = owned(req)
    if (!job.busy && !job.verifying) {
      clearTimeout(job.timer)
      jobs.delete(job.token)
    }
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
    if (!start && !['504b0304', '504b0506'].includes(req.body.subarray(0, 4).toString('hex'))) fail(400, badZip)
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
