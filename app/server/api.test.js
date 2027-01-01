import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { createApp } from './api.js'
import { diskStore } from './storage.js'

const emptyZip = Buffer.from('504b0506' + '00'.repeat(18), 'hex')

async function setup(t, quota, temporary = false) {
  const root = await mkdtemp(join(tmpdir(), 'zipbox-test-'))
  const store = diskStore(root)
  const adminPassword = randomUUID()
  const app = await createApp({ store, adminPassword, quota, temporary })
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  const api = (path, cookie = '', data, method = data ? 'POST' : 'GET') => {
    const zip = data && (Buffer.isBuffer(data) || data[Symbol.asyncIterator])
    const headers = { cookie, 'X-ZipBox': '1', 'Content-Type': zip ? 'application/zip' : 'application/json' }
    return fetch(base + path, { method, headers, body: zip ? data : JSON.stringify(data), duplex: 'half' })
  }
  async function login(name, password) {
    const res = await api('login', '', { login: name, password, remember: true })
    assert.equal(res.status, 200)
    const cookie = res.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Max-Age=604800/)
    return cookie.split(';')[0]
  }
  return { api, login, store, admin: await login('admin', adminPassword) }
}

test('temporary storage is disclosed in both dashboard tabs', async t => {
  const { api, admin } = await setup(t, undefined, true)
  for (const tab of ['files', 'users']) {
    assert.equal((await (await api(tab, admin)).json()).temporary, true)
  }
})

test('admin creates a user, credentials stay private and reset revokes old sessions', async t => {
  const { api, admin, login, store } = await setup(t)
  const data = { login: 'Sarvar', password: randomUUID() }
  assert.equal((await api('users')).status, 401)
  assert.equal((await api('users', admin, { ...data, password: '123' })).status, 400)
  assert.equal((await api('users', admin, data)).status, 201)
  assert.equal((await api('users', admin, data)).status, 409)
  assert.equal(JSON.stringify(await store.read('users/u-sarvar.json')).includes(data.password), false)
  const user = await login('sarvar', data.password)
  assert.equal((await api('users', user)).status, 403)
  assert.equal((await api('users', user, data)).status, 403)
  const list = await (await api('users?q=AR', admin)).json()
  assert.equal(list.temporary, false)
  assert.equal(list.rows[0].name, 'sarvar')
  assert.deepEqual(Object.keys(list.rows[0]).sort(), ['date', 'name'])
  const newPassword = randomUUID()
  assert.equal((await api('users', admin, { ...data, reset: true, password: newPassword })).status, 200)
  assert.equal((await api('files', user)).status, 401)
  assert.equal((await api('login', '', data)).status, 401)
  const fresh = await login(data.login, newPassword)
  assert.equal((await api('logout', fresh, {})).status, 204)
  assert.equal((await api('files', fresh)).status, 401)
})

test('private file listing, ZIP validation, filtering, download and deletion', async t => {
  const { api, admin, login } = await setup(t)
  const data = { login: 'murod', password: randomUUID() }
  await api('users', admin, data)
  const user = await login(data.login, data.password)
  const send = (name, bytes) => api('files?name=' + encodeURIComponent(name), user, bytes)
  assert.equal((await send('b.rar', emptyZip)).status, 400)
  assert.equal((await send('b.zip', Buffer.from('invalid'))).status, 400)
  assert.equal((await send('b.zip', Buffer.from('504b0304', 'hex'))).status, 400)
  const res = await send('Fayl 1.zip', emptyZip)
  assert.equal(res.status, 201)
  const path = 'files/' + (await res.json()).id
  assert.equal((await api(path)).status, 401)
  assert.equal((await api(path, admin)).status, 404)
  assert.equal((await api(path, admin, undefined, 'DELETE')).status, 204)
  assert.equal((await (await api('files', admin)).json()).rows.length, 0)
  const download = await api(path, user)
  assert.match(download.headers.get('content-disposition'), /Fayl 1.zip/)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), emptyZip)
  for (let i = 0; i < 12; i++) await send('item-' + i + '.ZIP', emptyZip)
  assert.equal((await (await api('files?page=2', user)).json()).rows.length, 1)
  const rows = (await (await api('files?sort=name&order=asc&q=ITEM', user)).json()).rows
  assert.equal(rows.length, 12)
  assert.equal(rows[0].name, 'item-0.ZIP')
  assert.equal((await api(path, user, undefined, 'DELETE')).status, 204)
  assert.equal((await api(path, user)).status, 404)
})

test('quota counts concurrent writes on the same instance', async t => {
  const { api, admin } = await setup(t, emptyZip.length)
  const results = await Promise.all([1, 2].map(i => api('files?name=' + i + '.zip', admin, emptyZip)))
  assert.deepEqual(results.map(r => r.status).sort(), [201, 507])
})

// One uncompressed member named x. Generate its contents in small chunks.
async function* zipStream(size) {
  const length = size - 100
  const zero = Buffer.alloc(1_000_000)
  let crc = 0
  for (let n = length; n > 0; n -= zero.length) crc = crc32(zero.subarray(0, n), crc)
  const header = Buffer.alloc(31)
  header.writeUInt32LE(0x04034b50)
  header.writeUInt16LE(20, 4)
  header.writeUInt32LE(crc, 14)
  header.writeUInt32LE(length, 18)
  header.writeUInt32LE(length, 22)
  header.writeUInt16LE(1, 26)
  header.write('x', 30)
  yield header
  for (let n = length; n > 0; n -= zero.length) yield zero.subarray(0, n)
  const directory = Buffer.alloc(47)
  directory.writeUInt32LE(0x02014b50)
  header.copy(directory, 6, 4, 30)
  directory.write('x', 46)
  yield directory
  const end = Buffer.from(emptyZip)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(header.length + length, 16)
  yield end
}

test('a single streamed ZIP can occupy the entire quota, including above 100 MB', async t => {
  const { api, admin } = await setup(t, 100_000_001)
  for (const [size, status] of [[100_000_001, 201], [100_000_002, 413]]) {
    const response = await api('files?name=large.zip', admin, zipStream(size))
    assert.equal(response.status, status, await response.text())
  }
  const { rows, quota, available } = await (await api('files', admin)).json()
  assert.equal(quota, 100_000_001)
  assert.equal(available, 0)
  assert.deepEqual(rows.map(row => row.size), [quota])
})
