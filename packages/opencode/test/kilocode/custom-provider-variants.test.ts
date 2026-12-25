import { expect } from "bun:test"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Effect } from "effect"
import { Env } from "@/env"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node])))

it.instance(
  "uses configured variants instead of inferred reasoning efforts",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["qwen-custom"]

      expect(Object.keys(model?.variants ?? {})).toEqual(["custom"])
      expect(model?.variants?.high).toBeUndefined()
      expect(model?.variants?.custom).toEqual({ reasoningEffort: "custom" })
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "qwen-custom": {
              name: "Qwen Custom",
              reasoning: true,
              limit: { context: 128_000, output: 16_000 },
              variants: {
                high: { disabled: true },
                custom: { reasoningEffort: "custom" },
              },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "generates fallback reasoning efforts for custom models without reasoning metadata",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["default-reasoning"]

      expect(Object.keys(model?.variants ?? {})).toEqual(["none", "low", "medium", "high", "xhigh", "max"])
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "default-reasoning": {
              name: "Default Reasoning",
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "skips fallback reasoning efforts when a custom model explicitly disables reasoning",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      const model = providers[ProviderV2.ID.make("custom")]?.models["no-reasoning"]

      expect(model?.variants).toEqual({})
    }),
  {
    config: {
      provider: {
        custom: {
          name: "Custom",
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "test" },
          models: {
            "no-reasoning": {
              name: "No Reasoning",
              reasoning: false,
              limit: { context: 128_000, output: 16_000 },
            },
          },
        },
      },
    },
  },
)
