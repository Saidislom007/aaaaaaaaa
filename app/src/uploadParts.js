import { request } from './api'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function sendPart(path, offset, blob, progress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/' + path + '?offset=' + offset)
    xhr.responseType = 'json'
    xhr.setRequestHeader('X-ZipBox', '1')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = e => progress(offset + e.loaded)
    const retry = () => resolve(null)
    xhr.onerror = retry
    xhr.ontimeout = retry
    xhr.onload = () => {
      if (xhr.status === 401) window.dispatchEvent(new Event('signed-out'))
      if (xhr.status >= 500 || xhr.status === 409) return retry()
      if (xhr.status !== 200) return reject(Error(xhr.response?.error || 'Bo‘lak yuklanmadi.'))
      resolve(xhr.response)
    }
    xhr.send(blob)
  })
}

export async function uploadParts(file, onProgress) {
  const { token, partSize } = await request('uploads', {
    method: 'POST', body: { name: file.name, size: file.size },
  })
  const path = 'uploads/' + token
  let offset = 0
  let retries = 0
  try {
    while (offset < file.size) {
      const part = file.slice(offset, offset + partSize)
      let result = await sendPart(path, offset, part, bytes => onProgress(Math.floor(bytes * 100 / file.size)))
      if (!result) {
        if (++retries > 4) throw Error('Aloqa uzildi. Faylni qayta yuklang.')
        await pause(1000 * retries)
        result = await request(path)
      }
      if (result.offset > offset) retries = 0
      offset = result.offset
    }
    onProgress(100)
    for (;;) {
      const result = await request(path)
      if (result.id) return
      if (!result.verifying) throw Error('Yuklash yakunlanmadi. Qayta urinib ko‘ring.')
      await pause(1800)
    }
  } catch (error) {
    await request(path, { method: 'DELETE' }).catch(() => {})
    throw error
  }
}
