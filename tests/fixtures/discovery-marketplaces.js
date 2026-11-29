export const marketplaceFixtures=[
 ['amazon_us','https://www.amazon.com/s?k=tray','$29.99',29.99,'4.6 out of 5 stars','1,234 ratings','500+ bought in past month'],
 ['amazon_uk','https://www.amazon.co.uk/s?k=tray','£19.99',19.99,'4.6 out of 5 stars','1,234 ratings','500+ bought in past month'],
 ['amazon_de','https://www.amazon.de/s?k=tray','1.299,50 €',1299.5,'4,6 von 5 Sternen','1.234','500+ Mal im letzten Monat gekauft'],
 ['amazon_fr','https://www.amazon.fr/s?k=tray','29,99 €',29.99,'4,6 sur 5 étoiles','1 234','500+ achetés au cours du mois dernier'],
 ['amazon_it','https://www.amazon.it/s?k=tray','29,99 €',29.99,'4,6 su 5 stelle','1.234','500+ acquistati nel mese scorso'],
 ['amazon_es','https://www.amazon.es/s?k=tray','29,99 €',29.99,'4,6 de 5 estrellas','1.234','500+ comprados el mes pasado'],
 ['amazon_jp','https://www.amazon.co.jp/s?k=tray','￥2,980',2980,'5つ星のうち4.6','1,234','過去1か月で500点以上購入'],
 ['tiktok_shop','https://shop.tiktok.com/search?keyword=tray','£19.99',19.99,'4.6','1.2K reviews','500 sold'],
 ['temu','https://www.temu.com/search_result.html?search_key=tray','29,99 €',29.99,'4.6','1.2K reviews','500 sold'],
].map(([id,url,price,amount,rating,reviews,sales],index)=>({id,url,price,amount,rating,reviews,sales,product_id:id.startsWith('amazon')?'B0M6TEST01':String(123456789012345+index)}));
export function fixtureLink(f){return f.id.startsWith('amazon')?new URL('/dp/'+f.product_id,f.url).href:f.id==='temu'?'https://www.temu.com/goods.html?goods_id='+f.product_id:'https://www.tiktok.com/shop/pdp/organizer/'+f.product_id;}
export function marketplaceHtml(f,{challenge=false,login=false}={}) {
 const amazon=f.id.startsWith('amazon');
 const card=`<article ${amazon?'data-component-type="s-search-result"':'data-testid="product-card"'}><a href="${fixtureLink(f)}"><h2>Modular organizer tray</h2><img alt="Modular tray" src="https://${amazon?'m.media-amazon.com':f.id==='temu'?'img.kwcdn.com':'p16.tiktokcdn.com'}/fixture.png"></a><span class="${amazon?'a-price':'product-price'}">${amazon?'<span class="a-offscreen">'+f.price+'</span>':f.price}</span><span class="${amazon?'a-icon-star-small':'rating'}">${amazon?'<span class="a-icon-alt">'+f.rating+'</span>':f.rating}</span><a href="#customerReviews" class="reviews">${f.reviews}</a><span>${f.sales}</span><span class="shop-name">Fixture factory</span></article>`;
 return `<!doctype html><html><head><meta charset="utf-8"><title>${challenge?'Security verification':login?'Sign in':'Marketplace fixture'}</title></head><body>${challenge?'<div data-verification>Slide to verify</div>':login?'<div data-login-wall>Sign in to continue</div>':''}<main>${card}</main></body></html>`;
}
