// One geometry contract for native page views and the renderer's browser chrome.
export function chromeLayout(width, height, sidebarOpen = true, preferredWidth = 0, leftDockWidth = 0) {
  const rail = 68, top = 96;
  const defaultWidth = width >= 1600 ? 440 : width <= 1120 ? 360 : 400;
  const requested = Number.isFinite(preferredWidth) && preferredWidth > 0 ? preferredWidth : defaultWidth;
  const panel = Math.round(Math.max(300, Math.min(requested, 600, width - rail - 360)));
  const right = sidebarOpen ? panel : 0;
  const dock = Number.isFinite(leftDockWidth) && leftDockWidth > 0 && width >= 980 && width - rail - right >= 540
    ? Math.round(Math.max(180, Math.min(leftDockWidth, 280, width - rail - right - 360))) : 0;
  return { rail, top, panel, right, dock, page: {
    x: rail + dock, y: top, width: Math.max(1, width - rail - dock - right), height: Math.max(1, height - top),
  } };
}

export const STAGE_MODES = Object.freeze(['single', 'split-h', 'split-v', 'grid', 'overview']);
const clamp = (value, low, high, fallback) => Math.max(low, Math.min(high, Number.isFinite(value) ? value : fallback));
export function stageLayout(width, height, { sidebarOpen = true, preferredWidth = 0, bannerHeight = 0,
  mode = 'single', splitRatio = 0.5, gap = 6, leftDockOpen = false, leftDockWidth = 256 } = {}) {
  const base = chromeLayout(width, height, sidebarOpen, preferredWidth, leftDockOpen ? leftDockWidth : 0);
  const banner = Math.round(clamp(bannerHeight, 0, 120, 0));
  const ratio = clamp(splitRatio, 0.25, 0.75, 0.5);
  const stage = { x: base.rail + base.dock, y: base.top + banner, width: Math.max(1, width - base.rail - base.dock - base.right), height: Math.max(1, height - base.top - banner) };
  const space = Math.min(Math.round(clamp(gap, 0, 24, 6)), Math.max(0, stage.width - 2), Math.max(0, stage.height - 2));
  const left = Math.max(1, Math.floor((stage.width - space) * ratio));
  const upper = Math.max(1, Math.floor((stage.height - space) * ratio));
  const slots = [];
  const add = (x, y, w, h) => slots.push({ x, y, width: Math.max(1, w), height: Math.max(1, h) });
  if (mode === 'split-h' || mode === 'grid') {
    const h = mode === 'grid' ? upper : stage.height;
    add(stage.x, stage.y, left, h); add(stage.x + left + space, stage.y, stage.width - left - space, h);
    if (mode === 'grid') { add(stage.x, stage.y + upper + space, left, stage.height - upper - space); add(stage.x + left + space, stage.y + upper + space, stage.width - left - space, stage.height - upper - space); }
  } else if (mode === 'split-v') {
    add(stage.x, stage.y, stage.width, upper); add(stage.x, stage.y + upper + space, stage.width, stage.height - upper - space);
  } else if (mode !== 'overview') add(stage.x, stage.y, stage.width, stage.height);
  return { ...base, banner, stage, slots, page: slots[0] || stage };
}
