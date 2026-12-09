import fs from 'node:fs';
import { PluginHost } from '../plugin-host.js';

let defaultMode = 'oss';
try {
  const modeConfig = JSON.parse(fs.readFileSync(new URL('../mode.json', import.meta.url), 'utf8'));
  if (modeConfig?.defaultMode === 'oss' || modeConfig?.defaultMode === 'internal' || modeConfig?.defaultMode === 'core') {
    defaultMode = modeConfig.defaultMode;
  }
} catch {}

export function resolveMode(explicitMode = null) {
  const candidate = explicitMode || process.env.VAMOON_BROWSER_MODE || defaultMode;
  if (candidate === 'internal') return 'internal';
  if (candidate === 'core') return 'core';
  return 'oss';
}

export async function loadOptionalExtensionModule() {
  const candidate = new URL('../internal-bootstrap.js', import.meta.url);
  if (!fs.existsSync(candidate)) return null;
  return import(candidate.href);
}

async function loadOptionalPlugin(relPath, exportName, ...args) {
  const candidate = new URL(relPath, import.meta.url);
  if (!fs.existsSync(candidate)) return null;
  const mod = await import(candidate.href);
  return typeof mod?.[exportName] === 'function' ? mod[exportName](...args) : null;
}

export async function createPluginHost({ mode = resolveMode(), extensionContext = {} } = {}) {
  const host = new PluginHost();
  if (mode !== 'core') {
    const optionalPlugins = [
      await loadOptionalPlugin('./oss-discovery.js', 'createOssDiscoveryPlugin', { mode }),
      await loadOptionalPlugin('./amazon-eu-jp.js', 'createAmazonEuJpPlugin'),
      await loadOptionalPlugin('./tiktok-shop-discovery.js', 'createTikTokShopDiscoveryPlugin'),
      await loadOptionalPlugin('./temu-discovery.js', 'createTemuDiscoveryPlugin'),
    ];
    for (const plugin of optionalPlugins) {
      if (plugin) host.register(plugin);
    }
  }
  if (mode === 'internal') {
    const ext = await loadOptionalExtensionModule();
    ext?.registerInternalPlugins?.(host, extensionContext);
  }
  return host;
}
