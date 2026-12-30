#!/usr/bin/env bun
// The `kilo` command for `bun add -g github:moeelbadri/kilocode`. The repository holds source only, so the
// first run downloads the prebuilt CLI from the latest release. Reinstalling the package fetches a newer one.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const releases = "https://github.com/moeelbadri/kilocode/releases/latest/download"
const dir = path.join(import.meta.dirname, "..", ".release")
const binary = path.join(dir, process.platform === "win32" ? "kilo.exe" : "kilo")

if (!fs.existsSync(binary)) {
  const platform = { linux: "linux", win32: "windows" }[process.platform]
  if (!platform || process.arch !== "x64") {
    console.error(`There is no Kilo release for ${process.platform} ${process.arch}, only Linux and Windows x64.`)
    process.exit(1)
  }
  const asset = `kilo-${platform}-x64.tar.gz`
  console.error(`Downloading ${releases}/${asset}`)
  const response = await fetch(`${releases}/${asset}`)
  if (!response.ok) {
    console.error(`Download failed with HTTP ${response.status}.`)
    process.exit(1)
  }
  // Unpack beside the target and rename, so an interrupted download is never run.
  const staging = fs.mkdtempSync(`${dir}-`)
  await Bun.write(path.join(staging, asset), response)
  execFileSync("tar", ["-xzf", asset], { cwd: staging })
  fs.rmSync(path.join(staging, asset))
  if (fs.existsSync(binary)) fs.rmSync(staging, { recursive: true })
  else fs.renameSync(staging, dir)
}

// The packaged launcher runs the binary, forwards signals and locates its tree-sitter files.
process.env.KILO_BIN_PATH = binary
createRequire(import.meta.url)("../packages/opencode/bin/kilo")
