import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // X Chat XDK: Node loads it at runtime (WASM engine, optional juicebox-sdk peer), not webpack.
  serverExternalPackages: ["@xdevplatform/chat-xdk-server", "@xdevplatform/chat-xdk"],}

export default nextConfig
