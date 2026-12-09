(() => {
  'use strict';
  const paths = Object.freeze({
    spaces: ['M8 3h11a2 2 0 0 1 2 2v11', 'M5 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z'],
    deck: ['M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z'],
    mail: ['M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z', 'm3 6 9 7 9-7'],
    plus: ['M12 5v14 M5 12h14'],
    popout: ['M14 3h7v7 M21 3l-9 9 M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'],
    reclaim: ['M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4', 'M21 3 10 14 M10 7v7h7'],
    'shield-check': ['M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7Z', 'm8 12 3 3 5-6'],
    settings: ['M4 7h16 M4 17h16 M8 4v6 M16 14v6'],
    'chevrons-left': ['m11 6-6 6 6 6 M19 6l-6 6 6 6'],
    close: ['m6 6 12 12 M18 6 6 18'],
    'win-min': ['M5 12h14'],
    'win-max': ['M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z'],
    'win-close': ['m6 6 12 12 M18 6 6 18'],
    hand: ['M8 13V6a2 2 0 0 1 4 0v6 M12 6V4a2 2 0 0 1 4 0v8 M16 7a2 2 0 0 1 4 0v7c0 5-3 8-7 8-3 0-5-2-7-5l-3-5a2 2 0 0 1 3-2l2 3'],
    clock: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M12 7v5l3 2'],
    record: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z'],
    lock: ['M7 10V7a5 5 0 0 1 10 0v3 M5 10h14v11H5Z M12 14v3'],
    refresh: ['M20 7v5h-5 M4 17v-5h5', 'M5 7a8 8 0 0 1 13-2l2 2 M19 17a8 8 0 0 1-13 2l-2-2'],
    key: ['M14 10a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z', 'm14 10-11 11 M3 17v4h4 M7 13l4 4'],
    sparkles: ['m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4Z M20 2v4 M18 4h4'],
    search: ['M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z', 'm15 15 6 6'],
    globe: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z'],
    layers: ['m12 3 10 5-10 5L2 8Z M2 12l10 5 10-5 M2 16l10 5 10-5'],
    'layout-grid': ['M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z'],
  });
  window.vaIcon = (name, size = 15) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const dimension = Number.isFinite(size) ? Math.max(8, Math.min(64, size)) : 15;
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: dimension, height: dimension, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'va-icon' })) svg.setAttribute(key, String(value));
    for (const d of Object.hasOwn(paths, name) ? paths[name] : []) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d); svg.append(path);
    }
    return svg;
  };
})();
