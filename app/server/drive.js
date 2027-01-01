import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { fileType, validFileName } from './fileTypes.js'
import { OAuth2Client } from 'google-auth-library'

const files = 'https://www.googleapis.com/drive/v3/files'
const upload = 'https://www.googleapis.com/upload/drive/v3/files'
const folderType = 'application/vnd.google-apps.folder'
const folderFields = 'id,ownedByMe,shared,trashed,mimeType,appProperties'
const marker = 'alphadev-zipbox-v1'
const invalid = () => { throw Error('Google Drive ma’lumoti noto‘g‘ri.') }
const notFound = () => { throw Object.assign(Error('Topilmadi'), { code: 'ENOENT' }) }
const validId = id => typeof id === 'string' && /^[\w-]+$/.test(id)

function driveRequest({ clientId, clientSecret, refreshToken }) {
  if (![clientId, clientSecret, refreshToken].every(v => typeof v === 'string' && v)) invalid()
  const auth = new OAuth2Client({ clientId, clientSecret })
  auth.setCredentials({ refresh_token: refreshToken })
  return async (url, options = {}) => {
    const target = new URL(url)
    if (target.origin !== 'https://www.googleapis.com' ||
        !/^\/(upload\/)?drive\/v3\/files(\/|$)/.test(target.pathname)) invalid()
    const { token } = await auth.getAccessToken()
    const res = await fetch(target, {
      redirect: 'manual', signal: AbortSignal.timeout(options.method === 'PUT' ? 300_000 : 90_000), ...options,
      headers: { ...options.headers, Authorization: 'Bearer ' + token },
    })
    if (res.status === 308 && options.method === 'PUT' && options.headers['Content-Range']) return res
    if (!res.ok) {
      const reason = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason
      if (reason === 'storageQuotaExceeded') {
        throw Object.assign(Error('Google Drive’da bo‘sh joy qolmadi.'), { public: true, status: 507 })
      }
      throw Object.assign(Error('Google Drive so‘rovi bajarilmadi.'), { code: 'DRIVE_' + res.status })
    }
    return res
  }
}

function checkFolder(folder) {
  if (!validId(folder.id) || folder.mimeType !== folderType || !folder.ownedByMe ||
      folder.shared || folder.trashed || folder.appProperties?.zipbox !== marker) {
    throw Error('ZipBox uchun shaxsiy Google Drive papkasi kerak.')
  }
}

const json = body => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

// Only the local OAuth setup can create a new folder. Never silently switch folders on restart.
export async function createDriveFolder(config) {
  const request = driveRequest(config)
  const folder = await (await request(files + '?fields=' + folderFields, {
    method: 'POST', ...json({ name: 'ZipBox - alphadev.uz', mimeType: folderType, appProperties: { zipbox: marker } }),
  })).json()
  checkFolder(folder)
  return folder.id
}

export async function connectDrive(config, sessions) {
  return driveStore(config.folderId, sessions, driveRequest(config))
}

// Drive names need not be unique. Match by app-private metadata and parent, never by display name.
export async function driveStore(folderId, sessions, request) {
  if (!validId(folderId)) invalid()
  async function verifyFolder() {
    const folder = await (await request(files + '/' + folderId + '?fields=' + folderFields)).json()
    checkFolder(folder)
    if (folder.id !== folderId) invalid()
  }
  await verifyFolder()

  async function find(kind, login, uuid) {
    const props = { kind }
    if (login) props.login = login
    if (uuid) props.uuid = uuid
    const clauses = ["'" + folderId + "' in parents", 'trashed = false']
    for (const [key, value] of Object.entries(props)) {
      if (!/^[\w.-]+$/.test(value)) invalid()
      clauses.push("appProperties has { key='" + key + "' and value='" + value + "' }")
    }
    const query = new URLSearchParams({
      q: clauses.join(' and '), spaces: 'drive', pageSize: '1000',
      fields: 'nextPageToken,incompleteSearch,files(id,name,appProperties,modifiedTime,size,shared,ownedByMe)',
    })
    const rows = []
    for (;;) {
      const page = await (await request(files + '?' + query)).json()
      if (page.incompleteSearch || !Array.isArray(page.files)) invalid()
      for (const file of page.files) {
        const p = file.appProperties
        if (!validId(file.id) || file.shared || !file.ownedByMe ||
            Object.entries(props).some(([k, v]) => p?.[k] !== v) ||
            !/^[a-z0-9_][a-z0-9_.-]{2,31}$/.test(p.login)) invalid()
        let key = 'users/u-' + p.login + '.json'
        if (kind === 'library') key = 'library/u-' + p.login + '.json'
        // Keep the original Drive metadata kind for all user files, including pre-existing ZIPs.
        if (kind === 'zip') {
          if (!/^[a-f0-9-]{36}$/.test(p.uuid) || !validFileName(file.name)) invalid()
          key = 'files/u-' + p.login + '/' + p.uuid + '.' + Buffer.from(file.name).toString('base64url')
        }
        if (!Number.isSafeInteger(Number(file.size)) || Number(file.size) < 0) invalid()
        rows.push({ id: file.id, date: new Date(file.modifiedTime), key, size: Number(file.size) })
      }
      if (!page.nextPageToken) return rows
      query.set('pageToken', page.nextPageToken)
    }
  }

  async function lookup(key) {
    const user = /^users\/u-([\w.-]+)\.json$/.exec(key)
    const zip = /^files\/u-([\w.-]+)\/([a-f0-9-]{36})\.[\w-]+$/.exec(key)
    const library = /^library\/u-([\w.-]+)\.json$/.exec(key)
    if (library) {
      const records = await find('library', library[1])
      if (records.length > 1) invalid()
      return records[0] || null
    }
    if (!user && !zip) invalid()
    const rows = user ? await find('user', user[1]) : await find('zip', zip[1], zip[2])
    if (rows.length > 1) invalid()
    return rows[0]?.key === key ? rows[0] : null
  }

  async function initiate(name, appProperties, mimeType, size) {
    await verifyFolder()
    const init = await request(upload + '?uploadType=resumable&fields=id,size', {
      method: 'POST', body: JSON.stringify({ name, parents: [folderId], appProperties, mimeType }),
      headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size) },
    })
    const location = init.headers.get('location')
    if (!location) invalid()
    return location
  }

  async function create(name, appProperties, mimeType, body, size) {
    const location = await initiate(name, appProperties, mimeType, size)
    const res = await request(location, {
      method: 'PUT', duplex: 'half', body: size ? body() : undefined,
      headers: { 'Content-Type': mimeType, 'Content-Length': String(size) },
    })
    const result = await res.json()
    if (!validId(result.id) || Number(result.size) !== size) invalid()
  }

  async function readRange(id, start, end) {
    const res = await request(files + '/' + id + '?alt=media', {
      headers: { Range: 'bytes=' + start + '-' + (end - 1) },
    })
    if (res.status !== 206 || Number(res.headers.get('content-length')) !== end - start) {
      await res.body?.cancel()
      invalid()
    }
    return Buffer.from(await res.arrayBuffer())
  }

  // Keep the resumable URL on the server. Only validated uploads become visible to users.
  async function beginUpload(name, login, uuid, size, savedLocation) {
    const location = savedLocation || await initiate(name, { kind: 'pending', login, uuid }, fileType(name), size)
    let id
    async function send(start, data) {
      const range = data ? start + '-' + (start + data.length - 1) : '*'
      const response = await request(location, {
        method: 'PUT', body: data, headers: { 'Content-Type': fileType(name),
          'Content-Length': String(data?.length || 0), 'Content-Range': 'bytes ' + range + '/' + size },
      })
      if (response.status === 308) {
        const received = response.headers.get('range')
        if (!received) return 0
        if (!/^bytes=0-\d+$/.test(received)) invalid()
        const next = Number(received.slice(8)) + 1
        if (next >= size) invalid()
        return next
      }
      const result = await response.json()
      if (!validId(result.id) || Number(result.size) !== size) invalid()
      id = result.id
      return size
    }
    return {
      // The session URL stays inside the private storage adapter and owner library.
      location,
      probe: () => send(0),
      async append(start, data) {
        try { return await send(start, data) } catch (e) {
          if (e.public || /^DRIVE_4(?!29)/.test(e.code)) throw e
          // A lost response can mean Drive already stored the entire chunk.
          return send(0)
        }
      },
      range: (start, end) => readRange(id, start, end),
      async publish() {
        const res = await request(files + '/' + id + '?fields=id', {
          method: 'PATCH', ...json({ appProperties: { kind: 'zip', login, uuid } }),
        })
        if ((await res.json()).id !== id) invalid()
      },
      async discard() {
        if (id) await request(files + '/' + id, { method: 'DELETE' })
      },
    }
  }

  // Serialize account creation on the single Render instance. Drive accepts duplicate file names.
  let pending = Promise.resolve()
  return {
    beginUpload,
    read: async key => {
      if (key.startsWith('sessions/')) return sessions.read(key)
      const entry = await lookup(key)
      if (!entry) notFound()
      if (entry.size > (key.startsWith('library/') ? 8_000_000 : 4096)) invalid()
      return (await request(files + '/' + entry.id + '?alt=media')).json()
    },
    write(key, value, createOnly = false) {
      if (key.startsWith('sessions/')) return sessions.write(key, value, createOnly)
      const work = pending.then(async () => {
        const existing = await lookup(key)
        if (existing) {
          if (createOnly) throw Object.assign(Error('Band'), { code: 'EEXIST' })
          const updated = await request(upload + '/' + existing.id + '?uploadType=media', { method: 'PATCH', ...json(value) })
          if ((await updated.json()).id !== existing.id) invalid()
          return
        }
        const library = key.startsWith('library/')
        if (!createOnly && !library) notFound()
        const login = key.slice(library ? 10 : 8, -5)
        const data = Buffer.from(JSON.stringify(value))
        await create(login + (library ? '.library.json' : '.json'), { kind: library ? 'library' : 'user', login }, 'application/json', () => data, data.length)
      })
      pending = work.catch(() => {})
      return work
    },
    list(prefix) {
      if (prefix === 'library/') return find('library')
      if (prefix === 'users/') return find('user')
      if (prefix === 'files/') return find('zip')
      const match = /^files\/u-([\w.-]+)\/$/.exec(prefix)
      if (!match) invalid()
      return find('zip', match[1])
    },
    save(key, path, size) {
      const [, owner, id] = key.split('/')
      const name = Buffer.from(id.slice(37), 'base64url').toString()
      return create(name, { kind: 'zip', login: owner.slice(2), uuid: id.slice(0, 36) },
        fileType(name), () => createReadStream(path), size)
    },
    async archive(key) {
      const entry = await lookup(key)
      if (!entry) notFound()
      return { size: entry.size, range: (start, end) => readRange(entry.id, start, end) }
    },
    async open(key) {
      const entry = await lookup(key)
      if (!entry) notFound()
      // Bound the time to first response, not the lifetime of a multi-GB download.
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 90_000)
      const res = await request(files + '/' + entry.id + '?alt=media', { signal: controller.signal })
        .finally(() => clearTimeout(timer))
      return { body: Readable.fromWeb(res.body), size: entry.size }
    },
    async remove(key) {
      if (key.startsWith('sessions/')) return sessions.remove(key)
      const entry = await lookup(key)
      if (entry) await request(files + '/' + entry.id, { method: 'DELETE' })
    },
  }
}
