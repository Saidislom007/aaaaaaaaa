import { createHash, randomBytes } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import { fail } from './library.js'

const hash = value => createHash('sha256').update(value).digest('hex')
const random = () => randomBytes(24).toString('hex')
const unavailable = () => fail(503, 'Telegram botga ulanib bo‘lmadi. Bot sozlamalarini tekshiring.')

export function telegramClient(token) {
  if (!token) return null
  return async (method, body = {}) => {
    try {
      const res = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await res.json()
      if (res.ok && data.ok) return data.result
    } catch { /* Do not log request URLs containing the bot token. */ }
    unavailable()
  }
}

export function notifications(bot, library, cookie) {
  const pending = new Map()
  let offset = 0
  let polling
  async function poll() {
    // Dedicated bot. Only accept our random /start payload in a private conversation.
    const updates = await bot('getUpdates', { offset, timeout: 0, allowed_updates: ['message'] })
    for (const { update_id, message } of updates) {
      offset = update_id + 1
      if (message?.chat?.type !== 'private' || message.from?.id !== message.chat.id || message.from?.is_bot) continue
      const match = /^\/start ([a-f0-9]{48})$/.exec(message.text || '')
      const item = match && pending.get(match[1])
      if (item && !item.chat) item.chat = message.chat.id
    }
  }
  function device(req, res) {
    let id = req.cookies.zipbox_device
    if (!/^[a-f0-9]{48}$/.test(id)) id = random()
    res.cookie('zipbox_device', id, { ...cookie, maxAge: 180 * 86400_000 })
    return hash(id)
  }
  async function send(chat, text) {
    await bot('sendMessage', { chat_id: chat, text: 'ZipBox · ' + text, link_preview_options: { is_disabled: true } })
  }
  function install(api) {
    api.get('/telegram', async (req, res) => {
      const linked = !!(req.library || await library.read(req.login)).telegram
      res.json({ configured: !!bot, linked })
    })
    api.delete('/telegram', async (req, res) => {
      for (const [key, item] of pending) if (item.login === req.login) pending.delete(key)
      await library.update(req.login, data => { delete data.telegram })
      res.sendStatus(204)
    })
    api.use('/telegram', rateLimit({ windowMs: 60_000, limit: 20, message: { error: 'Bir daqiqadan keyin qayta urining.' } }))
    api.post('/telegram/start', async (req, res) => {
      if (!bot) unavailable()
      const { username } = await bot('getMe')
      if (!/^[a-zA-Z0-9_]{5,32}$/.test(username)) unavailable()
      const key = random()
      for (const [id, item] of pending) if (item.login === req.login) pending.delete(id)
      pending.set(key, { login: req.login, session: hash(req.cookies.zipbox) })
      setTimeout(() => pending.delete(key), 600_000).unref()
      res.json({ url: 'https://t.me/' + username + '?start=' + key, key })
    })
    api.post('/telegram/confirm', async (req, res) => {
      const key = req.body?.key
      const item = pending.get(key)
      if (!bot || !item || item.login !== req.login || item.session !== hash(req.cookies.zipbox)) {
        fail(410, 'Ulash havolasi eskirgan. Qayta boshlang.')
      }
      if (!item.chat) {
        polling ||= poll().finally(() => { polling = null })
        await polling
      }
      if (!item.chat) fail(409, 'Telegram’da Start tugmasini bosib, qayta tekshiring.')
      if (!pending.delete(key)) fail(410, 'Ulash havolasi eskirgan.')
      const id = device(req, res)
      await send(item.chat, 'Bildirishnomalar yoqildi. Ularni sayt sozlamalarida o‘chirishingiz mumkin.')
      await library.update(req.login, data => { data.telegram = { chat: item.chat, devices: [id] } })
      res.sendStatus(204)
    })
  }
  async function login(login, req, res) {
    if (!bot) return
    const id = device(req, res)
    const { telegram } = await library.read(login)
    if (!telegram || telegram.devices.includes(id)) return
    const time = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Tashkent' })
    await send(telegram.chat, 'Yangi qurilma yoki brauzerdan kirildi. ' + time + ' (Toshkent).')
    await library.update(login, data => {
      if (data.telegram?.chat === telegram.chat) data.telegram.devices = [...data.telegram.devices.slice(-19), id]
    })
  }
  async function uploaded(login, size, { used, quota, own, limit }) {
    const crossed = (before, max) => before < 0.9 * max && before + size >= 0.9 * max
    const globalWarning = crossed(used, quota)
    const personalWarning = limit && crossed(own, limit)
    const { telegram } = await library.read(login)
    if (telegram) {
      await send(telegram.chat, 'ZIP fayl yuklandi (' + (size / 1e6).toFixed(2) + ' MB).')
      if (personalWarning || globalWarning) {
        await send(telegram.chat, (personalWarning ? 'Shaxsiy' : 'Umumiy') + ' xotiraning kamida 90% band.')
      }
    }
    if (globalWarning && login !== 'admin') {
      const admin = await library.read('admin')
      if (admin.telegram) await send(admin.telegram.chat, 'Umumiy xotiraning kamida 90% band.')
    }
  }
  const failed = () => console.warn('ZipBox: Telegram bildirishnomasi yuborilmadi')
  return {
    install,
    login: (...args) => login(...args).catch(failed),
    uploaded: (...args) => { if (bot) void uploaded(...args).catch(failed) },
  }
}
