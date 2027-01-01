import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, CloudUpload, Download, KeyRound,
  Plus, Search, Trash2, UserRound, X, FolderPlus, FolderInput, Link2, Settings2, Pencil, Folder } from 'lucide-react'
import { request, upload } from './api'
import { uploadParts, cancelUpload } from './uploadParts'

import LibraryForm from './LibraryForm'

const dates = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' })

function formatSize(n) {
  if (n >= 1e9) return Math.floor(n / 1e7) / 100 + ' GB'
  if (n < 1000) return n + ' B'
  return n < 1e6 ? (n / 1000).toFixed(1) + ' KB' : (n / 1e6).toFixed(1) + ' MB'
}

function Uploader({ refresh, storage, login, folder }) {
  const input = useRef(null)
  const controller = useRef(null)
  const [drag, setDrag] = useState(false)
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => () => controller.current?.abort(), [])
  async function send(files, resume = false) {
    setDrag(false)
    if ((job && !resume) || !files.length) return
    const file = files[0]
    if (files.length !== 1 || !/\.zip$/i.test(file.name)) return setError('Bitta .zip fayl tanlang.')
    if (file.size > storage.limit) return setError('Fayl sizga ajratilgan joydan katta.')
    const parts = storage.partSize && file.size > storage.partSize
    const destination = resume ? job.destination : folder
    const signal = (controller.current = new AbortController()).signal
    let start = performance.now()
    let initial = 0
    const update = patch => setJob(current => current && { ...current, ...patch })
    function progress(bytes, reset) {
      if (reset) { start = performance.now(); initial = bytes }
      const elapsed = (performance.now() - start) / 1000
      const speed = elapsed > 0.25 ? Math.max(0, bytes - initial) / elapsed : 0
      const seconds = speed ? Math.ceil((file.size - bytes) / speed) : 0
      const eta = seconds > 60 ? Math.ceil(seconds / 60) + ' daqiqa' : seconds + ' soniya'
      update({ bytes, speed: speed ? (speed / 1e6).toFixed(2) + ' MB/s · taxminan ' + eta + ' qoldi' : '' })
    }
    setJob({ file, parts, destination, bytes: resume ? job.bytes : 0 })
    setError('')
    let result
    try {
      result = parts ? await uploadParts(file, progress, login, signal) : await upload(file, progress)
    } catch (e) {
      if (!signal.aborted) setError(e.message)
      if (parts && ![400, 403, 413, 507].includes(e.status)) update({ paused: true })
      else setJob(null)
      return
    }
    let message = 'Fayl yuklandi.'
    if (destination) {
      try { await request('files/' + result.id + '/move', { method: 'POST', body: { folder: destination } }) }
      catch { message = 'Fayl saqlandi. Uni «Barchasi» bo‘limidan topasiz.' }
    }
    setJob(null)
    refresh(message)
  }
  async function cancel() {
    setJob({ ...job, cancelling: true })
    try {
      await cancelUpload(login, job.file)
      setError('')
      setJob(null)
      refresh('Yuklash bekor qilindi.')
    } catch (e) { setJob(job); setError(e.message) }
  }
  const status = job?.paused ? 'Pauzada' : job?.bytes === job?.file.size ? 'Saqlanmoqda…'
    : job?.pausing ? 'Bo‘lak tugashi kutilmoqda…' : 'Yuklanmoqda'
  return <>
    <div className={drag ? 'drop drag' : 'drop'}
      onDragOver={e => { e.preventDefault(); setDrag(true) }}
      onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); send(e.dataTransfer.files) }}>
      <CloudUpload/>
      {job ? <div>
        <strong>{status} · {Math.floor(100 * job.bytes / job.file.size)}%</strong>
        <progress aria-label="Yuklangan hajm" max={job.file.size} value={job.bytes}/>
        <span>{job.file.name} · {formatSize(job.bytes)} / {formatSize(job.file.size)}</span>
        {!job.paused && job.bytes < job.file.size && <span>{job.speed}</span>}
      </div> : <div>
        <strong>ZIP faylni shu yerga tashlang</strong>
        <span>Jami {formatSize(storage.quota)} · {formatSize(storage.available)} bo‘sh</span>
        {storage.limit < storage.quota && <span>Shaxsiy limit · {formatSize(storage.ownUsed)} / {formatSize(storage.limit)}</span>}
      </div>}
      <input hidden type="file" ref={input} accept=".zip,application/zip"
        onChange={e => { send(e.target.files); e.target.value = '' }}/>
      {!job ? <button className="outline" onClick={() => input.current.click()}>Fayl tanlash</button>
        : job.paused ? <section className="actions">
          <button className="outline" disabled={job.cancelling} onClick={() => send([job.file], true)}>Davom etish</button>
          <button className="icon remove" title="Bekor qilish" aria-label="Yuklashni bekor qilish" disabled={job.cancelling} onClick={cancel}><X/></button>
        </section> : job.parts && job.bytes < job.file.size && <button className="outline" disabled={job.pausing}
          onClick={() => { controller.current.abort(); setJob({ ...job, pausing: true }) }}>Pauza</button>}
    </div>
    {storage.partSize && <p className="resume-note">Katta faylni yuklash uzilsa, 24 soat ichida shu brauzerda o‘sha ZIP faylni qayta tanlang.</p>}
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

const titles = { folder: 'Papka', removeFolder: 'Papka o‘chirilsinmi?', move: 'Faylni ko‘chirish',
  settings: 'Hisob sozlamalari', share: 'Parolli havola' }

function Stats({ result }) {
  return <section className="stats" aria-label="Umumiy statistika">
    <div>Band joy<strong>{formatSize(result.used)} / {formatSize(result.quota)}</strong>
      <progress aria-label="Band joy" value={result.used} max={result.quota}/></div>
    <div>Foydalanuvchilar<strong>{result.totalUsers}</strong></div>
    <div>ZIP fayllar<strong>{result.totalFiles}</strong></div>
  </section>
}

export default function Workspace({ tab, Credentials, login }) {
  const users = tab === 'users'
  const [query, setQuery] = useState({ q: '', page: 1, sort: 'date', order: 'desc' })
  const [result, setResult] = useState(null)
  const [modal, setModal] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const close = () => setModal(null)
  const current = result?.folders?.find(f => f.id === query.folder)
  const show = (action, row) => setModal({ action, row })
  const columns = users ? { name: 'Login', used: 'Band joy', date: 'Yangilangan sana' }
    : { name: 'Fayl nomi', size: 'Hajmi', date: 'Yuklangan sana' }
  function refresh(message, folder, keepOpen = false) {
    if (!keepOpen) close()
    setNotice(message)
    setQuery(prev => folder === undefined ? { ...prev } : { ...prev, folder, page: 1, q: '' })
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
        if (!controller.signal.aborted) { setResult({ ...data, loadedAt: Date.now() }); setError('') }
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
      {!users && result && <button className="secondary" onClick={() => show('folder')}><FolderPlus/>Yangi papka</button>}
    </div>
    {users && result && <Stats result={result}/>}
    {!users && result && <>
      <Uploader login={login} folder={query.folder || ''} refresh={refresh} storage={result}/>
      <section className="folders" aria-label="Papkalar">
        <button aria-pressed={!query.folder} onClick={() => refresh('', '')}>Barchasi · {result.count}</button>
        {result.folders.map(f => <button key={f.id} aria-pressed={query.folder === f.id}
          onClick={() => refresh('', f.id)}><Folder/>{f.name} · {f.count}</button>)}
        {current && <>
          <button className="icon" title="Papka nomini o‘zgartirish" aria-label="Papka nomini o‘zgartirish" onClick={() => show('folder', current)}><Pencil/></button>
          <button className="icon remove" title="Papkani o‘chirish" aria-label="Papkani o‘chirish" onClick={() => show('removeFolder', current)}><Trash2/></button>
        </>}
      </section>
    </>}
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
              <div>{row.name}
                {users ? <>
                  <small className="detail">{row.blocked ? 'Bloklangan' : row.expiresAt && row.expiresAt <= result.loadedAt
                    ? 'Muddati tugagan' : row.expiresAt ? dates.format(row.expiresAt) + ' gacha' : 'Faol'}</small>
                  <small className="detail">Oxirgi kirish · {row.lastLogin ? dates.format(row.lastLogin) : 'Hali kirmagan'}</small>
                  <small>{row.count} ta ZIP · {formatSize(row.used)} / {formatSize(row.limit || result.quota)}</small>
                </> : <>
                  {row.folder && <small className="detail">{result.folders.find(f => f.id === row.folder)?.name}</small>}
                  {row.shareUntil && <small className="detail">Havola · {dates.format(row.shareUntil)} gacha</small>}
                  <small>{formatSize(row.size)} · {dates.format(new Date(row.date))}</small>
                </>}
              </div>
            </div></td>
            {users ? <td className="used">{row.count} ta ZIP · {formatSize(row.used)} / {formatSize(row.limit || result.quota)}
              <progress aria-label={row.name + ' band joy'} value={row.used} max={row.limit || result.quota}/>
            </td> : <td className="size">{formatSize(row.size)}</td>}
            <td className="date">{dates.format(new Date(row.date))}</td>
            <td><div className="actions">{users
              ? <><button title="Hisob sozlamalari" aria-label={row.name + ' sozlamalari'} onClick={() => show('settings', row)}><Settings2/><span>Sozlash</span></button>
                <button title="Parolni yangilash" aria-label={row.name + ' parolini yangilash'} onClick={() => setModal(row)}>
                <KeyRound/></button></>
              : <>
                <a title="Yuklab olish" aria-label={row.name + ' yuklab olish'} href={'/api/files/' + row.id} download={row.name}><Download/></a>
                <button className={row.shareUntil ? 'linked' : ''} title="Parolli havola" aria-label={row.name + ' havolasi'} onClick={() => show('share', row)}><Link2/></button>
                <button title="Faylni ko‘chirish" aria-label={row.name + ' ko‘chirish'} onClick={() => show('move', row)}><FolderInput/></button>
                <button className="remove" title="O‘chirish" aria-label={row.name + ' o‘chirish'} onClick={() => setModal(row)}><Trash2/></button>
              </>}
            </div></td>
          </tr>)}
          {!result?.rows.length && <tr><td className="empty" colSpan={4}>
            {!result ? 'Yuklanmoqda…' : query.q ? 'Natija topilmadi.' : users ? 'Hali foydalanuvchi yo‘q.' : 'Hali fayl yuklanmagan.'}
          </td></tr>}
        </tbody>
      </table></div>}
    {result?.pages > 1 && <div className="pages">
      <button aria-label="Oldingi sahifa" disabled={result.page <= 1} onClick={() => setQuery({ ...query, page: result.page - 1 })}><ChevronLeft/></button>
      {result.page} / {result.pages}
      <button aria-label="Keyingi sahifa" disabled={result.page >= result.pages} onClick={() => setQuery({ ...query, page: result.page + 1 })}><ChevronRight/></button>
    </div>}
    {modal && <Modal close={close} title={titles[modal.action] || (!users ? 'Fayl o‘chirilsinmi?' : modal.name ? 'Parolni yangilash' : 'Yangi foydalanuvchi')}>
      {modal.action ? <LibraryForm modal={modal} refresh={refresh} result={result}/> : users ? <Credentials creating target={modal.name}
        onSuccess={data => refresh(data.login + (modal.name ? ' paroli yangilandi.' : ' hisobi yaratildi.'))}/>
        : <DeleteForm file={modal} close={close} refresh={refresh}/>}
    </Modal>}
  </main>
}
