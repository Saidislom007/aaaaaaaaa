import { useEffect, useState } from 'react'
import { ArrowRight, Eye, EyeOff, Folder, LockKeyhole, LogOut, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { request, wake, keepActive } from './api'
import { Alerts, Theme } from './Extras'
import Workspace from './Workspace'
import folder from './assets/folder.svg'
import artwork from './assets/zipbox.webp'
import './App.css'
import './Library.css'
import './Extras.css'

function Brand() {
  return <div className="brand"><img alt="" src={folder}/>ZipBox</div>
}

function Credentials({ onSuccess, target, creating = false }) {
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const body = { login: form.get('login'), password: form.get('password'),
      remember: form.has('remember'), reset: !!target }
    setBusy(true)
    setError('')
    try {
      const data = await request(creating ? 'users' : 'login', { method: 'POST', body })
      onSuccess(data)
    } catch (e) {
      setError(e.message)
    } finally { setBusy(false) }
  }
  return <form onSubmit={submit}>
    <label className="field">Login
      <span className="input"><UserRound/>
        <input name="login" autoComplete={creating ? 'off' : 'username'} required maxLength={32}
          defaultValue={target} readOnly={!!target} placeholder={creating ? 'Login kiriting' : 'Loginingizni kiriting'}/>
      </span>
    </label>
    <div className="field">
      <label htmlFor="pw">{target ? 'Yangi parol' : 'Parol'}</label>
      <div className="input"><LockKeyhole/>
        <input id="pw" name="password" type={visible ? 'text' : 'password'} required maxLength={256}
          autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 8 : 1}
          placeholder={creating ? 'Kamida 8 ta belgi' : 'Parolingizni kiriting'}/>
        <button type="button" className="icon" aria-label={visible ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
          onClick={() => setVisible(!visible)}>{visible ? <EyeOff/> : <Eye/>}</button>
      </div>
    </div>
    {!creating && <label className="remember"><input type="checkbox" name="remember"/>Meni eslab qolish</label>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary submit" disabled={busy}>
      {busy ? 'Kuting…' : creating ? target ? 'Parolni yangilash' : 'Hisob yaratish' : 'Kirish'} <ArrowRight/>
    </button>
  </form>
}

function SignIn({ onSuccess, connectionError }) {
  return <main className="center">
    <div className="login-panel">
      <section className="login-form">
        <Brand/>
        <h1>Tizimga kirish</h1>
        {connectionError ? <>
          <p className="error" role="alert">{connectionError}</p>
          <button className="primary submit" onClick={() => window.location.reload()}>Qayta tekshirish</button>
        </> : <>
          <p>Login va parolingizni kiriting.</p>
          <Credentials onSuccess={onSuccess}/>
          <div className="hint"><ShieldCheck/>Kirish ma’lumotlarini admin beradi</div>
        </>}
      </section>
      <aside>
        <img src={artwork} alt=""/>
        <div><h2>ZIP fayllaringiz bir joyda</h2><p>Umumiy saqlash hajmi <b>10 GB</b></p></div>
      </aside>
    </div>
  </main>
}

function Dashboard({ user, onLogout }) {
  const [tab, setTab] = useState('files')
  const [error, setError] = useState('')
  async function logout() {
    try {
      await request('logout', { method: 'POST' })
      onLogout()
    } catch (e) { setError(e.message) }
  }
  return <>
    <header><div className="bar">
      <Brand/>
      <nav>
        <button aria-pressed={tab === 'files'} onClick={() => setTab('files')}><Folder/>Fayllarim</button>
        {user.admin && <button aria-pressed={tab === 'users'} onClick={() => setTab('users')}>
          <UsersRound/>Foydalanuvchilar</button>}
      </nav>
      <div className="account"><UserRound/><span>{user.login}</span>
        <Alerts admin={user.admin}/><Theme/>
        <button type="button" className="icon" title="Chiqish" aria-label="Chiqish" onClick={logout}><LogOut/></button>
      </div>
    </div></header>
    {error && <p className="error" role="alert">{error}</p>}
    <div hidden={tab !== 'files'}>
      <Workspace login={user.login} tab="files" Credentials={Credentials}/>
    </div>
    {tab === 'users' && <Workspace login={user.login} tab="users" Credentials={Credentials}/>}
  </>
}

function Shared({ login, token }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const password = new FormData(event.currentTarget).get('password')
    try {
      const result = await request('shared', { method: 'POST', body: { login, token, password } })
      setName(result.name)
      window.location.assign('/api/download/' + result.ticket)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  return <main className="center"><section className="login-form shared">
    <Brand/><h1>ZIP yuklab olish</h1>
    <p>Fayl egasi bergan parolni kiriting.</p>
    <form onSubmit={submit}>
      <label className="field">Havola paroli<span className="input"><LockKeyhole/>
        <input type="password" name="password" required maxLength={256} autoComplete="off"/>
      </span></label>
      {error && <p className="error" role="alert">{error}</p>}
      {name && <p role="status">{name}</p>}
      <button className="primary submit" disabled={busy}>{busy ? 'Tekshirilmoqda…' : 'Yuklab olish'}</button>
    </form>
    <a className="hint" href="/">ZipBox’ga o‘tish</a>
  </section></main>
}

export default function App() {
  const [hash, setHash] = useState(window.location.hash)
  const [waiting, setWaiting] = useState(false)
  const share = /^#share\/([\w.-]+)\/([a-f0-9]{64})$/.exec(hash)
  const [user, setUser] = useState(undefined)
  const [connectionError, setConnectionError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const logout = () => setUser(null)
    window.addEventListener('signed-out', logout)
    const stop = keepActive()
    const timer = setTimeout(() => setWaiting(true), 1800)
    const onHash = () => setHash(window.location.hash)
    window.addEventListener('hashchange', onHash)
    wake(controller.signal).then(data => {
      if (!controller.signal.aborted) setUser(data.login ? data : null)
    }).catch(error => {
      if (!controller.signal.aborted) setConnectionError(error.message)
    }).finally(() => clearTimeout(timer))
    return () => {
      stop()
      clearTimeout(timer)
      window.removeEventListener('hashchange', onHash)
      controller.abort()
      window.removeEventListener('signed-out', logout)
    }
  }, [])
  if (connectionError) return <SignIn connectionError={connectionError}/>
  if (user === undefined) return <main className="center"><div className="waking">
    <Brand/><progress aria-label="Ulanmoqda"/>
    {waiting && <p role="status">Server uyg‘onmoqda. Ulanish bir daqiqagacha vaqt olishi mumkin.</p>}
  </div></main>
  if (share) return <><Theme/><Shared key={hash} login={share[1]} token={share[2]}/></>
  return user ? <Dashboard user={user} onLogout={() => setUser(null)}/> : <><Theme/><SignIn onSuccess={setUser}/></>
}
