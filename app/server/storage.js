import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, writeFile, rename, link, rm, stat, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  HeadObjectCommand, S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, ListObjectsV2Command,
} from '@aws-sdk/client-s3'

export const missing = e => e.code === 'ENOENT' || e.name === 'NoSuchKey'
export const duplicate = e => e.code === 'EEXIST' || e.$metadata?.httpStatusCode === 412

// Both stores receive server-generated keys. Only JSON records are read into memory.
export function diskStore(root) {
  const path = key => join(root, key)
  return {
    async read(key) {
      return JSON.parse(await readFile(path(key), 'utf8'))
    },
    async write(key, value, createOnly = false) {
      const dest = path(key)
      await mkdir(dirname(dest), { recursive: true })
      const temp = join(root, randomUUID())
      try {
        await writeFile(temp, JSON.stringify(value), { mode: 0o600 })
        if (createOnly) await link(temp, dest)
        else await rename(temp, dest)
      } finally {
        await rm(temp, { force: true })
      }
    },
    async list(prefix) {
      const dir = path(prefix)
      const rows = []
      let names
      try {
        names = await readdir(dir, { recursive: true, withFileTypes: true })
      } catch (e) {
        if (missing(e)) return []
        throw e
      }
      for (const entry of names) {
        if (!entry.isFile()) continue
        const file = join(entry.parentPath, entry.name)
        const { size, mtime } = await stat(file)
        rows.push({ key: file.slice(root.length + 1).replaceAll('\\', '/'), size, date: mtime })
      }
      return rows
    },
    async save(key, source) {
      await mkdir(dirname(path(key)), { recursive: true })
      const temp = join(root, randomUUID())
      try {
        await copyFile(source, temp)
        await rename(temp, path(key))
      } finally {
        await rm(temp, { force: true })
      }
    },
    async archive(key) {
      return { path: path(key) }
    },
    async open(key) {
      const { size } = await stat(path(key))
      return { body: createReadStream(path(key)), size }
    },
    remove: key => rm(path(key), { force: true }),
  }
}

export function r2Store(env) {
  const client = new S3Client({
    region: 'auto', endpoint: env.R2_ENDPOINT,
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const send = (Command, data) => client.send(new Command({ Bucket: env.R2_BUCKET, ...data }))
  const get = Key => send(GetObjectCommand, { Key })
  return {
    async read(Key) {
      const result = await get(Key)
      return JSON.parse(await result.Body.transformToString())
    },
    write: (Key, value, createOnly = false) => send(PutObjectCommand, {
      Key, Body: JSON.stringify(value), ContentType: 'application/json',
      IfNoneMatch: createOnly ? '*' : undefined,
    }),
    async list(Prefix) {
      const rows = []
      let token
      do {
        const page = await send(ListObjectsV2Command, { Prefix, ContinuationToken: token })
        for (const obj of page.Contents || []) {
          rows.push({ key: obj.Key, size: obj.Size, date: obj.LastModified })
        }
        token = page.NextContinuationToken
      } while (token)
      return rows
    },
    save: (Key, source, size) => send(PutObjectCommand, {
      Key, Body: createReadStream(source), ContentLength: size, ContentType: 'application/octet-stream',
    }),
    async archive(Key) {
      const { ContentLength: size } = await send(HeadObjectCommand, { Key })
      return { size, async range(start, end) {
        const { Body } = await send(GetObjectCommand, { Key, Range: 'bytes=' + start + '-' + (end - 1) })
        return Buffer.from(await Body.transformToByteArray())
      } }
    },
    async open(Key) {
      const result = await get(Key)
      return { body: result.Body, size: result.ContentLength }
    },
    remove: Key => send(DeleteObjectCommand, { Key }),
  }
}
