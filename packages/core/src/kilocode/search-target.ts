import path from "path"
import { stat } from "node:fs/promises"
import { Effect } from "effect"
import { FSUtil } from "../fs-util"
import { ToolOutputStore } from "../tool-output-store"

export interface Target {
  readonly path: string
  readonly type: "file" | "directory"
  readonly dev: bigint
  readonly ino: bigint
}

const MAX_INO = 0xffff_ffff_ffff_ffffn

const identity = (input: string) => Effect.tryPromise(() => stat(input, { bigint: true }))

export const inspect = Effect.fn("SearchTarget.inspect")(function* (fs: FSUtil.Interface, input: string) {
  const target = yield* fs.realPath(input)
  const info = yield* fs.stat(target)
  const id = yield* identity(target)
  if ((yield* fs.realPath(input)) !== target)
    return yield* Effect.fail(new Error("Search target changed during inspection"))
  const type = info.type === "File" ? "file" : info.type === "Directory" ? "directory" : undefined
  const actual = id.isFile() ? "file" : id.isDirectory() ? "directory" : undefined
  if (!type || type !== actual || id.ino === 0n || id.ino === MAX_INO)
    return yield* Effect.fail(new Error("Search target identity is unavailable"))
  return { path: target, type, dev: id.dev, ino: id.ino } satisfies Target
})

export const validate = Effect.fn("SearchTarget.validate")(function* (fs: FSUtil.Interface, target: Target) {
  const info = yield* fs.stat(target.path)
  const id = yield* identity(target.path)
  const type = info.type === "File" ? "file" : info.type === "Directory" ? "directory" : undefined
  const actual = id.isFile() ? "file" : id.isDirectory() ? "directory" : undefined
  if (type === target.type && actual === target.type && id.dev === target.dev && id.ino === target.ino) return
  yield* Effect.fail(new Error("Search target changed after approval"))
})

export const managed = Effect.fn("SearchTarget.managed")(function* (
  fs: FSUtil.Interface,
  data: string,
  target: Target,
) {
  if (target.type !== "file" || !path.basename(target.path).startsWith("tool_")) return false
  const directory = yield* fs.realPath(path.join(data, ToolOutputStore.MANAGED_DIRECTORY))
  return path.dirname(target.path) === directory
})
