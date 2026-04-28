#!/usr/bin/env node
const url = (process.env.PAPERCLIP_URL || "http://localhost:3100").replace(/\/$/, "");

console.log(`Installing paperclip-subscriptions at ${url}...`);

fetch(`${url}/api/plugins/install`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ packageName: "paperclip-subscriptions" }),
})
  .then((r) => r.json())
  .then((d) => {
    if (d.status === "ready" || d.status === "pending_approval") {
      console.log(`✓ Plugin installed successfully (${d.status})`);
    } else {
      console.error("✗ Installation failed:", d.error ?? JSON.stringify(d));
      process.exit(1);
    }
  })
  .catch((e) => {
    console.error(`✗ Could not connect to Paperclip at ${url}`);
    console.error("  Set PAPERCLIP_URL env var if using a non-default address.");
    console.error(" ", e.message);
    process.exit(1);
  });
