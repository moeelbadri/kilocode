import { describe, expect, test } from "bun:test"
import { APICallError } from "ai"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ProviderError } from "@/provider/error"

describe("provider stream errors", () => {
  test("retries provider-native get_channel_failed error objects", () => {
    const body = {
      message: "No available channel for model claude-opus-5-5 under group auto (retry)",
      type: "new_api_error",
      param: "",
      code: "get_channel_failed",
    }

    expect(ProviderError.parseStreamError(body)).toEqual({
      type: "api_error",
      message: body.message,
      isRetryable: true,
      responseBody: JSON.stringify(body),
    })
  })

  test("marks provider_request_failed HTTP errors retryable", () => {
    const body = {
      message: "Provider request failed. Please contact support",
      type: "upstream_error",
      param: "",
      code: "provider_request_failed",
    }
    const error = new APICallError({
      message: body.message,
      url: "https://infinityrouter.dev/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 400,
      responseHeaders: { "content-type": "application/json" },
      responseBody: JSON.stringify(body),
      isRetryable: false,
    })

    expect(
      ProviderError.parseAPICallError({
        providerID: ProviderV2.ID.make("infinityrouter"),
        error,
      }),
    ).toMatchObject({
      type: "api_error",
      message: body.message,
      statusCode: 400,
      isRetryable: true,
    })
  })

  test("retries provider stream errors without a code", () => {
    const messages = [
      "The model is currently at capacity due to high demand. Please try again in a few minutes, or use a higher service tier for priority processing: https://docs.x.ai/developers/advanced-api-usage/priority-processing",
      "The model is temporarily unavailable.",
    ]

    for (const message of messages)
      expect(
        ProviderError.parseStreamError({
          type: "error",
          error: { message },
        }),
      ).toEqual({
        type: "api_error",
        message,
        isRetryable: true,
        responseBody: JSON.stringify({ type: "error", error: { message } }),
      })
  })
})
