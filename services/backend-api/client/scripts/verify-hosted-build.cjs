const fs = require("node:fs");
const path = require("node:path");

const dist = path.resolve(process.argv[2] || "dist");
const assets = path.join(dist, "assets");
const bundles = fs
  .readdirSync(assets)
  .filter((file) => file.endsWith(".js"))
  .map((file) => fs.readFileSync(path.join(assets, file), "utf8"));

const required = [
  ["VITE_PADDLE_CLIENT_TOKEN", /^live_[a-z0-9]+$/i],
  ["VITE_SENTRY_DSN", /^https:\/\//],
];

for (const [name, pattern] of required) {
  const value = process.env[name];

  if (!pattern.test(value || "") || !bundles.some((bundle) => bundle.includes(value))) {
    throw new Error(`${name} is missing or invalid in the hosted frontend build`);
  }
}

if (!bundles.some((bundle) => bundle.includes("Paddle.js failed to initialize"))) {
  throw new Error("Paddle initialization is missing from the hosted frontend build");
}

console.log("Verified live Paddle and Sentry configuration in the hosted frontend build");
