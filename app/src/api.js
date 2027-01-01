const unavailable = 'Kirish serveridan javob olinmadi. Keyinroq qayta urining yoki adminga murojaat qiling.'

export async function request(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch('/api/' + path, {
      method, signal, headers: { 'X-ZipBox': '1', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw Error('Serverga ulanib bo‘lmadi. Internet aloqasini tekshiring.', { cause: e })
  }
  const auth = path === 'me' || path === 'login'
  if (response.status === 204 && !auth) return
  const data = await response.json().catch(() => null)
  // A static host can return HTML or even an empty 200 for an API request.
  if (auth && !data) throw Error(unavailable)
  if (!response.ok || !data) {
    if (response.status === 401 && path !== 'login') {
      window.dispatchEvent(new Event('signed-out'))
      if (path === 'me') return { login: null }
    }
    throw Object.assign(Error(data?.error || 'So‘rov bajarilmadi. Qayta urining.'), { status: response.status })
  }
  if (auth && !(path === 'me' && data.login === null) &&
      (typeof data.login !== 'string' || !data.login || typeof data.admin !== 'boolean')) {
    throw Error(unavailable)
  }
  return data
}

export function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/files?name=' + encodeURIComponent(file.name))
    xhr.responseType = 'json'
    xhr.setRequestHeader('X-ZipBox', '1')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) onProgress(e.loaded)
    }
    xhr.onload = () => {
      if (xhr.status === 401) window.dispatchEvent(new Event('signed-out'))
      if (xhr.status === 201 && xhr.response?.id) resolve(xhr.response)
      else reject(Error(xhr.response?.error || 'Fayl yuklanmadi. Qayta urining.'))
    }
    xhr.onerror = () => reject(Error('Aloqa uzildi. Qayta urining.'))
    xhr.send(file)
  })
}

// The static page can load before a sleeping web service is ready.
export async function wake(signal) {
  const deadline = Date.now() + 90_000
  for (;;) {
    try {
      return await request('me', { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
    } catch (error) {
      if (signal.aborted || !navigator.onLine || Date.now() >= deadline ||
          (error.status >= 400 && error.status < 500)) throw error
      await new Promise(resolve => setTimeout(resolve, 3000))
      signal.throwIfAborted()
    }
  }
}

export function keepActive() {
  let lastAction = Date.now()
  let lastPing = lastAction
  function ping() {
    if (document.hidden || !navigator.onLine || Date.now() - lastAction > 10 * 60_000 ||
        Date.now() - lastPing < 9 * 60_000) return
    lastPing = Date.now()
    request('health', { signal: AbortSignal.timeout(60000) }).catch(() => { lastPing = 0 })
  }
  const activity = () => { lastAction = Date.now(); ping() }
  const events = ['pointerdown', 'keydown', 'scroll', 'focus', 'online', 'visibilitychange']
  for (const event of events) window.addEventListener(event, activity, { passive: true })
  const timer = setInterval(ping, 60_000)
  return () => {
    clearInterval(timer)
    for (const event of events) window.removeEventListener(event, activity)
  }
}
