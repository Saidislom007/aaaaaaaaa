import { useEffect, useState } from 'react'
import { ArrowRight, Eye, EyeOff, Folder, LockKeyhole, LogOut, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { request } from './api'
import Workspace from './Workspace'
import folder from './assets/folder.svg'
import artwork from './assets/zipbox.webp'
import './App.css'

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

function SignIn({ onSuccess }) {
  return <main className="center">
    <div className="login-panel">
      <section className="login-form">
        <Brand/>
        <h1>Tizimga kirish</h1>
        <p>Login va parolingizni kiriting.</p>
        <Credentials onSuccess={onSuccess}/>
        <div className="hint"><ShieldCheck/>Kirish ma’lumotlarini admin beradi</div>
      </section>
      <aside>
        <img src={artwork} alt=""/>
        <div><h2>ZIP fayllaringiz bir joyda</h2><p>Har bir fayl uchun <b>100 MB</b> gacha</p></div>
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
        <button type="button" className="icon" title="Chiqish" aria-label="Chiqish" onClick={logout}><LogOut/></button>
      </div>
    </div></header>
    {error && <p className="error" role="alert">{error}</p>}
    <Workspace key={tab} tab={tab} Credentials={Credentials}/>
  </>
}

export default function App() {
  const [user, setUser] = useState(undefined)
  useEffect(() => {
    const controller = new AbortController()
    const logout = () => setUser(null)
    window.addEventListener('signed-out', logout)
    request('me', { signal: controller.signal }).then(data => setUser(data.login ? data : null)).catch(() => {
      if (!controller.signal.aborted) logout()
    })
    return () => {
      controller.abort()
      window.removeEventListener('signed-out', logout)
    }
  }, [])
  if (user === undefined) return <main className="center"><Brand/></main>
  return user ? <Dashboard user={user} onLogout={() => setUser(null)}/> : <SignIn onSuccess={setUser}/>
}
