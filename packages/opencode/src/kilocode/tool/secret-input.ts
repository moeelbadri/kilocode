import { Effect, Schema } from "effect"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import * as Tool from "@/tool/tool"
import { Question } from "@/question"

const Parameters = Schema.Struct({
  prompt: Schema.String.annotate({ description: "Prompt shown to the user before entering the secret" }),
  header: Schema.optional(Schema.String).annotate({ description: "Very short label (max 30 chars)" }),
  path: Schema.String.annotate({
    description: "Local file to write the secret to. Written atomically with mode 0600. The value is never returned to the model.",
  }),
  key: Schema.optional(Schema.String).annotate({
    description: "Optional KEY name. When set, writes or updates a KEY=value line in the file instead of replacing it.",
  }),
})

type Meta = {
  path?: string
  key?: string
  ok: boolean
}

const DESCRIPTION = `Prompt the user for a secret through a masked input in the TUI. The entered value is written directly to a local file and is never returned to the model or stored in session history.

Use this for API keys, passwords, tokens, and private credentials instead of asking the user to paste them into chat.

Usage notes:
- Always provide an absolute \`path\` where the secret should be written (mode 0600).
- If multiple secrets are needed, pass \`key\` to write or update a \`KEY=value\` line in the same file.
- Ask the user to confirm or handle the file afterwards; the tool only stores the secret.
- Do not read the destination file after writing it.`

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

async function store(file: string, value: string, key?: string) {
  const target = path.resolve(file)
  await mkdir(path.dirname(target), { recursive: true })
  let content = `${value}\n`
  if (key) {
    let current = ""
    try {
      current = await readFile(target, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
    const line = `${key}=${value}`
    const pattern = new RegExp(`^${escape(key)}=.*$`, "m")
    if (pattern.test(current)) {
      content = current.replace(pattern, () => line)
      if (!content.endsWith("\n")) content += "\n"
    } else {
      content = current && !current.endsWith("\n") ? `${current}\n${line}\n` : `${current}${line}\n`
    }
  }
  const temp = `${target}.${randomUUID()}.tmp`
  await writeFile(temp, content, { mode: 0o600 })
  await chmod(temp, 0o600)
  await rename(temp, target)
  await chmod(target, 0o600)
  return target
}

export const SecretInputTool = Tool.define<typeof Parameters, Meta, Question.Service, "secret_input">(
  "secret_input",
  Effect.gen(function* () {
    const question = yield* Question.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params, ctx) =>
        Effect.gen(function* () {
          const result = yield* question
            .ask({
              sessionID: ctx.sessionID,
              questions: [
                {
                  question: params.prompt,
                  header: params.header ?? "Secret",
                  options: [],
                  custom: true,
                  secret: true,
                },
              ],
              tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
            })
            .pipe(
              Effect.map((answers) => ({ ok: true as const, answers })),
              Effect.catchTag("QuestionRejectedError", () => Effect.succeed({ ok: false as const })),
            )

          if (!result.ok) {
            return {
              title: "Secret input cancelled",
              output: "User cancelled the secret input. Nothing was written.",
              metadata: { ok: false },
            }
          }

          const value = (result.answers.at(0)?.at(0) ?? "").trim()
          if (!value) {
            return {
              title: "Secret input empty",
              output: "User submitted an empty secret. Nothing was written.",
              metadata: { ok: false },
            }
          }

          const target = yield* Effect.tryPromise({
            try: () => store(params.path, value, params.key),
            catch: (error) => error,
          }).pipe(
            Effect.map((path) => ({ ok: true as const, path })),
            Effect.catchCause(() => Effect.succeed({ ok: false as const })),
          )

          if (!target.ok) {
            return {
              title: "Secret input failed",
              output: `Failed to write the secret to ${params.path}.`,
              metadata: { ok: false, path: params.path, key: params.key },
            }
          }

          return {
            title: "Secret stored",
            output: params.key
              ? `Secret stored as ${params.key} in ${target.path}. The value is hidden from the model and session history.`
              : `Secret stored in ${target.path}. The value is hidden from the model and session history.`,
            metadata: { ok: true, path: target.path, key: params.key },
          }
        }).pipe(Effect.orDie),
    }
  }),
)
