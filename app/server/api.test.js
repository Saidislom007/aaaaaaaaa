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

async function setup(t, quota, temporary = false, bot) {
  const root = await mkdtemp(join(tmpdir(), 'zipbox-test-'))
  const store = diskStore(root)
  const adminPassword = randomUUID()
  const app = await createApp({ store, adminPassword, quota, temporary, bot })
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  const api = (path, cookie = '', data, method = data ? 'POST' : 'GET') => {
    const binary = data && (Buffer.isBuffer(data) || data[Symbol.asyncIterator])
    const headers = { cookie, 'X-ZipBox': '1', 'Content-Type': binary ? 'application/octet-stream' : 'application/json' }
    return fetch(base + path, { method, headers, body: binary ? data : JSON.stringify(data), duplex: 'half' })
  }
  async function login(name, password) {
    const res = await api('login', '', { login: name, password, remember: true })
    assert.equal(res.status, 200)
    const cookie = res.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Max-Age=604800/)
    return cookie.split(';')[0]
  }
  return { api, login, store, app, admin: await login('admin', adminPassword) }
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
  assert.deepEqual(Object.keys(list.rows[0]).sort(), ['blocked', 'count', 'date', 'expiresAt', 'lastLogin', 'limit', 'name', 'used'])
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
  assert.equal((await send('subfolder/b.rar', emptyZip)).status, 400)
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

test('streaming allows 300 MB per ZIP and rejects a single extra byte without consuming quota', async t => {
  const { api, admin } = await setup(t)
  for (const [size, status] of [[300_000_000, 201], [300_000_001, 413]]) {
    const res = await api('files?name=boundary.zip', admin, zipStream(size))
    assert.equal(res.status, status, await res.text())
  }
  const { rows, maxFileSize, available } = await (await api('files', admin)).json()
  assert.equal(maxFileSize, 300_000_000)
  assert.equal(available, 9_700_000_000)
  assert.deepEqual(rows.map(row => row.size), [maxFileSize])
})

test('account limits, login times, blocking and expiry are enforced on the server', async t => {
  const { api, admin, login } = await setup(t)
  assert.equal((await api('health')).status, 200)
  const account = { login: 'alpha', password: randomUUID() }
  await api('users', admin, account)
  const cookie = await login(account.login, account.password)
  const settings = { login: account.login, limit: emptyZip.length, blocked: false, expiresAt: null }
  const change = patch => api('users/settings', admin, { ...settings, ...patch })
  assert.equal((await api('users/settings', cookie, settings)).status, 403)
  assert.equal((await change({ login: 'admin' })).status, 400)
  assert.equal((await change({})).status, 204)
  assert.equal((await api('files?name=test.zip', cookie, emptyZip)).status, 201)
  assert.equal((await api('files?name=other.zip', cookie, emptyZip)).status, 507)
  const { rows, totalFiles, totalUsers } = await (await api('users', admin)).json()
  assert.equal(totalFiles, 1)
  assert.equal(totalUsers, 1)
  assert.equal(rows[0].used, emptyZip.length)
  assert.ok(rows[0].lastLogin)
  await change({ blocked: true })
  assert.equal((await api('me', cookie)).status, 401)
  assert.equal((await api('login', '', account)).status, 401)
  await change({ expiresAt: Date.now() - 1000 })
  assert.equal((await api('login', '', account)).status, 401)
  await change({})
  const fresh = await login(account.login, account.password)
  assert.equal((await (await api('files', fresh)).json()).available, 0)
})

test('folders and expiring shares respect ownership, password, revocation and one-use tickets', async t => {
  const { api, admin, login, store } = await setup(t)
  const account = { login: 'alpha', password: randomUUID() }
  await api('users', admin, account)
  const owner = await login(account.login, account.password)
  const { id } = await (await api('files?name=test.zip', owner, emptyZip)).json()
  const path = 'files/' + id
  const folder = await (await api('folders', owner, { name: 'Arxiv' })).json()
  assert.equal((await api('folders', owner, { name: 'arxiv' })).status, 409)
  assert.equal((await api(path + '/move', admin, { folder: folder.id })).status, 404)
  assert.equal((await api(path + '/move', owner, { folder: folder.id })).status, 204)
  assert.equal((await (await api('files?folder=' + folder.id, owner)).json()).folders[0].count, 1)
  await api('folders/' + folder.id, owner, undefined, 'DELETE')
  assert.equal((await (await api('files', owner)).json()).rows[0].folder, '')
  const secret = { hours: 1, password: randomUUID() }
  assert.equal((await api(path + '/share', admin, secret)).status, 404)
  const link = await (await api(path + '/share', owner, secret)).json()
  assert.ok(!JSON.stringify(await store.read('library/u-alpha.json')).includes(secret.password))
  assert.equal((await api('shared', '', { ...link, password: 'wrong' })).status, 403)
  const unlock = async () => (await api('shared', '', { ...link, ...secret })).json()
  const first = 'download/' + (await unlock()).ticket
  assert.deepEqual(Buffer.from(await (await api(first)).arrayBuffer()), emptyZip)
  assert.equal((await api(first)).status, 403)
  const second = 'download/' + (await unlock()).ticket
  await api(path + '/share', owner, undefined, 'DELETE')
  assert.equal((await api(second)).status, 403)
  assert.equal((await api('shared', '', { ...link, ...secret })).status, 403)
})

test('trash revokes links, protects previews, preserves quota and expires after seven days', async t => {
  const { api, admin, store, app, login } = await setup(t, 1000)
  const account = { login: 'other', password: randomUUID() }
  await api('users', admin, account)
  const other = await login(account.login, account.password)
  const { id } = await (await api('files?name=show.zip', admin, zipStream(800))).json()
  const path = 'files/' + id
  const trash = 'trash/' + id
  const info = async (suffix = '') => (await api('files' + suffix, admin)).json()
  const remove = url => api(url, admin, undefined, 'DELETE')
  assert.equal((await api(path + '/preview', other)).status, 404)
  const { entries } = await (await api(path + '/preview', admin)).json()
  assert.deepEqual(entries, [{ name: 'x', size: 700, encrypted: false, folder: false }])
  const secret = { password: randomUUID(), hours: 24 }
  const link = await (await api(path + '/share', admin, secret)).json()
  assert.equal((await remove(trash)).status, 404)
  const now = Date.now()
  assert.equal((await remove(path)).status, 204)
  assert.equal((await info()).rows.length, 0)
  const bin = await info('?trash=1')
  assert.equal(bin.available, 200)
  assert.equal(bin.trashCount, 1)
  assert.ok(bin.rows[0].until >= now + 7 * 86400_000)
  assert.equal((await api(path + '/preview', admin)).status, 404)
  assert.equal((await api(path + '/share', admin, secret)).status, 404)
  assert.equal((await api(trash + '/restore', other, {})).status, 410)
  assert.equal((await api(trash + '/restore', admin, {})).status, 204)
  assert.equal((await api('shared', '', { ...link, ...secret })).status, 403)
  assert.equal((await info()).rows.length, 1)
  await remove(path)
  const data = await store.read('library/u-admin.json')
  data.trash[id] = Date.now() - 100
  await store.write('library/u-admin.json', data)
  assert.equal((await api(trash + '/restore', admin, {})).status, 410)
  await app.locals.sweepTrash()
  assert.equal((await info()).available, 1000)
  assert.equal((await store.list('files/')).length, 0)
})

test('Telegram notices require a private opt-in, respect devices and quota, and stop on disconnect', async t => {
  const messages = []
  let updates = []
  const bot = async (method, data) => {
    if (method === 'getMe') return { username: 'test_bot' }
    if (method === 'getUpdates') return updates
    if (method === 'sendMessage') messages.push(data.text)
  }
  const { api, admin } = await setup(t, 24, false, bot)
  const user = { login: 'sample', password: randomUUID() }
  await api('users', admin, user)
  const login = async device => (await api('login', device, user)).headers.getSetCookie()
  const first = await login('')
  const session = first.find(c => c.startsWith('zipbox=')).split(';')[0]
  const device = first.find(c => c.startsWith('zipbox_device=')).split(';')[0]
  const { key } = await (await api('telegram/start', session, {})).json()
  updates = [{ update_id: 1, message: { chat: { type: 'group', id: 45 }, from: { id: 45 }, text: '/start ' + key } }]
  const confirm = () => api('telegram/confirm', session + '; ' + device, { key })
  assert.equal((await confirm()).status, 409)
  updates[0].message.chat.type = 'private'
  updates[0].update_id++
  assert.equal((await confirm()).status, 204)
  assert.equal((await confirm()).status, 410)
  await login(device)
  assert.equal(messages.length, 1)
  await login('')
  assert.match(messages[1], /Yangi qurilma/)
  await api('files?name=x.zip', session, emptyZip)
  for (let i = 0; i < 50 && messages.length < 4; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.match(messages[2], /yuklandi/)
  assert.match(messages[3], /90%/)
  assert.equal((await api('telegram', session, undefined, 'DELETE')).status, 204)
  await login('')
  assert.equal(messages.length, 4)
})

test('mixed file formats are private attachments, including tiny, extensionless and shared files', async t => {
  const { api, admin } = await setup(t)
  const samples = [
    ['loyiha.RAR', Buffer.from('526172211a070100', 'hex')],
    ['Hujjat №1.docx', Buffer.from('document')],
    ['photo.jpg', Buffer.from([255, 216, 255, 217])],
    ['backup.7z', Buffer.from([55, 122, 188, 175, 39, 28])],
    ['index.html', Buffer.from('<p>Example</p>')],
    ['README', Buffer.from('x')], ['empty.txt', Buffer.alloc(0)],
  ]
  for (const [name, bytes] of samples) {
    const res = await api('files?name=' + encodeURIComponent(name), admin, bytes)
    assert.equal(res.status, 201, name)
    const { id } = await res.json()
    const path = 'files/' + id
    assert.equal((await api(path + '/preview', admin)).status, 415)
    const download = await api(path, admin)
    assert.match(download.headers.get('content-disposition'), /^attachment;/)
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(download.headers.get('content-type'), name.endsWith('RAR') ? 'application/vnd.rar' : 'application/octet-stream')
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
    if (name === 'index.html') {
      const password = randomUUID()
      const link = await (await api(path + '/share', admin, { hours: 1, password })).json()
      const { ticket } = await (await api('shared', '', { ...link, password })).json()
      const shared = await api('download/' + ticket)
      assert.equal(shared.headers.get('content-type'), 'application/octet-stream')
      assert.match(shared.headers.get('content-disposition'), /^attachment;/)
      assert.deepEqual(Buffer.from(await shared.arrayBuffer()), bytes)
    }
  }
  const { rows } = await (await api('files', admin)).json()
  assert.deepEqual(rows.map(f => f.name).sort(), samples.map(([name]) => name).sort())
  for (const bad of ['.', '..', 'folder/file', 'folder\\file', 'a\nb', 'x'.repeat(151)]) {
    assert.equal((await api('files?name=' + encodeURIComponent(bad), admin, Buffer.from('x'))).status, 400)
  }
})
