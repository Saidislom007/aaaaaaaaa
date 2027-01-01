import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { OAuth2Client } from 'google-auth-library'
import { connectDrive, createDriveFolder } from './drive.js'

const scope = 'https://www.googleapis.com/auth/drive.file'
const directory = resolve('../.zipbox')
const destination = resolve(directory, 'drive.json')

async function authorize() {
  const clientPath = process.argv[2] || resolve(directory, 'google-client.json')
  const { installed } = JSON.parse(await readFile(clientPath, 'utf8'))
  if (!installed?.client_id?.endsWith('.apps.googleusercontent.com') || !installed.client_secret) {
    throw Error('Desktop app')
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const previous = await readFile(destination, 'utf8').catch(e => {
    if (e.code !== 'ENOENT') throw e
  })
  const oldFolder = previous ? JSON.parse(previous).folderId : undefined
  const config = { clientId: installed.client_id, clientSecret: installed.client_secret }
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  const redirectUri = 'http://' + host + '/callback'
  const auth = new OAuth2Client({ ...config, redirectUri })
  const { codeVerifier, codeChallenge } = await auth.generateCodeVerifierAsync()
  const state = randomBytes(32).toString('hex')
  const start = '/' + randomBytes(16).toString('hex')
  const url = auth.generateAuthUrl({
    access_type: 'offline', prompt: 'consent', scope, state,
    code_challenge: codeChallenge, code_challenge_method: 'S256',
  })
  const timer = setTimeout(() => {
    console.error('Google ruxsatini kutish vaqti tugadi.')
    process.exitCode = 1
    server.close()
  }, 10 * 60_000)
  let used = false
  server.on('request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    if (req.method !== 'GET' || req.headers.host !== host || used) return res.writeHead(400).end()
    if (req.url === start) return res.writeHead(302, { Location: url }).end()
    if (!req.url.startsWith('/callback?')) return res.writeHead(404).end()
    const callback = new URL(req.url, redirectUri)
    const params = callback.searchParams
    if (callback.pathname !== '/callback' || params.get('state') !== state) return res.writeHead(400).end()
    used = true
    clearTimeout(timer)
    try {
      if (!params.has('code')) throw Error()
      const { tokens } = await auth.getToken({ code: params.get('code'), codeVerifier })
      if (!tokens.refresh_token || tokens.scope?.split(' ').some(item => item !== scope)) throw Error()
      config.refreshToken = tokens.refresh_token
      config.folderId = oldFolder || await createDriveFolder(config)
      await connectDrive(config)
      const temp = destination + '.' + randomBytes(8).toString('hex')
      await writeFile(temp, JSON.stringify(config), { mode: 0o600, flag: 'wx' })
      await rename(temp, destination)
      console.log('Google Drive papkasi tekshirildi. Sozlamalar .zipbox/drive.json ichida.')
      res.end('Google Drive papkasi tayyor. Endi ushbu oynani yopishingiz mumkin.')
    } catch (error) {
      process.exitCode = 1
      console.error('Ruxsat berilmadi yoki papka tekshirilmadi.', /^DRIVE_\d+$/.test(error.code) ? error.code : '')
      res.writeHead(400).end('Google Drive ulanmadi. Drive API, hisob va ruxsatlarni tekshiring.')
    } finally {
      server.close()
    }
  })
  console.log('Shu kompyuterda oching: http://' + host + start)
}

authorize().catch(() => {
  console.error('Google Desktop app JSON faylini va .zipbox sozlamalarini tekshiring.')
  process.exit(1)
})
