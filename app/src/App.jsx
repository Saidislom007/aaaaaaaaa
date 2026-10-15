import { useState } from 'react'
import './App.css'

function App() {
  const [password, setPassword] = useState('')
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [error, setError] = useState(false)


  const CORRECT_PASSWORD = 's.142'

  const handleLogin = (e) => {
    e.preventDefault()
    if (password === CORRECT_PASSWORD) {
      setIsAuthenticated(true)
      setError(false)
    } else {
      setError(true)
      setIsAuthenticated(false)
    }
  }

  return (
    <div className="container">
      <h1>Faylni Yuklab Olish</h1>
      
      {!isAuthenticated ? (
        <form onSubmit={handleLogin} className="password-form">
          <p>Ushbu ZIP arxivini yuklab olish uchun parolni kiriting:</p>
          <input
            type="password"
            placeholder="Parolni kiriting..."
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="password-input"
          />
          {error && <span className="error-text">Parol noto'g'ri! Qaytadan urinib ko'ring.</span>}
          <button type="submit" className="submit-btn">
            Tasdiqlash
          </button>
        </form>
      ) : (
        <div className="success-box">
          <p>Parol to'g'ri! Endi faylni yuklab olishingiz mumkin:</p>
          <a href="/tdata2.rar" className="download-btn" download>
            Yuklab Olish (.rar)
          </a>
        </div>
      )}
    </div>
  )
}

export default App