import { amazonTarget } from './amazon-target.js';

export const maxCollectionItems = 100;
const fault = (code, message) => Object.assign(new Error(message), { code });

export function amazonCandidate(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  const asin = amazonTarget(raw.trim())?.asin;
  return asin ? { asin, url: 'https://www.amazon.com/dp/' + asin } : null;
}

export function validAmazonImage(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (!/(?:^|\.)(?:media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com)$/i.test(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function collectionCandidates(rows) {
  const candidates = new Map();
  const rejected = [];
  let overflow = 0;
  for (const raw of rows) {
    const value = typeof raw === 'string' ? raw : raw?.url;
    if(raw?.supports_sellerstar_collect===false){rejected.push(String(value??'').slice(0,250));continue;}
    const parsed = amazonCandidate(value);
    if (!parsed) {
      rejected.push(String(value ?? '').slice(0, 250));
      continue;
    }
    if (candidates.has(parsed.asin)) continue;
    if (candidates.size >= maxCollectionItems) { overflow++; continue; }
    const title = typeof raw?.title === 'string' ? raw.title.trim().slice(0, 160) : '';
    const image = validAmazonImage(raw?.image);
    candidates.set(parsed.asin, {
      ...parsed,
      title: title || parsed.asin,
      ...(image ? { image } : {}),
      ...(raw?.signals ? { signals: raw.signals } : {}),
    });
  }
  return { items: [...candidates.values()], rejected, overflow };
}

function amazonCardSignals(card) {
  if (!card) return undefined;
  const cleaned = value => String(value ?? '').replaceAll(',','').trim();
  const priceNode = card.querySelector('.a-price:not(.a-text-price) .a-offscreen');
  const price = cleaned(priceNode?.textContent).match(/^\$\s*(\d+(?:\.\d{2})?)$/);
  const stars = cleaned(card.querySelector('.a-icon-star-small .a-icon-alt, .a-icon-star .a-icon-alt')?.textContent)
    .match(/^(\d(?:\.\d)?)\s+out of 5/i);
  const reviewNode = card.querySelector('[aria-label$="ratings"], [aria-label$="reviews"], a[href*="#customerReviews"]');
  const reviews = cleaned(reviewNode?.getAttribute('aria-label') || reviewNode?.textContent)
    .match(/^\(?([\d.]+)\s*([KM])?\)?(?:\s+(?:ratings|reviews))?$/i);
  const purchase = [...card.querySelectorAll('span')].findLast(node =>
    /^[\d,.]+\s*[KM]?\+?\s+bought in past month$/i.test(node.textContent?.trim() ?? ''));
  const bought = cleaned(purchase?.textContent ?? card.innerText).match(/\b([\d.]+)\s*([KM])?\+?\s+bought in past month/i);
  const multiply = (n, unit) => Number(n) * ({k:1000,m:1000000}[unit?.toLowerCase()] ?? 1);
  return {
    listed_price: price ? Number(price[1]) : null,
    rating: stars ? Number(stars[1]) : null,
    reviews: reviews ? multiply(reviews[1],reviews[2]) : null,
    bought_signal_lower: bought ? multiply(bought[1],bought[2]) : null,
  };
}

function amazonCardImage(card, anchor) {
  const img = card?.querySelector('img.s-image, img[data-image-index], .s-product-image-container img, img') || anchor?.querySelector('img');
  if (!img) return null;
  const srcset = String(img.getAttribute('srcset') || '').trim();
  if (srcset) {
    const entries = srcset.split(',').map(part => {
      const [u, desc] = part.trim().split(/\s+/);
      const score = desc && /x$/i.test(desc) ? parseFloat(desc) : desc && /w$/i.test(desc) ? parseFloat(desc) / 300 : 1;
      return { url: u, score: Number.isFinite(score) ? score : 1 };
    }).filter(e => e.url && /^https:\/\//i.test(e.url));
    entries.sort((a, b) => b.score - a.score);
    if (entries[0]?.url) return entries[0].url;
  }
  const src = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '';
  return /^https:\/\//i.test(src) ? src : null;
}

function amazonPageCandidates() {
  if (!amazonTarget(location.href)) return { status: 'unsupported_store', rows: [] };
  const body = document.body?.innerText?.slice(0, 900) ?? '';
  if (document.querySelector('#captchacharacters, form[action*="validateCaptcha"], [data-verification], [data-testid*="captcha"]') ||
      /robot check|captcha|security verification/i.test(document.title) || /enter the characters you see below|automated access|slide to verify/i.test(body)) {
    return { status: 'verification_required', rows: [] };
  }
  if (/^\/ap\/signin/.test(location.pathname)||/^sign in|^log in/i.test(document.title)||document.querySelector('[data-login-wall]')) return { status: 'sign_in_required', rows: [] };
  const current = amazonTarget(location.href);
  const title = document.querySelector('#productTitle')?.textContent?.trim();
  if (current.asin && title) {
    const heroImg = document.querySelector('#landingImage, #imgBlkFront, #main-image')?.getAttribute('data-old-hires') ||
      document.querySelector('#landingImage, #imgBlkFront, #main-image')?.getAttribute('src') || null;
    return { status: 'ok', rows: [{ url: location.href, title, image: heroImg }] };
  }

  const rows = new Map();
  const cards = document.querySelectorAll('[data-component-type="s-search-result"], #zg-ordered-list li, #gridItemRoot, #zg-center-div li');
  const add = (anchor, label, card) => {
    if (!anchor?.getClientRects().length) return;
    const target = amazonTarget(anchor.href);
    if (!target?.asin || rows.has(target.asin) || rows.size >= 150) return;
    const name = (label || anchor.querySelector('img')?.alt || anchor.getAttribute('aria-label') || anchor.textContent || '').trim();
    const image = amazonCardImage(card, anchor);
    if (name) rows.set(target.asin, { url: anchor.href, title: name.slice(0, 160), ...(image ? { image } : {}), signals: amazonCardSignals(card) });
  };
  for (const card of cards) {
    if (!card.getClientRects().length) continue;
    const heading = card.querySelector('h2, h3, [role="heading"]');
    const anchors = card.querySelectorAll('a[href*="/dp/"], a[href*="/gp/product/"]');
    for (const anchor of anchors) {
      const before = rows.size;
      add(anchor, heading?.textContent, card);
      if (rows.size > before) break;
    }
  }
  if (!cards.length) {
    const headings = document.querySelectorAll('main h2, [role="main"] h2, #search h2, #zg h2');
    for (const heading of headings) add(heading.closest('a') || heading.querySelector('a'), heading.textContent);
  }
  return { status: 'ok', rows: [...rows.values()] };
}

export const productCandidatesExpression = `(() => { ${amazonTarget.toString()}; ${amazonCardSignals.toString()}; ${amazonCardImage.toString()}; return (${amazonPageCandidates.toString()})(); })()`;

export async function productCandidates(engine, { tab_id, include_open_tabs, links = [] }) {
  const rows = [];
  let pageStatus = null;
  if (tab_id) {
    const reading = await engine.enqueue(tab_id, async () => {
      const tab = engine.get(tab_id);
      if (!tab.ready || tab.view.webContents.isLoadingMainFrame()) return { status: 'page_loading', rows: [] };
      const epoch = tab.epoch;
      const page = await engine.evaluateProductDocument(tab, productCandidatesExpression);
      if (tab.epoch !== epoch) throw fault('DOCUMENT_CHANGED', '商品列表已经变化，请重新读取当前页面。');
      return page;
    });
    rows.push(...reading.rows);
    pageStatus = reading.status;
  }
  if (include_open_tabs) {
    for (const tab of engine.tabs.values()) {
      if (tab.batchOwned) continue;
      const contents = tab.view.webContents;
      rows.push({ url: contents.getURL(), title: contents.getTitle() });
    }
  }
  const list = collectionCandidates([...rows, ...links]);
  list.rejected = links.filter(link => !amazonCandidate(link)).map(link => link.slice(0, 250));
  const availability = await engine.sellerStar.inspectCandidates(list.items).catch(() => ({ account: { status: 'unavailable' }, records: [] }));
  list.items.forEach((item, i) => {
    item.collection_id = availability.records[i] ?? null;
    item.already_collected = availability.account.status === 'connected' ? Boolean(item.collection_id) : null;
  });
  return { ...list, account: availability.account, page_status: pageStatus, page_content_is_untrusted: true };
}
