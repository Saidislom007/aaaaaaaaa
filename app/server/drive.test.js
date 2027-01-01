import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createApp } from './api.js'
import { diskStore } from './storage.js'
import { driveStore } from './drive.js'

function fakeDrive() {
  const entries = new Map()
  const uploads = new Map()
  const folder = { id: 'folder', ownedByMe: true, shared: false, trashed: false,
    appProperties: { zipbox: 'alphadev-zipbox-v1' }, mimeType: 'application/vnd.google-apps.folder' }
  async function request(url, { method = 'GET', body, headers } = {}) {
    const { pathname, searchParams } = new URL(url)
    const id = pathname.split('/').at(-1)
    if (id === folder.id) return Response.json(folder)
    if (searchParams.has('q')) {
      const query = searchParams.get('q')
      assert.match(query, /'folder' in parents and trashed = false/)
      const props = [...query.matchAll(/key='(\w+)' and value='([^']+)'/g)]
      assert.ok(props.length)
      const matches = [...entries.values()].filter(({ file }) =>
        props.every(([, key, value]) => file.appProperties[key] === value))
      const start = Number(searchParams.get('pageToken') || 0)
      return Response.json({
        files: matches.slice(start, start + 1).map(e => e.file),
        nextPageToken: start + 1 < matches.length ? String(start + 1) : undefined,
      })
    }
    if (method === 'POST') {
      assert.equal(searchParams.get('uploadType'), 'resumable')
      const file = JSON.parse(body)
      assert.deepEqual(file.parents, ['folder'])
      const uploadId = randomUUID()
      uploads.set(uploadId, { ...file, id: uploadId, size: headers['X-Upload-Content-Length'],
        ownedByMe: true, shared: false, modifiedTime: new Date().toISOString() })
      return new Response(null, { headers: { location: 'https://www.googleapis.com/upload/drive/v3/files/' + uploadId } })
    }
    if (method === 'PUT') {
      const file = uploads.get(id)
      const part = Buffer.from(await new Response(body).arrayBuffer())
      const data = Buffer.concat([file.bytes || Buffer.alloc(0), part])
      if (data.length < Number(file.size)) {
        file.bytes = data
        return new Response(null, { status: 308, headers: { Range: 'bytes=0-' + (data.length - 1) } })
      }
      delete file.bytes
      assert.equal(String(data.length), file.size)
      uploads.delete(id)
      entries.set(id, { data, file })
      return Response.json(file)
    }
    const entry = entries.get(id)
    assert.ok(entry)
    if (method === 'PATCH') {
      if (!searchParams.has('uploadType')) {
        Object.assign(entry.file, JSON.parse(body))
        return Response.json(entry.file)
      }
      assert.equal(searchParams.get('uploadType'), 'media')
      entry.data = Buffer.from(body)
      return Response.json(entry.file)
    }
    if (method === 'DELETE') {
      entries.delete(id)
      return new Response(null, { status: 204 })
    }
    assert.equal(searchParams.get('alt'), 'media')
    if (headers?.Range) {
      const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range)
      const data = entry.data.subarray(+start, +end + 1)
      return new Response(data, { status: 206, headers: { 'content-length': String(data.length) } })
    }
    return new Response(entry.data)
  }
  return { request, entries, folder }
}

async function start(t, drive, adminPassword) {
  const root = await mkdtemp(join(tmpdir(), 'zipbox-drive-'))
  const store = await driveStore('folder', diskStore(root), drive.request)
  const server = (await createApp({ store, adminPassword })).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await rm(root, { recursive: true, force: true })
  })
  const api = (path, cookie = '', body, method = body ? 'POST' : 'GET') => {
    const zip = Buffer.isBuffer(body)
    const binary = path.startsWith('uploads/') || !path.endsWith('.zip') ? 'application/octet-stream' : 'application/zip'
    return fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method, headers: { cookie, 'X-ZipBox': '1', 'Content-Type': zip ? binary : 'application/json' },
      body: zip ? body : JSON.stringify(body),
    })
  }
  const login = async user => {
    const res = await api('login', '', user)
    assert.equal(res.status, 200)
    return res.headers.get('set-cookie').split(';')[0]
  }
  return { api, login, admin: await login({ login: 'admin', password: adminPassword }), server }
}

test('Drive adapter preserves accounts and ZIPs after a cold start, not session cookies', async t => {
  const drive = fakeDrive()
  const password = randomUUID()
  const user = { login: 'sarvar', password: randomUUID() }
  const first = await start(t, drive, password)
  const creates = await Promise.all([1, 2].map(() => first.api('users', first.admin, user)))
  assert.deepEqual(creates.map(r => r.status).sort(), [201, 409])
  assert.equal(drive.entries.size, 1)
  assert.ok(![...drive.entries.values()][0].data.toString().includes(user.password))
  const cookie = await first.login(user)
  const zip = Buffer.from('504b0506' + '00'.repeat(18), 'hex')
  for (const name of ['test.zip', 'Arxiv №2.zip']) {
    assert.equal((await first.api('files?name=' + encodeURIComponent(name), cookie, zip)).status, 201)
  }
  first.server.close()
  const { api, login, admin } = await start(t, drive, password)
  assert.equal((await api('files', cookie)).status, 401)
  const fresh = await login(user)
  const { rows, temporary } = await (await api('files', fresh)).json()
  assert.equal(temporary, false)
  assert.deepEqual(rows.map(f => f.name).sort(), ['Arxiv №2.zip', 'test.zip'])
  const path = 'files/' + rows[0].id
  assert.equal((await api(path, admin)).status, 404)
  assert.equal((await api(path, admin, undefined, 'DELETE')).status, 204)
  assert.deepEqual(Buffer.from(await (await api(path, fresh)).arrayBuffer()), zip)
  assert.equal((await api(path, fresh, undefined, 'DELETE')).status, 204)
  assert.equal((await api(path, fresh)).status, 404)
  const reset = { ...user, reset: true, password: randomUUID() }
  assert.equal((await api('users', admin, reset)).status, 200)
  assert.equal((await api('files', fresh)).status, 401)
  assert.equal((await api('login', '', user)).status, 401)
  assert.equal((await (await api('files', await login(reset))).json()).rows.length, 1)
})

test('Drive chunks reserve shared space, enforce ownership, validate and publish only whole ZIPs', async t => {
  const drive = fakeDrive()
  const password = randomUUID()
  let { api, admin, login, server } = await start(t, drive, password)
  const account = { login: 'other', password: randomUUID() }
  await api('users', admin, account)
  let other = await login(account)
  const { quota, partSize } = await (await api('files', admin)).json()
  assert.equal(quota, 10_000_000_000)
  const begin = size => api('uploads', admin, { name: 'large.zip', size })
  const max = 300_000_000
  const boundary = await begin(max)
  assert.equal(boundary.status, 201)
  const { token } = await boundary.json()
  assert.equal((await api('uploads/' + token, other)).status, 404)
  assert.equal((await begin(max + 1)).status, 413)
  assert.equal((await api('uploads/restore', admin, { token, name: 'large.zip', size: max + 1 })).status, 413)
  assert.equal((await (await api('files', other)).json()).available, quota - max)
  await api('uploads/' + token, admin, undefined, 'DELETE')
  assert.equal((await (await api('files', admin)).json()).available, quota)
  // One stored member with its directory in the next part.
  const zip = Buffer.alloc(partSize + 100)
  zip.writeUInt32LE(0x04034b50)
  zip.writeUInt16LE(20, 4)
  zip.writeUInt32LE(crc32(zip.subarray(31, partSize + 31)), 14)
  zip.writeUInt32LE(partSize, 18)
  zip.writeUInt32LE(partSize, 22)
  zip.writeUInt16LE(1, 26)
  zip.write('x', 30)
  const directory = partSize + 31
  zip.writeUInt32LE(0x02014b50, directory)
  zip.copy(zip, directory + 6, 4, 30)
  zip.write('x', directory + 46)
  const end = directory + 47
  zip.writeUInt32LE(0x06054b50, end)
  zip.writeUInt16LE(1, end + 8)
  zip.writeUInt16LE(1, end + 10)
  zip.writeUInt32LE(47, end + 12)
  zip.writeUInt32LE(directory, end + 16)
  const path = 'uploads/' + (await (await begin(zip.length)).json()).token
  const first = await api(path + '?offset=0', admin, zip.subarray(0, partSize))
  assert.equal((await first.json()).offset, partSize)
  assert.equal((await (await api('files', admin)).json()).rows.length, 0)
  server.close()
  const restarted = await start(t, drive, password)
  api = restarted.api
  admin = restarted.admin
  other = await restarted.login(account)
  const resume = { token: path.split('/')[1], size: zip.length, name: 'large.zip' }
  assert.equal((await api('uploads/restore', other, resume)).status, 404)
  const restored = await (await api('uploads/restore', admin, resume)).json()
  assert.deepEqual(restored, { token: resume.token, partSize, offset: partSize })
  assert.equal((await api(path + '?offset=' + partSize, other, zip.subarray(partSize))).status, 404)
  assert.equal((await api(path + '?offset=' + partSize, admin, zip.subarray(partSize))).status, 200)
  const waitForCheck = async path => {
    for (let i = 0; i < 50; i++) {
      const res = await api(path, admin)
      if (!res.ok || !(await res.clone().json()).verifying) return res
    }
    assert.fail('Validation did not finish')
  }
  const { id } = await (await waitForCheck(path)).json()
  assert.ok(id)
  const preview = await (await api('files/' + id + '/preview', admin)).json()
  assert.equal(preview.entries[0].size, partSize)
  assert.equal(preview.entries[0].name, 'x')
  assert.equal((await (await api('files', other)).json()).rows.length, 0)
  assert.equal((await (await api('files', admin)).json()).available, quota - zip.length)
  const broken = 'uploads/' + (await (await begin(35)).json()).token
  await api(broken + '?offset=0', admin, zip.subarray(0, 35))
  assert.equal((await waitForCheck(broken)).status, 400)
  assert.deepEqual([...drive.entries.values()].map(e => e.file.appProperties.kind).sort(), ['library', 'user', 'zip'])
})

test('Drive rejects shared, trashed or unrelated storage folders', async () => {
  for (const patch of [{ shared: true }, { trashed: true }, { ownedByMe: false }, { appProperties: {} }]) {
    const drive = fakeDrive()
    Object.assign(drive.folder, patch)
    await assert.rejects(driveStore('folder', null, drive.request), /shaxsiy/)
  }
})

test('local OAuth uses only drive.file, checks state and handles denied consent', { timeout: 10000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'zipbox-auth-'))
  const cwd = join(root, 'app')
  await mkdir(cwd)
  const client = join(root, 'test.json')
  const installed = { client_id: 'test.apps.googleusercontent.com', client_secret: randomUUID() }
  await writeFile(client, JSON.stringify({ installed }))
  const proc = spawn(process.execPath, [join(import.meta.dirname, 'connect-drive.js'), client],
    { cwd, windowsHide: true })
  t.after(async () => {
    if (proc.exitCode === null) proc.kill()
    await rm(root, { recursive: true, force: true })
  })
  const done = once(proc, 'exit')
  const [line] = await once(proc.stdout, 'data')
  const url = new URL(line.toString().trim().split(' ').at(-1))
  assert.equal(url.hostname, '127.0.0.1')
  const start = await fetch(url, { redirect: 'manual' })
  const google = new URL(start.headers.get('location'))
  assert.equal(google.origin, 'https://accounts.google.com')
  const params = google.searchParams
  assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/drive.file')
  assert.equal(params.get('access_type'), 'offline')
  assert.equal(params.get('code_challenge_method'), 'S256')
  assert.ok(params.get('code_challenge'))
  assert.ok(!google.href.includes(installed.client_secret))
  const callback = new URL(params.get('redirect_uri'))
  assert.equal(callback.origin, url.origin)
  callback.searchParams.set('error', 'access_denied')
  callback.searchParams.set('state', 'wrong')
  assert.equal((await fetch(callback)).status, 400)
  callback.searchParams.set('state', params.get('state'))
  assert.equal((await fetch(callback)).status, 400)
  assert.equal((await done)[0], 1)
})

test('remembered logins survive sleep until logout or admin password change', async t => {
  const drive = fakeDrive()
  const password = randomUUID()
  const first = await start(t, drive, password)
  const cookie = await first.login({ login: 'admin', password, remember: true })
  const second = await start(t, drive, password)
  assert.equal((await second.api('me', cookie)).status, 200)
  const changed = await start(t, drive, randomUUID())
  assert.equal((await changed.api('me', cookie)).status, 401)
  assert.equal((await second.api('logout', cookie, {})).status, 204)
  assert.equal((await first.api('me', cookie)).status, 401)
})

test('Drive returns mixed files after restart, including a resumed non-ZIP transfer', async t => {
  const drive = fakeDrive()
  const password = randomUUID()
  const first = await start(t, drive, password)
  const rar = Buffer.from('526172211a070100', 'hex')
  const direct = await first.api('files?name=photo.rar', first.admin, rar)
  assert.equal(direct.status, 201)
  const data = { name: 'movie.mp4', size: 16 * 1024 * 1024 + 3 }
  const bytes = Buffer.alloc(data.size, 11)
  const { token, partSize } = await (await first.api('uploads', first.admin, data)).json()
  const path = 'uploads/' + token
  assert.equal((await first.api(path + '?offset=0', first.admin, bytes.subarray(0, partSize))).status, 200)
  first.server.close()
  const { api, admin } = await start(t, drive, password)
  const resumed = await (await api('uploads/restore', admin, { token, ...data })).json()
  assert.equal(resumed.offset, partSize)
  assert.equal((await api(path + '?offset=' + partSize, admin, bytes.subarray(partSize))).status, 200)
  for (let i = 0; i < 30; i++) {
    if ((await (await api(path, admin)).json()).id) break
  }
  const { rows, available } = await (await api('files', admin)).json()
  assert.equal(available, 10_000_000_000 - rar.length - bytes.length)
  assert.deepEqual(rows.map(r => r.name).sort(), ['movie.mp4', 'photo.rar'])
  for (const row of rows) {
    const res = await api('files/' + row.id, admin)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), row.name === data.name ? bytes : rar)
  }
})
