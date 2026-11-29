// Regenerate this fork's source-level divergence from upstream: the Claude Code manifests.
// They launch the MCP server with `node` against the committed bundle instead of `npx`.
//
// Why: upstream launches with `npx chrome-devtools-mcp@<ver>`. npx re-resolves the
// spec against the registry on EVERY spawn — measured at 9.3s of pure overhead on
// a development machine, pushing total startup to ~20s and intermittently past Claude Code's
// hard 30s MCP handshake budget. Launching the committed bundle directly: ~4s.
//
// Keeping the patch in a SCRIPT (not a hand-edited file) is what makes the upstream
// sync mechanical: after merging a new upstream tag, the manifests are simply
// regenerated, so a conflict in them is never something a human has to resolve.
//
// The version of every manifest comes from package.json, so a sync cannot leave a
// manifest on an old version.
import {readFileSync, writeFileSync} from 'node:fs';

const MANIFEST_NAME = 'chrome-devtools-mcp';
const SERVER_NAME = 'chrome-devtools';
// The server flags of the node launcher. One list serves every manifest.
// `--no-usage-statistics` keeps this fork from sending usage statistics to Google.
const SERVER_FLAGS = ['--no-usage-statistics'];

// Each plugin manifest points at the bundle from its own install root:
// a `./plugin` install roots at plugin/, a `./` install roots at the repository.
const PLUGIN_MANIFESTS = [
  {
    path: '.claude-plugin/plugin.json',
    entry: 'plugin/build/src/bin/chrome-devtools-mcp.js',
  },
  {
    path: 'plugin/.claude-plugin/plugin.json',
    entry: 'build/src/bin/chrome-devtools-mcp.js',
  },
];
const MARKETPLACE = '.claude-plugin/marketplace.json';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) =>
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

const version = readJson('package.json').version;

for (const {path, entry} of PLUGIN_MANIFESTS) {
  const plugin = readJson(path);
  plugin.version = version;
  plugin.mcpServers = {
    [SERVER_NAME]: {
      command: 'node',
      args: [`\${CLAUDE_PLUGIN_ROOT}/${entry}`, ...SERVER_FLAGS],
      // Claude Code caches MCP start-failures keyed on the config hash and then
      // silently skips the server on later reloads. Changing this value on every
      // version bump guarantees a fresh hash -> cache miss -> real spawn attempt.
      env: {_RETRY: `fork-node-launcher-${version}`},
    },
  };
  writeJson(path, plugin);
  console.log(`patched ${path}: node launcher, version ${version}`);
}

const marketplace = readJson(MARKETPLACE);
marketplace.version = version;
const entry = marketplace.plugins.find(p => p.name === MANIFEST_NAME);
if (!entry) {
  throw new Error(`${MARKETPLACE} has no plugin named ${MANIFEST_NAME}`);
}
entry.version = version;
writeJson(MARKETPLACE, marketplace);
console.log(`patched ${MARKETPLACE}: version ${version}`);
