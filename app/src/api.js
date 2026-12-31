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
  if (response.status === 204) return
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    if (response.status === 401 && path !== 'login') window.dispatchEvent(new Event('signed-out'))
    throw Error(data?.error || 'So‘rov bajarilmadi. Qayta urining.')
  }
  return data
}

export function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/files?name=' + encodeURIComponent(file.name))
    xhr.responseType = 'json'
    xhr.setRequestHeader('X-ZipBox', '1')
    xhr.setRequestHeader('Content-Type', 'application/zip')
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) onProgress(Math.floor(e.loaded * 100 / e.total))
    }
    xhr.onload = () => {
      if (xhr.status === 401) window.dispatchEvent(new Event('signed-out'))
      if (xhr.status === 201) resolve()
      else reject(Error(xhr.response?.error || 'Fayl yuklanmadi. Qayta urining.'))
    }
    xhr.onerror = () => reject(Error('Aloqa uzildi. Qayta urining.'))
    xhr.send(file)
  })
}
