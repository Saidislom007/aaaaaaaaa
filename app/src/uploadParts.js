import { request } from './api'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export function waitForNetwork(signal) {
  signal.throwIfAborted()
  if (navigator.onLine) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const online = () => {
      signal.removeEventListener('abort', aborted)
      resolve()
    }
    const aborted = () => {
      window.removeEventListener('online', online)
      reject(signal.reason)
    }
    signal.addEventListener('abort', aborted, { once: true })
    window.addEventListener('online', online, { once: true })
  })
}

function sendPart(path, offset, blob, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/' + path + '?offset=' + offset)
    xhr.timeout = 600_000
    xhr.responseType = 'json'
    xhr.setRequestHeader('X-ZipBox', '1')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => progress(offset + e.loaded)
    const retry = () => resolve(null)
    xhr.onerror = retry
    xhr.ontimeout = retry
    xhr.onload = () => {
      if (xhr.status === 401) window.dispatchEvent(new Event('signed-out'))
      if (xhr.status >= 500 || xhr.status === 409 || xhr.status === 404) return retry()
      if (xhr.status !== 200) return reject(Object.assign(Error(xhr.response?.error || 'Bo‘lak yuklanmadi.'), { status: xhr.status }))
      resolve(Number.isSafeInteger(xhr.response?.offset) ? xhr.response : null)
    }
    xhr.send(blob)
  })
}

const active = new Map()
const storageKey = (login, file) => JSON.stringify(['zipbox-upload', login, file.name, file.size, file.lastModified])
function save(key, token) {
  if (token) active.set(key, token)
  else active.delete(key)
  try {
    if (token) localStorage.setItem(key, token)
    else localStorage.removeItem(key)
  } catch { /* Private browsing can disable persistent storage. */ }
}
function lookup(key) {
  try { return active.get(key) || localStorage.getItem(key) } catch { return active.get(key) }
}

export async function cancelUpload(login, file) {
  const key = storageKey(login, file)
  const token = lookup(key)
  if (token) {
    try { await request('uploads/' + token, { method: 'DELETE' }) }
    catch (e) { if (e.status !== 404) throw e }
    save(key, null)
  }
}

export async function uploadParts(file, onProgress, login, signal) {
  const key = storageKey(login, file)
  const saved = lookup(key)
  const body = { name: file.name, size: file.size }
  let job
  if (saved) {
    try { job = await request('uploads/restore', { method: 'POST', body: { ...body, token: saved } }) }
    catch (e) {
      if (e.status !== 404 && e.status !== 400) throw e
      save(key, null)
      if (e.status === 400) throw e
    }
  }
  if (!job) {
    job = await request('uploads', { method: 'POST', body })
    save(key, job.token)
  }
  const path = 'uploads/' + job.token
  let offset = job.offset || 0
  onProgress(offset, true)
  let retries = 0
  while (!job.id) {
    // A pause finishes the current part so the Drive offset is unambiguous.
    if (offset < file.size) await waitForNetwork(signal)
    try {
      if (offset < file.size) {
        const part = file.slice(offset, offset + job.partSize)
        const result = await sendPart(path, offset, part, onProgress)
        if (!result || result.offset <= offset) throw Error('Bo‘lak saqlanmadi.')
        job = { ...job, ...result }
      } else {
        await pause(1800)
        job = { ...job, ...await request(path) }
        if (!job.id && !job.verifying) throw Error('Faylni tekshirish yakunlanmadi.')
      }
      retries = 0
    } catch (error) {
      if (error.status === 400) await cancelUpload(login, file).catch(() => save(key, null))
      if ((error.status && error.status < 500) || ++retries > 4) throw error
      if (offset < file.size && !navigator.onLine) {
        await waitForNetwork(signal)
        retries = 0
      }
      await pause(1500 * retries)
      try { job = { ...job, ...await request(path) } }
      catch (e) {
        if (e.status === 404) {
          job = await request('uploads/restore', { method: 'POST', body: { ...body, token: job.token } })
          offset = job.offset
          onProgress(offset, true)
          continue
        }
        if (e.status && e.status < 500) throw e
        continue
      }
    }
    offset = job.offset
    onProgress(offset)
  }
  save(key, null)
  return job
}
