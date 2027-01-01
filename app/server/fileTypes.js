// Storage keys encode a single file name. Never accept a client-supplied path.
export const validFileName = name => typeof name === 'string' && name.trim().length > 0 &&
  name !== '.' && name !== '..' && !/[\\/:*?"<>|\p{Cc}]/u.test(name) && Buffer.byteLength(name) <= 150

export const isZip = name => /\.zip$/i.test(name)

// User uploads are attachments. Avoid serving active content under the site origin.
export function fileType(name) {
  if (isZip(name)) return 'application/zip'
  if (/\.rar$/i.test(name)) return 'application/vnd.rar'
  return 'application/octet-stream'
}
