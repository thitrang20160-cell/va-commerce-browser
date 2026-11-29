import {MARKETPLACES,CURRENCY_SYMBOLS,marketplaceTarget} from '../discovery-schema.js';
import {validAmazonImage} from '../product-candidates.js';

export function parseLocalizedNumber(raw,{integer=false}={}) {
  let s=String(raw??'').replace(/[\s\u00a0\u202f]/g,'').replace(/[−]/g,'-');
  if(/-\D*\d/.test(s))return null;
  const match=s.match(/\d[\d.,]*/);if(!match)return null;s=match[0].replace(/[.,]$/,'');
  if(integer){if(!/^\d+(?:[.,]\d{3})*$/.test(s))return null;s=s.replace(/[.,]/g,'');}
  else if(s.includes(',')&&s.includes('.')) {const decimal=s.lastIndexOf(',')>s.lastIndexOf('.')?',':'.';s=s.split(decimal).map((p,i,a)=>i===a.length-1?p:p.replace(/[.,]/g,'')).join('.');}
  else if(/[,。]\d{1,2}$/.test(s))s=s.replace(',','.');
  else if(/^[\d]+(?:[.,]\d{3})+$/.test(s))s=s.replace(/[.,]/g,'');
  const n=Number(s);return Number.isFinite(n)&&n>=0?n:null;
}
export function currencyFromText(raw,fallback='USD') {
  const s=String(raw??'');return /CNY|RMB|CN¥|人民币/.test(s)?'CNY':/C\$|CAD/.test(s)?'CAD':/A\$|AUD/.test(s)?'AUD':/£|GBP/.test(s)?'GBP':/€|EUR/.test(s)?'EUR':/￥|¥|円|JPY/.test(s)?'JPY':/\$|USD/.test(s)?'USD':fallback;
}
export function extractMarketplace(meta) {
  const current=marketplaceTarget(location.href,meta);if(!current)return {status:'unsupported_store',rows:[]};
  const text=(document.body?.innerText||'').slice(0,15000),title=document.title||'';
  // Check visible challenges BEFORE reading cards. Never click, submit or solve a challenge.
  const visible=selector=>[...document.querySelectorAll(selector)].some(n=>n.getClientRects().length);
  if(visible('#captchacharacters, form[action*="validateCaptcha"], [data-testid*="captcha"], [id*="captcha"], [class*="captcha"], [data-verification], .verify-wrap, .captcha_verify_container')||/robot check|captcha|security verification|sicherheitsüberprüfung|vérification de sécurité|verifica di sicurezza|verificación de seguridad|認証が必要|验证码|拖动滑块/i.test(title)||/enter the characters you see|automated access|verify you are human|slide to verify|complete the puzzle|滑块验证|请完成验证|ロボットではない|文字を入力してください|geben sie die zeichen|saisissez les caractères|inserisci i caratteri|introduce los caracteres/i.test(text))return {status:'verification_required',rows:[]};
  if(/\/(?:ap\/signin|login|sign-?in)(?:\/|$)|login\.html/.test(location.pathname)||visible('form[action*="signin"] input[type="password"], [role="dialog"] input[type="password"], [data-login-wall], [data-testid="login-wall"], [data-e2e="login-modal"]')||/^(?:sign in|log in|anmelden|connexion|ログイン|登录)(?:\s|$)/i.test(title)||/^(?:log in to continue|sign in to continue|登录后查看|ログインしてください)/i.test(text.trim()))return {status:'sign_in_required',rows:[]};
  const rows=new Map(),amazon=meta.platform==='amazon';
  const selector=amazon?'[data-component-type="s-search-result"], #zg-ordered-list li, #gridItemRoot, #zg-center-div li':'[data-product-id], [data-goods-id], [data-testid="product-card"], [data-e2e="product-card"], .product-card, .goods-card';
  let cards=[...document.querySelectorAll(selector)];
  if(!cards.length)cards=[...document.querySelectorAll(amazon?'main h2, #search h2':'a[href*="/product/"], a[href*="/pdp/"], a[href*="goods_id="], a[href*="-g-"]')];
  if(current.asin&&document.querySelector('#productTitle'))cards=[document.body];
  for(const card of cards.slice(0,200)) {
    if(!card.getClientRects().length)continue;
    const anchors=[...(card.matches('a')?[card]:card.querySelectorAll('a[href]'))];
    const a=anchors.find(a=>marketplaceTarget(a.href,meta)?.asin)|| (current.asin?{href:location.href}:null);
    const target=a&&marketplaceTarget(a.href,meta);if(!target?.asin||rows.has(target.asin)||rows.size>=150)continue;
    const get=sel=>card.querySelector(sel),str=sel=>(get(sel)?.textContent||'').trim();
    const image=get('img.s-image, #landingImage, img'),name=str('#productTitle, h2, h3, [data-testid="product-title"], [data-e2e="product-title"], .product-title, .goods-title')||image?.alt||a.textContent?.trim();
    if(!name)continue;
    const price=str('.a-price:not(.a-text-price) .a-offscreen, [data-testid="product-price"], [data-e2e="product-price"], .product-price, .goods-price, [data-price]');
    const declared=card.getAttribute('data-currency')||document.querySelector('meta[itemprop="priceCurrency"]')?.getAttribute('content');
    const detected=(['USD','GBP','EUR','JPY','CNY','CAD','AUD'].includes(declared)?declared:null)||currencyFromText(price,null);
    const currency=amazon?meta.currency:(detected||meta.currency);
    const all=[...card.querySelectorAll('span')].filter(n=>!n.querySelector('span')).map(n=>n.textContent).join('\n')+'\n'+(card.innerText||''),ratingText=str('.a-icon-star-small .a-icon-alt, .a-icon-star .a-icon-alt, [data-testid="rating"], .rating');
    const rm=ratingText.match(/5つ星のうち\s*([0-5](?:[.,]\d)?)/)||ratingText.match(/([0-5](?:[.,]\d)?)\s*(?:out of|von|sur|su|de|\/|つ星|stars|$)/i)||ratingText.match(/([0-5](?:[.,]\d)?)/);
    const review=get('[aria-label$="ratings"], [aria-label$="reviews"], a[href*="#customerReviews"], [data-testid="reviews"], .reviews, .review-count');
    const count=raw=>{const m=String(raw||'').match(/([\d.,\s\u202f]+)\s*([kKmM万千])?/);if(!m)return null;const n=parseLocalizedNumber(m[1],{integer:!m[2]});return n===null?null:Math.round(n*({k:1000,m:1000000,'万':10000,'千':1000}[m[2]?.toLowerCase()]||1));};
    const sales=all.match(/([\d.,]+)\s*([kKmM万千])?\+?\s*(?:bought in past month|Mal im letzten Monat gekauft|achetés? au cours du mois dernier|acquistati nel mese scorso|comprados el mes pasado|点以上購入|sold|verkauft|vendus|venduti|vendidos|已售)/i)||all.match(/過去1か月で\s*([\d.,]+)\s*([万千])?\+?\s*点以上購入/);
    rows.set(target.asin,{url:target.url,title:name.slice(0,260),image:image?.currentSrc||image?.getAttribute('src')||'',currency,supplier_name:str('[data-testid="shop-name"], .shop-name, .seller-name'),signals:{listed_price:!amazon&&!detected?null:parseLocalizedNumber(price,{integer:currency==='JPY'}),rating:rm?Number(rm[1].replace(',','.')):null,reviews:count(review?.getAttribute('aria-label')||review?.textContent),[amazon?'bought_signal_lower':'sold_signal_lower']:sales?count(sales[1]+(sales[2]||'')):null}});
  }
  return {status:'ok',rows:[...rows.values()]};
}
export function allowedDiscoveryImage(value,meta) {
  if(meta.platform==='amazon')return validAmazonImage(value);
  try{const u=new URL(value);if(u.protocol!=='https:'||u.port||u.username||u.password||value.length>2048)return null;
    const hosts=meta.id==='temu'?['kwcdn.com','temu.com']:['tiktokcdn.com','tiktokcdn-us.com','tiktokcdn-eu.com','ibyteimg.com','ibytedtos.com','byteimg.com'];
    return hosts.some(h=>u.hostname===h||u.hostname.endsWith('.'+h))?u.href:null;
  }catch{return null;}
}
export function createDiscoveryProvider(id,{extractExpression}={}) {
  const base=MARKETPLACES.find(m=>m.id===id);if(!base)throw Error('INVALID_MARKETPLACE');
  const meta={...base,hosts:base.id==='tiktok_shop'?['shop.tiktok.com','www.tiktok.com']:base.hosts};
  const expression=`(()=>{${marketplaceTarget.toString()};${parseLocalizedNumber.toString()};${currencyFromText.toString()};return (${extractMarketplace.toString()})(${JSON.stringify(meta)});})()`;
  return {...meta,worldName:id==='tiktok_shop'?'tiktok-shop-discovery':id==='temu'?'temu-discovery':'amazon-'+id.slice(7)+'-discovery',extractExpression:extractExpression||expression,
    buildSearchUrl(keyword){const q=encodeURIComponent(keyword);return meta.platform==='amazon'?`https://${meta.hosts[0]}/s?k=${q}`:id==='temu'?`https://www.temu.com/search_result.html?search_key=${q}`:`https://shop.tiktok.com/search?keyword=${q}`;},
    matchUrl:url=>Boolean(marketplaceTarget(url,meta)),
    normalizeRows(rows){const out=new Map();for(const row of Array.isArray(rows)?rows:[]){const target=marketplaceTarget(row?.url,meta);if(!target?.asin||out.has(target.asin))continue;
      const currency=meta.platform==='amazon'?meta.currency:row.currency;if(!Object.hasOwn(CURRENCY_SYMBOLS,currency))continue;
      const signals={};for(const key of ['listed_price','rating','reviews','bought_signal_lower','sold_signal_lower']){const n=row.signals?.[key];signals[key]=typeof n==='number'&&Number.isFinite(n)&&n>=0&&(key!=='rating'||n<=5)?n:null;}
      out.set(target.asin,{...target,platform:meta.platform,marketplace:id,currency,currency_symbol:CURRENCY_SYMBOLS[currency],supports_sellerstar_collect:meta.supports_sellerstar_collect,title:String(row.title||target.asin).replace(/[\x00-\x1f]/g,' ').slice(0,260),image:allowedDiscoveryImage(row.image,meta),supplier_name:String(row.supplier_name||'').slice(0,200),signals,page_content_is_untrusted:true});if(out.size===100)break;
    }return [...out.values()];},
  };
}
