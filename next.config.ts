import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // X Chat XDK: Node loads it at runtime (WASM engine, optional juicebox-sdk peer), not webpack.
  serverExternalPackages: ["@xdevplatform/chat-xdk-server", "@xdevplatform/chat-xdk"],
  // The app is opened at 127.0.0.1 while `next dev` serves localhost.
  allowedDevOrigins: ["127.0.0.1"],
}

export default nextConfig
