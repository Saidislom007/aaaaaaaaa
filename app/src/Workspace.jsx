import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, CloudUpload, Download, KeyRound,
  Plus, Search, Trash2, UserRound, X } from 'lucide-react'
import { request, upload } from './api'
import { uploadParts } from './uploadParts'

const dates = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' })

function formatSize(n) {
  if (n >= 1e9) return Math.floor(n / 1e7) / 100 + ' GB'
  if (n < 1000) return n + ' B'
  return n < 1e6 ? (n / 1000).toFixed(1) + ' KB' : (n / 1e6).toFixed(1) + ' MB'
}

function Uploader({ refresh, storage }) {
  const input = useRef(null)
  const [drag, setDrag] = useState(false)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const active = progress !== null
  async function send(files) {
    setDrag(false)
    if (active || !files.length) return
    const file = files[0]
    if (files.length !== 1 || !/\.zip$/i.test(file.name)) return setError('Bitta .zip fayl tanlang.')
    if (file.size > storage.quota) return setError('Fayl umumiy ombor hajmidan katta.')
    setProgress(0)
    setError('')
    try {
      const sendFile = storage.partSize && file.size > storage.partSize ? uploadParts : upload
      await sendFile(file, setProgress)
      refresh('Fayl yuklandi.')
    } catch (e) { setError(e.message) }
    finally { setProgress(null) }
  }
  return <>
    <div className={drag ? 'drop drag' : 'drop'}
      onDragOver={e => { e.preventDefault(); setDrag(true) }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); send(e.dataTransfer.files) }}>
      <CloudUpload/>
      <div aria-live="polite">
        <strong>{active ? (progress === 100 ? 'Saqlanmoqda…' : 'Yuklanmoqda… ' + progress + '%')
          : 'ZIP faylni shu yerga tashlang'}</strong>
        {active ? <progress max="100" value={progress}/> : <span>
          {storage.quota ? `Jami ${formatSize(storage.quota)} · ${formatSize(storage.available)} bo‘sh` : 'ZIP arxiv'}
        </span>}
      </div>
      <input hidden type="file" ref={input} accept=".zip,application/zip"
        onChange={e => { send(e.target.files); e.target.value = '' }}/>
      <button className="outline" disabled={active} onClick={() => input.current.click()}>Fayl tanlash</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </>
}

function Modal({ title, close, children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={close}>
    <div className="title"><h2 id="dialog-title">{title}</h2>
      <button className="icon" aria-label="Yopish" onClick={close}><X/></button>
    </div>
    {children}
  </dialog>
}

function DeleteForm({ file, refresh, close }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    try {
      await request('files/' + file.id, { method: 'DELETE' })
      refresh('Fayl o‘chirildi.')
    } catch (e) { setError(e.message); setBusy(false) }
  }
  return <>
    <p><b>{file.name}</b> butunlay o‘chiriladi. Bu amalni bekor qilib bo‘lmaydi.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions">
      <button className="secondary" onClick={close}>Bekor qilish</button>
      <button className="primary danger" onClick={remove} disabled={busy}>O‘chirish</button>
    </div>
  </>
}

export default function Workspace({ tab, Credentials }) {
  const users = tab === 'users'
  const [query, setQuery] = useState({ q: '', page: 1, sort: 'date', order: 'desc' })
  const [result, setResult] = useState(null)
  const [modal, setModal] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const close = () => setModal(null)
  const columns = users ? { name: 'Login', date: 'Yangilangan sana' }
    : { name: 'Fayl nomi', size: 'Hajmi', date: 'Yuklangan sana' }
  function refresh(message) {
    close()
    setNotice(message)
    setQuery({ q: '', page: 1, sort: 'date', order: 'desc' })
  }
  useEffect(() => {
    const timer = setTimeout(() => setNotice(''), 3500)
    return () => clearTimeout(timer)
  }, [notice, query])
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await request(tab + '?' + new URLSearchParams(query), { signal: controller.signal })
        if (!controller.signal.aborted) { setResult(data); setError('') }
      } catch (e) {
        if (!controller.signal.aborted) { setError(e.message); setResult(null) }
      }
    }, query.q ? 180 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [tab, query])

  function sortBy(sort) {
    const order = query.sort === sort && query.order === 'asc' ? 'desc' : 'asc'
    setQuery({ ...query, sort, order, page: 1 })
  }
  return <main className="workspace">
    {result?.temporary && <p role="status" className="storage-warning">
      <strong>Vaqtinchalik saqlash.</strong> Server uyquga ketganda yoki qayta ishga tushganda ZIP fayllar va yangi foydalanuvchi hisoblari o‘chadi. Fayllaringiz nusxasini saqlang.
    </p>}
    <div className="title">
      <h1>{users ? 'Foydalanuvchilar' : 'Fayllarim'}</h1>
      {users && result && <button className="primary" onClick={() => setModal({})}><Plus/>Yangi foydalanuvchi</button>}
    </div>
    {!users && result && <Uploader refresh={refresh} storage={result}/>}
    <div className="tools">
      <label className="input"><Search/>
        <input type="search" value={query.q} aria-label="Qidirish"
          placeholder={users ? 'Loginni qidiring…' : 'Fayl nomini qidiring…'}
          onChange={e => setQuery({ ...query, q: e.target.value, page: 1 })}/>
      </label>
      <span role="status">{notice}</span>
    </div>
    {error ? <div className="error" role="alert">{error} <button onClick={() => setQuery({ ...query })}>Qayta urinish</button></div>
      : <div className="list"><table>
        <thead><tr>
          {Object.entries(columns).map(([key, label]) => {
            const Icon = query.sort !== key ? ArrowUpDown : query.order === 'asc' ? ArrowUp : ArrowDown
            return <th key={key} className={key}><button onClick={() => sortBy(key)}>{label}<Icon/></button></th>
          })}
          <th aria-label="Amallar" className="buttons"/>
        </tr></thead>
        <tbody>
          {result?.rows.map(row => <tr key={row.id || row.name}>
            <td className="name"><div>{users ? <UserRound/> : <span className="zip">ZIP</span>}
              <div>{row.name}<small>{!users && formatSize(row.size) + ' · '}{dates.format(new Date(row.date))}</small></div>
            </div></td>
            {!users && <td className="size">{formatSize(row.size)}</td>}
            <td className="date">{dates.format(new Date(row.date))}</td>
            <td><div className="actions">{users
              ? <button title="Parolni yangilash" aria-label={row.name + ' parolini yangilash'} onClick={() => setModal(row)}>
                <KeyRound/><span>Parolni yangilash</span></button>
              : <>
                <a title="Yuklab olish" aria-label={row.name + ' yuklab olish'} href={'/api/files/' + row.id} download={row.name}><Download/></a>
                <button className="remove" title="O‘chirish" aria-label={row.name + ' o‘chirish'} onClick={() => setModal(row)}><Trash2/></button>
              </>}
            </div></td>
          </tr>)}
          {!result?.rows.length && <tr><td className="empty" colSpan={users ? 3 : 4}>
            {!result ? 'Yuklanmoqda…' : query.q ? 'Natija topilmadi.' : users ? 'Hali foydalanuvchi yo‘q.' : 'Hali fayl yuklanmagan.'}
          </td></tr>}
        </tbody>
      </table></div>}
    {result?.pages > 1 && <div className="pages">
      <button aria-label="Oldingi sahifa" disabled={result.page <= 1} onClick={() => setQuery({ ...query, page: result.page - 1 })}><ChevronLeft/></button>
      {result.page} / {result.pages}
      <button aria-label="Keyingi sahifa" disabled={result.page >= result.pages} onClick={() => setQuery({ ...query, page: result.page + 1 })}><ChevronRight/></button>
    </div>}
    {modal && <Modal close={close} title={!users ? 'Fayl o‘chirilsinmi?' : modal.name ? 'Parolni yangilash' : 'Yangi foydalanuvchi'}>
      {users ? <Credentials creating target={modal.name}
        onSuccess={data => refresh(data.login + (modal.name ? ' paroli yangilandi.' : ' hisobi yaratildi.'))}/>
        : <DeleteForm file={modal} close={close} refresh={refresh}/>}
    </Modal>}
  </main>
}
