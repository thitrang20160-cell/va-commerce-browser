(() => {
  const symbols={USD:'$',GBP:'£',EUR:'€',JPY:'¥',CNY:'CN¥',CAD:'C$',AUD:'A$'};
  window.discoveryMoney=(value,item={})=>{if(value==null||!Number.isFinite(Number(value)))return '—';const c=Object.hasOwn(symbols,item.currency)?item.currency:'USD';return symbols[c]+Number(value).toLocaleString('en-US',{minimumFractionDigits:c==='JPY'?0:2,maximumFractionDigits:c==='JPY'?0:2});};
  window.discoveryCanCollect=item=>item?.supports_sellerstar_collect!==false&&(!item?.marketplace||item.marketplace==='amazon_us')&&(!item?.platform||['amazon','amazon_us'].includes(item.platform));
})();
