import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, CloudUpload, Download, KeyRound,
  Plus, Search, Trash2, UserRound, X, FolderPlus, FolderInput, Link2, Settings2, Pencil, Folder, RotateCcw, Eye } from 'lucide-react'
import { request, upload } from './api'
import { uploadParts, cancelUpload, waitForNetwork } from './uploadParts'

import { Modal, Preview } from './Extras'
import LibraryForm from './LibraryForm'

const dates = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' })

function formatSize(n) {
  if (n >= 1e6 && n < 1e9 && n % 1e6 === 0) return n / 1e6 + ' MB'
  if (n >= 1e9) return Math.floor(n / 1e7) / 100 + ' GB'
  if (n < 1000) return n + ' B'
  return n < 1e6 ? (n / 1000).toFixed(1) + ' KB' : (n / 1e6).toFixed(1) + ' MB'
}

const folderHint = 'Papkani avval ZIP yoki RAR qilib siqing, keyin arxivni yuklang.'
const zipFile = name => /\.zip$/i.test(name)

function FileBadge({ name }) {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toUpperCase() || 'FAYL'
  return <span aria-hidden="true" className="file-badge" data-kind={ext}>{ext}</span>
}

function Uploader({ refresh, storage, login, folder }) {
  const input = useRef(null)
  const controller = useRef(null)
  const batch = useRef(null)
  const [failures, setFailures] = useState([])
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const changed = () => setOnline(navigator.onLine)
    window.addEventListener('online', changed)
    window.addEventListener('offline', changed)
    return () => {
      window.removeEventListener('online', changed)
      window.removeEventListener('offline', changed)
      batch.current = null
    }
  }, [])
  const [drag, setDrag] = useState(false)
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => () => controller.current?.abort(), [])
  async function drop(event) {
    event.preventDefault()
    setDrag(false)
    const transfer = event.dataTransfer
    const files = Array.from(transfer.files)
    const items = Array.from(transfer.items || []).filter(item => item.kind === 'file')
    // Read entries while the browser still provides access to the drop event.
    const folders = await Promise.all(items.map(async item => {
      const entry = item.getAsEntry?.() || item.webkitGetAsEntry?.()
      if (entry) return entry.isDirectory
      try { return (await item.getAsFileSystemHandle?.())?.kind === 'directory' }
      catch { return false }
    }))
    if (folders.some(Boolean) && files.length !== items.length) {
      setFailures([folderHint])
      return
    }
    enqueue(files.filter((_, index) => !folders[index]), folders.some(Boolean))
  }
  function enqueue(files, containsFolder = false) {
    setDrag(false)
    if (batch.current) return
    const items = Array.from(files).filter(file => !file.webkitRelativePath)
    setFailures(containsFolder || items.length < files.length ? [folderHint] : [])
    setError('')
    if (!items.length) return
    batch.current = { items, index: 0, folder, done: 0 }
    void send()
  }
  function next() {
    const current = batch.current
    if (!current) return
    current.index++
    if (current.index < current.items.length) return send()
    batch.current = null
    setJob(null)
    refresh(current.done + ' / ' + current.items.length + ' ta fayl yuklandi.', undefined, true)
  }
  async function send(resume = false) {
    const current = batch.current
    if (!current) return
    const file = current.items[current.index]
    const skip = message => {
      setFailures(previous => [...previous, file.name + ' · ' + message])
      queueMicrotask(next)
    }
    if (zipFile(file.name) && file.size < 22) return skip('Yaroqli ZIP fayl tanlang.')
    if (!file.size) {
      try { await file.arrayBuffer() }
      catch { return skip(folderHint) }
    }
    if (file.size > storage.maxFileSize) return skip('Bitta fayl hajmi ' + formatSize(storage.maxFileSize) + ' dan oshmasligi kerak.')
    if (file.size > storage.limit) return skip('Fayl sizga ajratilgan joydan katta.')
    const parts = storage.partSize && file.size > storage.partSize
    const destination = current.folder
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
    setJob({ file, parts, position: current.index + 1, total: current.items.length, bytes: resume ? job.bytes : 0 })
    setError('')
    let result
    try {
      if (!navigator.onLine) await waitForNetwork(signal)
      result = parts ? await uploadParts(file, progress, login, signal) : await upload(file, progress)
    } catch (e) {
      if (batch.current !== current) return
      if (signal.aborted || (parts && ![400, 403, 413, 507].includes(e.status))) {
        if (!signal.aborted) setError(e.message)
        update({ paused: true, pausing: false })
        return
      }
      return skip(e.message)
    }
    current.done++
    if (destination) {
      try { await request('files/' + result.id + '/move', { method: 'POST', body: { folder: destination } }) }
      catch { setFailures(previous => [...previous, file.name + ' · Fayl «Barchasi» bo‘limiga saqlandi.']) }
    }
    next()
  }
  async function cancel() {
    setJob({ ...job, cancelling: true })
    try {
      await cancelUpload(login, job.file)
      setError('')
      next()
    } catch (e) { setJob(job); setError(e.message) }
  }
  const status = job?.paused ? 'Pauzada' : !online ? 'Internet kutilmoqda…' : job?.bytes === job?.file.size ? 'Saqlanmoqda…'
    : job?.pausing ? 'Bo‘lak tugashi kutilmoqda…' : 'Yuklanmoqda'
  return <>
    <div className={drag ? 'drop drag' : 'drop'}
      onDragOver={e => { e.preventDefault(); setDrag(true) }}
      onDragLeave={() => setDrag(false)}
      onDrop={drop}>
      <CloudUpload/>
      {job ? <div>
        <strong>{job.total > 1 && job.position + '/' + job.total + ' · '}{status} · {job.file.size ? Math.floor(100 * job.bytes / job.file.size) : 100}%</strong>
        <progress aria-label="Yuklangan hajm" max={job.file.size || 1} value={job.file.size ? job.bytes : 1}/>
        <span>{job.file.name} · {formatSize(job.bytes)} / {formatSize(job.file.size)}</span>
        {!job.paused && job.bytes < job.file.size && <span>{job.speed}</span>}
      </div> : <div>
        <strong>Fayllarni shu yerga tashlang</strong>
        <span>Barcha formatlar · Har bir fayl uchun {formatSize(storage.maxFileSize)} gacha</span>
        <span>Jami {formatSize(storage.quota)} · {formatSize(storage.available)} bo‘sh</span>
        {storage.limit < storage.quota && <span>Shaxsiy limit · {formatSize(storage.ownUsed)} / {formatSize(storage.limit)}</span>}
      </div>}
      <input hidden multiple type="file" ref={input}
        onChange={e => { enqueue(e.target.files); e.target.value = '' }}/>
      {!job ? <button className="outline" onClick={() => input.current.click()}>Fayllarni tanlash</button>
        : job.paused ? <section className="actions">
          <button className="outline" disabled={job.cancelling} onClick={() => send(true)}>Davom etish</button>
          <button className="icon remove" title="Bekor qilish" aria-label="Yuklashni bekor qilish" disabled={job.cancelling} onClick={cancel}><X/></button>
        </section> : job.parts && job.bytes < job.file.size && <button className="outline" disabled={job.pausing}
          onClick={() => { controller.current.abort(); setJob({ ...job, pausing: true }) }}>Pauza</button>}
    </div>
    <p className="resume-note">{folderHint} Bir nechta faylni birdan tanlashingiz mumkin.</p>
    {job?.parts && <p className="resume-note">Aloqa uzilsa, 24 soat ichida shu brauzerda faylni qayta tanlang.</p>}
    {failures.length > 0 && <ul className="error failures">{failures.map((text, i) => <li key={i}>{text}</li>)}</ul>}
    {error && <p className="error" role="alert">{error}</p>}
  </>
}

function DeleteForm({ file, refresh, close, permanent, restoring }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    try {
      if (restoring) {
        await request('trash/' + file.id + '/restore', { method: 'POST' })
        refresh('Fayl tiklandi.')
      } else {
        await request((permanent ? 'trash/' : 'files/') + file.id, { method: 'DELETE' })
        refresh(permanent ? 'Fayl butunlay o‘chirildi.' : 'Fayl korzinkaga ko‘chirildi.')
      }
    } catch (e) { setError(e.message); setBusy(false) }
  }
  return <>
    <p><b>{file.name}</b></p>
    <p>{restoring ? 'Fayl avvalgi joyiga qaytariladi. Eski havolalar yopiq qoladi.'
      : permanent ? 'Fayl butunlay o‘chiriladi. Bu amalni bekor qilib bo‘lmaydi.'
      : 'Havola bekor qilinadi. Faylni korzinkadan 7 kun ichida tiklashingiz mumkin.'}</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions">
      <button className="secondary" onClick={close}>Bekor qilish</button>
      <button className={restoring ? 'primary' : 'primary danger'} onClick={remove} disabled={busy}>
        {restoring ? 'Tiklash' : permanent ? 'O‘chirish' : 'Korzinkaga'}</button>
    </div>
  </>
}

const titles = { folder: 'Papka', removeFolder: 'Papka o‘chirilsinmi?', move: 'Faylni ko‘chirish',
  settings: 'Hisob sozlamalari', share: 'Parolli havola' }

function Stats({ result }) {
  return <><section className="stats" aria-label="Umumiy statistika">
    <div>Band joy<strong>{formatSize(result.used)} / {formatSize(result.quota)}</strong>
      <progress aria-label="Band joy" value={result.used} max={result.quota}/></div>
    <div>Foydalanuvchilar<strong>{result.totalUsers}</strong></div>
    <div>Fayllar<strong>{result.totalFiles}</strong></div>
  </section>
  {!!result.leaders?.length && <section className="usage">
    <h2>Xotira sarfi</h2>
    <p>Eng ko‘p joy egallagan hisoblar · Korzinka ham hisobga olinadi</p>
    {result.leaders.map(row => <div key={row.name}>
      <b>{row.name}</b><progress aria-label={row.name + ' xotira sarfi'} max={result.leaders[0].used} value={row.used}/>
      <span>{formatSize(row.used)}</span>
    </div>)}
  </section>}</>
}

export default function Workspace({ tab, Credentials, login }) {
  const users = tab === 'users'
  const [query, setQuery] = useState({ q: '', page: 1, sort: 'date', order: 'desc' })
  const [result, setResult] = useState(null)
  const [modal, setModal] = useState(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const close = () => setModal(null)
  const trash = query.trash === '1'
  const switchTrash = () => setQuery({ page: 1, sort: 'date', order: 'desc', q: '', trash: trash ? '0' : '1' })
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
        if (!controller.signal.aborted) setError(e.message)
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
      <strong>Vaqtinchalik saqlash.</strong> Server uyquga ketganda yoki qayta ishga tushganda fayllar va yangi foydalanuvchi hisoblari o‘chadi. Fayllaringiz nusxasini saqlang.
    </p>}
    <div className="title">
      <h1>{users ? 'Foydalanuvchilar' : trash ? 'Korzinka' : 'Fayllarim'}</h1>
      {users && result && <button className="primary" onClick={() => setModal({})}><Plus/>Yangi foydalanuvchi</button>}
      {!users && result && <section className="title-actions">
        <button className="secondary" onClick={switchTrash}>{trash ? <><Folder/>Fayllarim</> : <><Trash2/>Korzinka · {result.trashCount}</>}</button>
        {!trash && <button className="secondary" onClick={() => show('folder')}><FolderPlus/>Yangi papka</button>}
      </section>}
    </div>
    {users && result && <Stats result={result}/>}
    {!users && result && <>
      <div hidden={trash}><Uploader login={login} folder={query.folder || ''} refresh={refresh} storage={result}/></div>
      {trash ? <p className="storage-warning">Fayllar 7 kundan keyin butunlay o‘chiriladi. Ungacha xotirada joy egallaydi.</p> : <section className="folders" aria-label="Papkalar">
        <button aria-pressed={!query.folder} onClick={() => refresh('', '')}>Barchasi · {result.count}</button>
        {result.folders.map(f => <button key={f.id} aria-pressed={query.folder === f.id}
          onClick={() => refresh('', f.id)}><Folder/>{f.name} · {f.count}</button>)}
        {current && <>
          <button className="icon" title="Papka nomini o‘zgartirish" aria-label="Papka nomini o‘zgartirish" onClick={() => show('folder', current)}><Pencil/></button>
          <button className="icon remove" title="Papkani o‘chirish" aria-label="Papkani o‘chirish" onClick={() => show('removeFolder', current)}><Trash2/></button>
        </>}
      </section>}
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
            <td className="name"><div>{users ? <UserRound/> : <FileBadge name={row.name}/>}
              <div>{users || trash || !zipFile(row.name) ? <bdi>{row.name}</bdi> :
                <button className="preview" title="ZIP tarkibini ko‘rish" onClick={() => show('preview', row)}><bdi>{row.name}</bdi><Eye/></button>}
                {trash && <small className="detail">Tiklash muddati · {dates.format(row.until)}</small>}
                {users ? <>
                  <small className="detail">{row.blocked ? 'Bloklangan' : row.expiresAt && row.expiresAt <= result.loadedAt
                    ? 'Muddati tugagan' : row.expiresAt ? dates.format(row.expiresAt) + ' gacha' : 'Faol'}</small>
                  <small className="detail">Oxirgi kirish · {row.lastLogin ? dates.format(row.lastLogin) : 'Hali kirmagan'}</small>
                  <small>{row.count} ta fayl · {formatSize(row.used)} / {formatSize(row.limit || result.quota)}</small>
                </> : <>
                  {row.folder && <small className="detail">{result.folders.find(f => f.id === row.folder)?.name}</small>}
                  {row.shareUntil && <small className="detail">Havola · {dates.format(row.shareUntil)} gacha</small>}
                  <small>{formatSize(row.size)} · {dates.format(new Date(row.date))}</small>
                </>}
              </div>
            </div></td>
            {users ? <td className="used">{row.count} ta fayl · {formatSize(row.used)} / {formatSize(row.limit || result.quota)}
              <progress aria-label={row.name + ' band joy'} value={row.used} max={row.limit || result.quota}/>
            </td> : <td className="size">{formatSize(row.size)}</td>}
            <td className="date">{dates.format(new Date(row.date))}</td>
            <td><div className="actions">{users
              ? <><button title="Hisob sozlamalari" aria-label={row.name + ' sozlamalari'} onClick={() => show('settings', row)}><Settings2/><span>Sozlash</span></button>
                <button title="Parolni yangilash" aria-label={row.name + ' parolini yangilash'} onClick={() => setModal(row)}>
                <KeyRound/></button></>
              : trash ? <>
                <button title="Tiklash" aria-label={row.name + ' tiklash'} onClick={() => setModal({ ...row, restoring: true })}><RotateCcw/><span>Tiklash</span></button>
                <button title="Butunlay o‘chirish" className="remove" aria-label={row.name + ' butunlay o‘chirish'} onClick={() => setModal(row)}><Trash2/></button>
              </> : <>
                <a title="Yuklab olish" aria-label={row.name + ' yuklab olish'} href={'/api/files/' + row.id} download={row.name}><Download/></a>
                <button className={row.shareUntil ? 'linked' : ''} title="Parolli havola" aria-label={row.name + ' havolasi'} onClick={() => show('share', row)}><Link2/></button>
                <button title="Faylni ko‘chirish" aria-label={row.name + ' ko‘chirish'} onClick={() => show('move', row)}><FolderInput/></button>
                <button className="remove" title="Korzinkaga" aria-label={row.name + ' korzinkaga'} onClick={() => setModal(row)}><Trash2/></button>
              </>}
            </div></td>
          </tr>)}
          {!result?.rows.length && <tr><td className="empty" colSpan={4}>
            {!result ? 'Yuklanmoqda…' : query.q ? 'Natija topilmadi.' : users ? 'Hali foydalanuvchi yo‘q.' : trash ? 'Korzinka bo‘sh.' : 'Hali fayl yuklanmagan.'}
          </td></tr>}
        </tbody>
      </table></div>}
    {result?.pages > 1 && <div className="pages">
      <button aria-label="Oldingi sahifa" disabled={result.page <= 1} onClick={() => setQuery({ ...query, page: result.page - 1 })}><ChevronLeft/></button>
      {result.page} / {result.pages}
      <button aria-label="Keyingi sahifa" disabled={result.page >= result.pages} onClick={() => setQuery({ ...query, page: result.page + 1 })}><ChevronRight/></button>
    </div>}
    {modal && <Modal close={close} wide={modal.action === 'preview'} title={titles[modal.action] || (!users ?
      modal.action === 'preview' ? 'ZIP tarkibi' : modal.restoring ? 'Fayl tiklansinmi?' : trash ? 'Butunlay o‘chirilsinmi?' : 'Korzinkaga ko‘chirilsinmi?' : modal.name ? 'Parolni yangilash' : 'Yangi foydalanuvchi')}>
      {modal.action === 'preview' ? <Preview file={modal.row} formatSize={formatSize}/> : modal.action ? <LibraryForm modal={modal} refresh={refresh} result={result}/> : users ? <Credentials creating target={modal.name}
        onSuccess={data => refresh(data.login + (modal.name ? ' paroli yangilandi.' : ' hisobi yaratildi.'))}/>
        : <DeleteForm permanent={trash} restoring={modal.restoring} file={modal} close={close} refresh={refresh}/>}
    </Modal>}
  </main>
}
