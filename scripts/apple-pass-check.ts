// Signs a test StanOS card as an Apple Wallet pass with the APPLE_* settings in the environment,
// and writes it to the path given (default ./stanos-test.pkpass). Used by scripts/apple-wallet.sh.
import { writeFileSync } from "node:fs"
import { applePass, appleWalletOn } from "@/lib/cards/wallet"

const out = process.argv[2] ?? "stanos-test.pkpass"
if (!appleWalletOn()) { console.error("Apple Wallet settings are incomplete."); process.exit(1) }
applePass({ code: "TESTPS", owner: "nobody", introTo: null }).then((bytes) => {
  writeFileSync(out, bytes)
  console.log(`signed ${bytes.length} bytes → ${out}`)
}, (e) => { console.error(`signing failed: ${e?.message ?? e}`); process.exit(1) })
