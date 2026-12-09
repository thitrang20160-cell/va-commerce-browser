import { z } from 'zod';

export class PluginHost {
  constructor() {
    this.plugins = [];
    this.toolMap = new Map();
    this.ipcMap = new Map();
    this.unscopedTools = new Set();
    this.providerMap = new Map();
  }

  register(plugin) {
    if (!plugin || typeof plugin.id !== 'string' || !plugin.id) {
      throw new Error('Plugin requires a non-empty string id.');
    }
    if (this.plugins.some(p => p.id === plugin.id)) {
      throw new Error('Duplicate plugin id: ' + plugin.id);
    }
    const providers=plugin.discoveryProviders??[];
    const ids=new Set();
    for(const p of providers){
      if(!p||!/^\w{1,50}$/.test(p.id)||ids.has(p.id)||this.providerMap.has(p.id))throw Error('Duplicate or invalid discovery provider');
      for(const key of ['buildSearchUrl','matchUrl','normalizeRows'])if(typeof p[key]!=='function')throw Error('Invalid discovery provider '+key);
      if(!Array.isArray(p.hosts)||!p.hosts.length||p.hosts.some(h=>typeof h!=='string'||!/^[a-z0-9.-]+$/.test(h))||typeof p.extractExpression!=='string'||!p.worldName)throw Error('Invalid discovery provider contract');
      ids.add(p.id);
    }
    this.plugins.push(plugin);
    for(const p of providers)this.providerMap.set(p.id,Object.freeze({...p,hosts:Object.freeze([...p.hosts])}));
    for (const tool of plugin.tools ?? []) {
      const [name, description, schema, mutation, handler, options = {}] = tool;
      if (this.toolMap.has(name)) throw new Error('Duplicate plugin tool: ' + name);
      this.toolMap.set(name, {
        definition: [name, description, schema, Boolean(mutation)],
        validator: z.object(schema).strict(),
        handler,
        options,
        pluginId: plugin.id,
      });
      if (options.unscoped) this.unscopedTools.add(name);
    }
    for (const [command, handler] of Object.entries(plugin.ipcHandlers ?? {})) {
      if (this.ipcMap.has(command)) throw new Error('Duplicate plugin IPC handler: ' + command);
      this.ipcMap.set(command, handler);
    }
    return this;
  }

  ids() {
    return this.plugins.map(p => p.id);
  }

  unregister(pluginId) {
    const plugin = this.plugins.find(p => p.id === pluginId);
    if (!plugin) return false;
    this.plugins = this.plugins.filter(p => p.id !== pluginId);
    for (const [name, entry] of this.toolMap) {
      if (entry.pluginId !== pluginId) continue;
      this.toolMap.delete(name);
      this.unscopedTools.delete(name);
    }
    for (const command of Object.keys(plugin.ipcHandlers ?? {})) this.ipcMap.delete(command);
    for (const provider of plugin.discoveryProviders ?? []) this.providerMap.delete(provider.id);
    return true;
  }

  discoveryProviders(){return [...this.providerMap.values()];}
  getDiscoveryProvider(id){return this.providerMap.get(id)||null;}
  matchDiscoveryProvider(url){return this.discoveryProviders().find(p=>p.matchUrl(url))||null;}

  enabledPanels() {
    const panels = [];
    for (const plugin of this.plugins) {
      for (const panel of plugin.uiPanels ?? []) panels.push(panel);
    }
    return panels;
  }

  toolDefinitions() {
    return [...this.toolMap.values()].map(item => item.definition);
  }

  isUnscoped(toolName) {
    return this.unscopedTools.has(toolName);
  }

  hasTool(toolName) {
    return this.toolMap.has(toolName);
  }

  async dispatchTool(engine, name, args, client) {
    const entry = this.toolMap.get(name);
    if (!entry) return { handled: false };
    const result = await entry.handler(engine, args, client);
    return { handled: true, result };
  }

  hasIpc(command) {
    return this.ipcMap.has(command);
  }

  async handleIpc(command, payload, ctx) {
    const handler = this.ipcMap.get(command);
    if (!handler) return { handled: false };
    const result = await handler(payload, ctx);
    return { handled: true, result };
  }

  healthFlags() {
    const flags = {};
    for (const plugin of this.plugins) {
      Object.assign(flags, plugin.healthFlags ?? {});
    }
    return flags;
  }

  describeTab(engine, tab) {
    const extra = {};
    for (const plugin of this.plugins) {
      if (typeof plugin.describeTab === 'function') {
        Object.assign(extra, plugin.describeTab(engine, tab) || {});
      }
    }
    return extra;
  }

  describeState(engine) {
    const extra = {};
    for (const plugin of this.plugins) {
      if (typeof plugin.describeState === 'function') {
        Object.assign(extra, plugin.describeState(engine) || {});
      }
    }
    return {...extra,discovery_providers:this.discoveryProviders().map(p=>Object.fromEntries(['id','platform','marketplace','label','label_en','currency','currency_symbol','hosts','supports_sellerstar_collect'].map(k=>[k,p[k]])))};
  }

  onEngineInit(engine) {
    for (const plugin of this.plugins) {
      plugin.onEngineInit?.(engine);
    }
  }

  onPause(engine, reason) {
    for (const plugin of this.plugins) {
      plugin.onPause?.(engine, reason);
    }
  }

  onResume(engine) {
    for (const plugin of this.plugins) {
      plugin.onResume?.(engine);
    }
  }

  onBeforeQuit(engine) {
    for (const plugin of this.plugins) {
      plugin.onBeforeQuit?.(engine);
    }
  }
}
