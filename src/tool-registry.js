import { z } from 'zod';

// Older embedders and test engines do not implement the cached registry yet.
export function readToolRegistry(engine) {
  if (typeof engine.getToolRegistry === 'function') return engine.getToolRegistry();
  const definitions = engine.toolDefinitions();
  return {
    definitions,
    schemas: new Map(definitions.map(([name, , shape]) => [name, z.object(shape).strict()])),
  };
}
