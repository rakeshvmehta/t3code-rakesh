import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { applyWebBrandAssets } from "./apply-web-brand-assets.ts";

it.layer(NodeServices.layer)("apply-web-brand-assets", (it) => {
  it.effect("uses the personal nightly mark on the startup screen and web icons", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const target = yield* fs.makeTempDirectoryScoped({ prefix: "rakesh-nightly-brand-" });
      const index = path.join(target, "index.html");
      yield* fs.writeFileString(
        index,
        '<title>T3 Code (Beta)</title><div aria-label="T3 Code splash screen"><img alt="T3 Code" /></div>',
      );
      yield* applyWebBrandAssets("rakesh-nightly", target);
      assert.equal(
        yield* fs.readFileString(index),
        '<title>T3-R (Nightly)</title><div aria-label="T3-R splash screen"><img alt="T3-R" /></div>',
      );
      const repo = yield* path.fromFileUrl(new URL("..", import.meta.url));
      assert.deepEqual(
        yield* fs.readFile(path.join(target, "apple-touch-icon.png")),
        yield* fs.readFile(path.join(repo, "assets/rakesh/nightly/apple-touch-icon.png")),
      );
    }),
  );
});
