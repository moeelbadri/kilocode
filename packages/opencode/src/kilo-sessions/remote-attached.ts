// Persist the remote-owned sessions this host attached so a restart can
// re-announce them on the relay. Scoped by owner and launch directory so a
// different account or host instance cannot claim another host's sessions.
import { createHash } from "node:crypto"
import { Effect } from "effect"
import type { Storage } from "@/storage/storage"

const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const prefix = (owner: string, directory: string) => ["remote-attached", hash(owner), hash(directory)]
const key = (owner: string, directory: string, sessionId: string) => [...prefix(owner, directory), sessionId]

export namespace RemoteAttached {
  export function read(storage: Storage.Interface, owner: string, directory: string) {
    const base = prefix(owner, directory)
    return storage.list(base).pipe(
      Effect.map((keys) =>
        keys.flatMap((key) => {
          if (key.length !== base.length + 1) return []
          const id = key.at(-1)
          return id ? [id] : []
        }),
      ),
      Effect.orElseSucceed(() => []),
    )
  }

  export function write(storage: Storage.Interface, owner: string, directory: string, sessionId: string) {
    return storage.write(key(owner, directory, sessionId), { id: sessionId, at: Date.now() }).pipe(Effect.ignore)
  }

  export function remove(storage: Storage.Interface, owner: string, directory: string, sessionId: string) {
    return storage.remove(key(owner, directory, sessionId)).pipe(Effect.ignore)
  }
}
