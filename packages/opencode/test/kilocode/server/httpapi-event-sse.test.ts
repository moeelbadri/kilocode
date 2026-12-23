import { afterEach, describe, expect } from "bun:test"
import { connect } from "node:net"
import { Effect } from "effect"
import { HttpServer } from "effect/unstable/http"
import { GlobalBus } from "../../../src/bus/global"
import { EventPaths } from "../../../src/server/routes/instance/httpapi/groups/event"
import { resetDatabase } from "../../fixture/db"
import { disposeAllInstances, TestInstance } from "../../fixture/fixture"
import { pollWithTimeout, testEffect } from "../../lib/effect"
import { httpApiLayer } from "../../server/httpapi-layer"

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const it = testEffect(httpApiLayer)

const open = (host: string, port: number, directory: string) =>
  Effect.acquireRelease(
    Effect.callback<ReturnType<typeof connect>>((resume) => {
      const socket = connect({ host, port })
      socket.once("connect", () => {
        socket.write(
          [
            `GET ${EventPaths.event} HTTP/1.1`,
            `Host: ${host}:${port}`,
            `x-kilo-directory: ${directory}`,
            "Accept: text/event-stream",
            "",
            "",
          ].join("\r\n"),
        )
        resume(Effect.succeed(socket))
      })
      socket.once("error", (err) => resume(Effect.die(err)))
      return Effect.sync(() => socket.destroy())
    }),
    (socket) => Effect.sync(() => socket.destroy()),
  )

describe("instance SSE lifecycle", () => {
  it.instance(
    "releases event listeners after clients disconnect",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const server = yield* HttpServer.HttpServer
        const address = server.address
        if (address._tag !== "TcpAddress") return yield* Effect.die(new Error("expected a TCP test server"))
        const host = address.hostname === "0.0.0.0" ? "127.0.0.1" : address.hostname

        for (const attempt of [1, 2, 3]) {
          const count = GlobalBus.listenerCount("event")
          const socket = yield* open(host, address.port, directory)
          yield* pollWithTimeout(
            Effect.sync(() => (GlobalBus.listenerCount("event") === count + 1 ? true : undefined)),
            `instance event stream ${attempt} did not subscribe`,
          )
          socket.destroy()
          yield* pollWithTimeout(
            Effect.sync(() => (GlobalBus.listenerCount("event") === count ? true : undefined)),
            `instance event stream ${attempt} did not remove its listener`,
          )
        }
      }),
    { git: true, config: { formatter: false, lsp: false } },
  )
})
