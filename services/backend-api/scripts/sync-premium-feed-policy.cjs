const fs = require("node:fs");
const path = require("node:path");

const backendRoot = path.resolve(__dirname, "..");
const source = path.join(backendRoot, "src/shared/premium-feed-policy.json");
const outputs = [path.join(backendRoot, "client/src/shared/premium-feed-policy.json")];
const args = process.argv.slice(2);
const landingIndex = args.indexOf("--landing");
if (landingIndex !== -1) {
  if (!args[landingIndex + 1]) throw new Error("--landing requires a landing page directory");
  outputs.push(path.resolve(args[landingIndex + 1], "src/data/premium-feed-policy.json"));
}
const content = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n");
const policy = JSON.parse(content);
const nonnegative = value => Number.isInteger(value) && value >= 0;
if (!nonnegative(policy.freePersonal?.slots) || !nonnegative(policy.personal?.slots) ||
    !nonnegative(policy.freePersonal?.minimumIntervalSeconds) || !nonnegative(policy.personal?.minimumIntervalSeconds) ||
    !nonnegative(policy.paidPlanMinimumIntervalSeconds) ||
    !nonnegative(policy.defaultProviderMinimumIntervalSeconds) ||
    !Array.isArray(policy.workspace) || policy.workspace.length === 0 ||
    policy.workspace.some((rung, index) => !nonnegative(rung.totalFeeds) ||
      !nonnegative(rung.premiumSlots) || (index > 0 && rung.totalFeeds <= policy.workspace[index - 1].totalFeeds))) {
  throw new Error("Invalid premium feed policy");
}
for (const output of outputs) {
  if (args.includes("--check")) {
    if (!fs.existsSync(output) || fs.readFileSync(output, "utf8").replace(/\r\n/g, "\n") !== content) {
      throw new Error(`Premium feed policy is out of date: ${output}`);
    }
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, content);
  }
}
