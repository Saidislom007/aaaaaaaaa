import { useEffect, useRef, useState } from 'react'
import { Bell, ChevronLeft, ChevronRight, File, Folder, LockKeyhole, Moon, Sun, X } from 'lucide-react'
import { request } from './api'

export function Modal({ title, close, children, wide = false }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} className={wide ? 'wide' : ''} aria-labelledby="dialog-title" onCancel={close}>
    <div className="title"><h2 id="dialog-title">{title}</h2>
      <button className="icon" aria-label="Yopish" onClick={close}><X/></button>
    </div>
    {children}
  </dialog>
}

export function Preview({ file, formatSize }) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request('files/' + file.id + '/preview?page=' + page, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result) })
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [file.id, page])
  return <>
    <p><b>{file.name}</b> {data && ' · ' + data.total + ' ta element'}</p>
    {error ? <p className="error" role="alert">{error}</p> : data?.page !== page
      ? <p role="status">Tarkib o‘qilmoqda…</p>
      : data.total === 0 ? <p>Arxiv bo‘sh.</p> : <ul className="archive">
        {data.entries.map((item, i) => <li key={i}>
          {item.folder ? <Folder/> : item.encrypted ? <LockKeyhole aria-label="Shifrlangan"/> : <File/>}
          <bdi>{item.name}</bdi><span>{item.folder ? 'Papka' : formatSize(item.size)}</span>
        </li>)}
      </ul>}
    {data?.pages > 1 && <div className="pages">
      <button disabled={page <= 1} aria-label="Oldingi sahifa" onClick={() => setPage(page - 1)}><ChevronLeft/></button>
      {page} / {data.pages}
      <button disabled={page >= data.pages} aria-label="Keyingi sahifa" onClick={() => setPage(page + 1)}><ChevronRight/></button>
    </div>}
    <a className="primary submit" href={'/api/files/' + file.id} download={file.name}>ZIP yuklab olish</a>
  </>
}

function Telegram({ admin }) {
  const [info, setInfo] = useState()
  const [start, setStart] = useState()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    request('telegram', { signal: controller.signal }).then(setInfo)
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [])
  async function act() {
    setBusy(true)
    setError('')
    try {
      if (info.linked) {
        await request('telegram', { method: 'DELETE' })
        setInfo({ ...info, linked: false })
      } else if (start) {
        await request('telegram/confirm', { method: 'POST', body: { key: start.key } })
        setInfo({ ...info, linked: true })
        setStart(null)
      } else setStart(await request('telegram/start', { method: 'POST' }))
    } catch (e) {
      if (e.status === 410) setStart(null)
      setError(e.message)
    } finally { setBusy(false) }
  }
  return <>
    <p>Fayl yuklanganda, yangi qurilma yoki brauzerdan kirilganda va xotira 90% ga to‘lganda xabar oling.</p>
    {!info && !error && <p>Tekshirilmoqda…</p>}
    {info && !info.configured && <p className="storage-warning">{admin
      ? 'Botni yoqish uchun Render’dagi server sozlamalariga TELEGRAM_BOT_TOKEN qo‘shing.'
      : 'Admin Telegram botni hali sozlamagan.'}</p>}
    {info?.linked && <strong>Telegram ulangan</strong>}
    {start && <>
      <a className="outline" href={start.url} target="_blank" rel="noreferrer">Telegram’da botni ochish</a>
      <p className="steps">Botda Start tugmasini bosing, so‘ng shu yerda tasdiqlang. Havola 10 daqiqa ishlaydi. Uni boshqalarga bermang.</p>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    {(info?.configured || info?.linked) && <button className="primary submit" disabled={busy} onClick={act}>
      {busy ? 'Kuting…' : info.linked ? 'Bildirishnomalarni o‘chirish' : start ? 'Ulanishni tasdiqlash' : 'Botni ulash'}
    </button>}
  </>
}

export function Alerts({ admin }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="icon" title="Telegram bildirishnomalari" aria-label="Telegram bildirishnomalari" onClick={() => setOpen(true)}><Bell/></button>
    {open && <Modal title="Telegram bildirishnomalari" close={() => setOpen(false)}><Telegram admin={admin}/></Modal>}
  </>
}

export function Theme() {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem('zipbox-theme') === 'dark' }
    catch { return false }
  })
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    try { localStorage.setItem('zipbox-theme', dark ? 'dark' : 'light') }
    catch { /* The toggle still works without persistent storage. */ }
  }, [dark])
  const label = dark ? 'Yorug‘ rejim' : 'Tungi rejim'
  return <button className="icon theme" onClick={() => setDark(!dark)} title={label} aria-label={label}>
    {dark ? <Sun/> : <Moon/>}
  </button>
}
