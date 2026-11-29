// Shared, read-only marketplace identities. This does not expand collection permissions.
export const MARKETPLACES = [
  ['amazon_us','Amazon 美国','Amazon US','www.amazon.com','USD','$'],
  ['amazon_uk','Amazon 英国','Amazon UK','www.amazon.co.uk','GBP','£'],
  ['amazon_de','Amazon 德国','Amazon DE','www.amazon.de','EUR','€'],
  ['amazon_fr','Amazon 法国','Amazon FR','www.amazon.fr','EUR','€'],
  ['amazon_it','Amazon 意大利','Amazon IT','www.amazon.it','EUR','€'],
  ['amazon_es','Amazon 西班牙','Amazon ES','www.amazon.es','EUR','€'],
  ['amazon_jp','Amazon 日本','Amazon JP','www.amazon.co.jp','JPY','¥'],
  ['tiktok_shop','TikTok Shop','TikTok Shop','shop.tiktok.com','USD','$'],
  ['temu','Temu','Temu','www.temu.com','USD','$'],
].map(([id,label,label_en,host,currency,currency_symbol])=>({id,platform:id.startsWith('amazon_')?'amazon':id,marketplace:id,label,label_en,currency,currency_symbol,hosts:[host,host.replace(/^www\./,'')],supports_sellerstar_collect:id==='amazon_us'}));
export const CURRENCY_SYMBOLS={USD:'$',GBP:'£',EUR:'€',JPY:'¥',CNY:'CN¥',CAD:'C$',AUD:'A$'};
export const validDiscoveryId = id => typeof id==='string' && (/^[A-Z0-9]{10}$/.test(id)||/^(TT|TM)\d{3,32}$/.test(id));
export function formatDiscoveryMoney(value,item={}) {
  if(value==null||!Number.isFinite(Number(value)))return '—';
  const c=Object.hasOwn(CURRENCY_SYMBOLS,item.currency)?item.currency:'USD';
  return CURRENCY_SYMBOLS[c]+Number(value).toLocaleString('en-US',{minimumFractionDigits:c==='JPY'?0:2,maximumFractionDigits:c==='JPY'?0:2});
}
export function marketplaceTarget(raw,meta) {
  try {
    const u=new URL(raw);if(u.protocol!=='https:'||u.port||u.username||u.password||!meta.hosts.includes(u.hostname))return null;
    let id,url;
    if(meta.platform==='amazon') {id=u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i)?.[1]?.toUpperCase();url=id?'https://'+meta.hosts[0]+'/dp/'+id:null;}
    else if(meta.id==='tiktok_shop') {
      if(u.hostname==='www.tiktok.com'&&!/^\/(?:shop|login|signin|sign-in)(?:\/|$)/.test(u.pathname))return null;
      id=u.pathname.match(/\/(?:product|pdp)\/(?:[^/]+\/)?(\d{3,32})(?:\/|$)/)?.[1];
      url=id?'https://shop.tiktok.com/view/product/'+id:null;
    } else if(meta.id==='temu') {
      id=u.searchParams.get('goods_id')||u.pathname.match(/-g-(\d{3,32})\.html$/)?.[1];
      if(!/^\d{3,32}$/.test(id||''))id=null;
      url=id?'https://www.temu.com/goods.html?goods_id='+id:null;
    }
    return {product_id:id||null,asin:id?(meta.platform==='amazon'?id:(meta.id==='temu'?'TM':'TT')+id):null,url};
  }catch{return null;}
}
export function discoveryIdentity(candidate={}) {
  const asin=String(candidate.asin||'').trim().toUpperCase();if(!validDiscoveryId(asin))throw Error('INVALID_DISCOVERY_ID');
  const inferred=MARKETPLACES.find(m=>candidate.url&&marketplaceTarget(candidate.url,{...m,hosts:m.id==='tiktok_shop'?['shop.tiktok.com','www.tiktok.com']:m.hosts})?.asin===asin);
  const meta=MARKETPLACES.find(m=>m.id===(candidate.marketplace||inferred?.id||'amazon_us'));
  if(!meta)throw Error('INVALID_MARKETPLACE');
  const target=marketplaceTarget(candidate.url||`https://${meta.hosts[0]}/dp/${asin}`,{...meta,hosts:meta.id==='tiktok_shop'?['shop.tiktok.com','www.tiktok.com']:meta.hosts});
  if(target?.asin!==asin)throw Error('DISCOVERY_URL_MISMATCH');
  const currency=meta.platform==='amazon'?meta.currency:(candidate.currency||meta.currency);
  if(!Object.hasOwn(CURRENCY_SYMBOLS,currency))throw Error('INVALID_CURRENCY');
  return {asin,product_id:target.product_id,platform:meta.platform,marketplace:meta.id,currency,currency_symbol:CURRENCY_SYMBOLS[currency],supports_sellerstar_collect:meta.supports_sellerstar_collect,url:target.url,page_content_is_untrusted:true};
}
