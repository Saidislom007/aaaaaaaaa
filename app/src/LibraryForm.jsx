import { useState } from 'react'
import { Copy, Link2Off } from 'lucide-react'
import { request } from './api'

function localTime(value) {
  if (!value) return ''
  return new Date(value - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export default function LibraryForm({ modal, refresh, result }) {
  const { action, row } = modal
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)
  const [blocked, setBlocked] = useState(!!row?.blocked)
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true) }
    catch { setError('Havolani belgilab, nusxa oling.') }
  }
  async function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const revoke = event.nativeEvent.submitter?.value === 'revoke'
    setBusy(true)
    setError('')
    const post = (path, body) => request(path, { method: 'POST', body })
    try {
      if (action === 'folder') {
        const folder = await post('folders', { id: row?.id, name: data.get('name') })
        refresh(row ? 'Papka nomi yangilandi.' : 'Papka yaratildi.', folder.id)
      } else if (action === 'removeFolder') {
        await request('folders/' + row.id, { method: 'DELETE' })
        refresh('Papka o‘chirildi. Fayllar saqlandi.', '')
      } else if (action === 'move') {
        await post('files/' + row.id + '/move', { folder: data.get('folder') })
        refresh('Fayl ko‘chirildi.')
      } else if (action === 'settings') {
        const expires = data.get('expires')
        const limit = data.get('limit')
        await post('users/settings', { login: row.name, blocked,
          limit: limit ? Number(limit) * 1e6 : null, expiresAt: expires ? new Date(expires).getTime() : null })
        refresh('Hisob sozlamalari saqlandi.')
      } else if (action === 'share') {
        const path = 'files/' + row.id + '/share'
        if (revoke) {
          await request(path, { method: 'DELETE' })
          refresh('Havola bekor qilindi.')
        } else {
          const link = await post(path, { password: data.get('password'), hours: Number(data.get('hours')) })
          setUrl(window.location.origin + '/#share/' + link.login + '/' + link.token)
          refresh('', undefined, true)
        }
      }
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  if (url) return <>
    <p>Havolani hozir nusxalang. Parolni alohida yuboring.</p>
    <label className="field">Yuklab olish havolasi<span className="input">
      <input readOnly value={url} onFocus={event => event.target.select()}/>
    </span></label>
    <button className="primary submit" onClick={copy}><Copy/>{copied ? 'Nusxa olindi' : 'Havolani nusxalash'}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </>
  return <form onSubmit={submit}>
    {row && action !== 'folder' && <p><b>{row.name}</b></p>}
    {action === 'folder' && <label className="field">Papka nomi<span className="input">
      <input required maxLength={64} name="name" defaultValue={row?.name} placeholder="Masalan, Loyihalar"/>
    </span></label>}
    {action === 'removeFolder' && <p>Ichidagi fayllar saqlanadi. Ularni «Barchasi» bo‘limidan topasiz.</p>}
    {action === 'move' && <label className="field">Qayerga ko‘chirilsin?
      <select name="folder" defaultValue={row.folder} className="input">
        <option value="">Papkasiz</option>
        {result.folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
    </label>}
    {action === 'share' && <>
      {row.shareUntil && <p>Havola {new Date(row.shareUntil).toLocaleString()} gacha faol. Yangi havola eskisini bekor qiladi.</p>}
      <label className="field">Havola paroli<span className="input">
        <input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={256} placeholder="Kamida 8 ta belgi"/>
      </span></label>
      <label className="field">Amal qilish muddati
        <select className="input" name="hours" defaultValue="24">
          <option value="1">1 soat</option><option value="24">24 soat</option><option value="168">7 kun</option>
        </select>
      </label>
    </>}
    {action === 'settings' && <>
      <p>Oxirgi kirish · {row.lastLogin ? new Date(row.lastLogin).toLocaleString() : 'Hali kirmagan'}</p>
      <label className="field">Shaxsiy limit (MB)<span className="input">
        <input type="number" min="1" max={result.quota / 1e6} name="limit" defaultValue={row.limit ? row.limit / 1e6 : ''}
          placeholder={'Umumiy limit · ' + result.quota / 1e6 + ' MB'}/>
      </span></label>
      <label className="field">Hisobning amal qilish muddati
        <span className="input"><input type="datetime-local" name="expires" defaultValue={localTime(row.expiresAt)}/></span>
      </label>
      <small>Bo‘sh qoldirsangiz, hisob muddatsiz ishlaydi.</small>
      <label className="remember"><input type="checkbox" checked={blocked}
        onChange={e => setBlocked(e.target.checked)}/>Hisobni bloklash</label>
      {blocked && <p className="error">Hisobdan chiqiladi va uning havolalari yopiladi. Fayllar saqlanadi.</p>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className={'primary submit' + (action === 'removeFolder' || blocked ? ' danger' : '')} disabled={busy}>
      {busy ? 'Kuting…' : action === 'share' ? 'Havola yaratish' : action === 'removeFolder' ? 'Papkani o‘chirish'
        : action === 'move' ? 'Ko‘chirish' : blocked ? 'Bloklashni tasdiqlash' : 'Saqlash'}
    </button>
    {action === 'share' && row.shareUntil && <button value="revoke" formNoValidate className="remove submit" disabled={busy}>
      <Link2Off/>Havolani bekor qilish</button>}
  </form>
}
