/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as avatars from "../avatars.js";
import type * as lib_github from "../lib/github.js";
import type * as lib_hedra from "../lib/hedra.js";
import type * as lib_presets from "../lib/presets.js";
import type * as lib_script from "../lib/script.js";
import type * as lib_sentry from "../lib/sentry.js";
import type * as lib_summarize from "../lib/summarize.js";
import type * as pipeline from "../pipeline.js";
import type * as standups from "../standups.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  avatars: typeof avatars;
  "lib/github": typeof lib_github;
  "lib/hedra": typeof lib_hedra;
  "lib/presets": typeof lib_presets;
  "lib/script": typeof lib_script;
  "lib/sentry": typeof lib_sentry;
  "lib/summarize": typeof lib_summarize;
  pipeline: typeof pipeline;
  standups: typeof standups;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
