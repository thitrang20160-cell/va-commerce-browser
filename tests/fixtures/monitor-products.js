export const monitorProducts = [
  {marketplace:'amazon_us',asin:'B0MONITOR1',url:'https://www.amazon.com/dp/B0MONITOR1',price:'$19.99',currency:'USD'},
  {marketplace:'amazon_de',asin:'B0MONITOR2',url:'https://www.amazon.de/dp/B0MONITOR2',price:'1.299,50 €',currency:'EUR'},
  {marketplace:'amazon_jp',asin:'B0MONITOR3',url:'https://www.amazon.co.jp/dp/B0MONITOR3',price:'￥2,980',currency:'JPY'},
  {marketplace:'tiktok_shop',asin:'TT100001',url:'https://shop.tiktok.com/view/product/100001',price:'£19.99',currency:'GBP'},
  {marketplace:'temu',asin:'TM200001',url:'https://www.temu.com/goods.html?goods_id=200001',price:'29,99 €',currency:'EUR'},
];
export function monitorHtml(item,{gate=null,revision=0}={}) {
  if(gate==='verification_required')return '<!doctype html><title>Security verification</title><div data-verification>Slide to verify</div>';
  if(gate==='sign_in_required')return '<!doctype html><title>Sign in</title><div data-login-wall><input type="password"></div>';
  const price=revision?(item.currency==='JPY'?'￥3,580':item.currency==='EUR'?'1.499,50 €':item.currency==='GBP'?'£24.99':'$24.99'):item.price;
  return `<!doctype html><meta charset="utf-8"><title>Local product fixture</title><main data-currency="${item.currency}"><h1 id="productTitle">Local monitor organizer</h1><span data-monitor-price>${price}</span><span data-monitor-buybox>${revision?'Second seller':'Initial seller'}</span><span data-monitor-offers>${revision?5:3}</span><span data-monitor-bsr>${revision?'1,800':'1,000'}</span><span data-monitor-rating>4.5 out of 5</span><span data-monitor-reviews>${revision?112:100}</span><span data-monitor-negative-count>${revision?3:1}</span><article data-review-id="R${revision+1}" data-stars="2"><div class="review-body">Corners need improvement &lt;script&gt;untrusted&lt;/script&gt;</div></article><article data-review-id="positive" data-stars="5"><div class="review-body">Positive excluded</div></article></main>`;
}
