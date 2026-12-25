import { describe, expect } from "bun:test"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Effect, Fiber, Queue } from "effect"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Agent } from "../../src/agent/agent"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { SecretInputTool } from "../../src/kilocode/tool/secret-input"
import { Question } from "../../src/question"
import { MessageID, SessionID } from "../../src/session/schema"
import { Truncate } from "@/tool/truncate"
import { testEffect } from "../lib/effect"

const ctx = {
  sessionID: SessionID.make("ses_test-session"),
  messageID: MessageID.make("msg_test-message"),
  callID: "test-call",
  agent: "test-agent",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

const it = testEffect(
  LayerNode.compile(LayerNode.group([Question.node, EventV2Bridge.node, Truncate.node, Agent.node])),
)

const pending = Effect.fn("SecretInputTest.pending")(function* (question: Question.Interface) {
  const events = yield* EventV2Bridge.Service
  const asked = yield* Queue.unbounded<void>()
  const off = yield* events.listen((event) => {
    if (event.type === Question.Event.Asked.type) Queue.offerUnsafe(asked, undefined)
    return Effect.void
  })
  yield* Effect.addFinalizer(() => off)

  for (;;) {
    const item = (yield* question.list())[0]
    if (item) return item
    yield* Queue.take(asked).pipe(Effect.timeout("2 seconds"))
  }
})

describe("tool.secret_input", () => {
  it.instance("writes the secret to a 0600 file and never returns it to the model", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const toolInfo = yield* SecretInputTool
      const tool = yield* toolInfo.init()
      const dir = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "secret-input-")))
      yield* Effect.addFinalizer(() => Effect.promise(() => rm(dir, { recursive: true, force: true })))
      const file = path.join(dir, "secrets.env")
      const secret = "sk-super-secret-value-123"

      const fiber = yield* tool
        .execute({ prompt: "Paste the tokenrouter key", header: "TokenRouter", path: file, key: "tokenrouter" }, ctx)
        .pipe(Effect.forkScoped)
      const item = yield* pending(question)
      expect(item.questions[0]?.secret).toBe(true)
      expect(item.questions[0]?.options).toEqual([])

      yield* question.reply({ requestID: item.id, answers: [[secret]] })
      const result = yield* Fiber.join(fiber)

      expect(result.metadata).toMatchObject({ ok: true, path: file, key: "tokenrouter" })
      expect(result.output).not.toContain(secret)
      expect(result.title).toBe("Secret stored")
      expect(yield* Effect.promise(() => readFile(file, "utf8"))).toBe(`tokenrouter=${secret}\n`)
    }),
  )

  it.instance("updates an existing key in place", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const toolInfo = yield* SecretInputTool
      const tool = yield* toolInfo.init()
      const dir = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "secret-input-")))
      yield* Effect.addFinalizer(() => Effect.promise(() => rm(dir, { recursive: true, force: true })))
      const file = path.join(dir, "secrets.env")
      const { writeFile } = yield* Effect.promise(() => import("node:fs/promises"))
      yield* Effect.promise(() => writeFile(file, "other=1\ntokenrouter2=old\n", { mode: 0o600 }))

      const fiber = yield* tool
        .execute({ prompt: "Paste the tokenrouter2 key", path: file, key: "tokenrouter2" }, ctx)
        .pipe(Effect.forkScoped)
      const item = yield* pending(question)
      yield* question.reply({ requestID: item.id, answers: [["sk-new-value"]] })
      const result = yield* Fiber.join(fiber)

      expect(result.output).not.toContain("sk-new-value")
      expect(yield* Effect.promise(() => readFile(file, "utf8"))).toBe("other=1\ntokenrouter2=sk-new-value\n")
    }),
  )

  it.instance("redacts secret answers from replied session events", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const toolInfo = yield* SecretInputTool
      const tool = yield* toolInfo.init()
      const events = yield* EventV2Bridge.Service
      const replied = yield* Queue.unbounded<unknown>()
      const off = yield* events.listen((event) => {
        if (event.type === Question.Event.Replied.type) Queue.offerUnsafe(replied, event)
        return Effect.void
      })
      yield* Effect.addFinalizer(() => off)
      const dir = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "secret-input-")))
      yield* Effect.addFinalizer(() => Effect.promise(() => rm(dir, { recursive: true, force: true })))

      const fiber = yield* tool
        .execute({ prompt: "Paste the key", path: path.join(dir, "s.env") }, ctx)
        .pipe(Effect.forkScoped)
      const item = yield* pending(question)
      yield* question.reply({ requestID: item.id, answers: [["sk-hidden-event-value"]] })
      yield* Fiber.join(fiber)

      const event = yield* Queue.take(replied).pipe(Effect.timeout("2 seconds"))
      expect(JSON.stringify(event)).not.toContain("sk-hidden-event-value")
      expect(JSON.stringify(event)).toContain("<redacted>")
    }),
  )

  it.instance("writes nothing when the user rejects the prompt", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const toolInfo = yield* SecretInputTool
      const tool = yield* toolInfo.init()
      const dir = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "secret-input-")))
      yield* Effect.addFinalizer(() => Effect.promise(() => rm(dir, { recursive: true, force: true })))
      const file = path.join(dir, "secrets.env")

      const fiber = yield* tool
        .execute({ prompt: "Paste the tokenrouter key", path: file }, ctx)
        .pipe(Effect.forkScoped)
      const item = yield* pending(question)
      yield* question.reject(item.id)
      const result = yield* Fiber.join(fiber)

      expect(result.metadata).toMatchObject({ ok: false })
      expect(result.output).toContain("cancelled")
      const exists = yield* Effect.promise(() =>
        readFile(file, "utf8").then(
          () => true,
          () => false,
        ),
      )
      expect(exists).toBe(false)
    }),
  )
})
