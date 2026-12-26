import { Schema, Types } from "effect"
import { ConfigV1 } from "@opencode-ai/core/v1/config/config"
import { ConfigProviderV1 } from "@opencode-ai/core/v1/config/provider"

export namespace ProviderConfig {
  export const Variant = Schema.NullOr(
    Schema.StructWithRest(
      Schema.Struct({
        disabled: Schema.optional(Schema.Boolean),
      }),
      [Schema.Record(Schema.String, Schema.Any)],
    ),
  )

  export const Variants = Schema.Record(Schema.String, Variant)

  export const Info = Schema.Struct({
    ...ConfigProviderV1.Info.fields,
    variants: Schema.optional(Variants).annotate({
      description: "Provider-wide variant configuration inherited by models without model-specific variants",
    }),
  })

  export const Config = Schema.Struct({
    ...ConfigV1.Info.fields,
    provider: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Info))).annotate({
      description: "Custom provider configurations and model overrides",
    }),
  })

  export type Variant = Types.DeepMutable<Schema.Schema.Type<typeof Variant>>
  export type Variants = Types.DeepMutable<Schema.Schema.Type<typeof Variants>>
  export type Info = Types.DeepMutable<Schema.Schema.Type<typeof Info>>
  export type Config = Types.DeepMutable<Schema.Schema.Type<typeof Config>>
}
