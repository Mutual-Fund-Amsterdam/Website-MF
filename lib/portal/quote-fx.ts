import type {DailyQuotes} from './types';
/** Select real saved FX observations only; no network, synthetic rates or future data. */
export function withCurrentFx(quotes:DailyQuotes,today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date())):DailyQuotes{
 const latestClose=Object.values(quotes.prices??{}).map(p=>p.date).filter(d=>d<=today).sort().at(-1);
 const asOf=latestClose??today;
 const fx={...quotes.fx};let changed=false;
 const currencies=new Set([...Object.keys(fx),...Object.keys(quotes.fxHistory??{}),...(quotes.eurUsdHistory?.length?['USD']:[])]);
 for(const currency of currencies){
  const spot=fx[currency];
  const rows=[...(currency==='USD'?quotes.eurUsdHistory??[]:[]),...(quotes.fxHistory?.[currency]??[])];
  if(spot)rows.unshift({date:spot.date,close:spot.perEuro});
  const point=rows.filter(p=>p.date<=asOf&&p.close>0&&Number.isFinite(p.close)).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
  if(point&&(!spot||point.date!==spot.date||point.close!==spot.perEuro)){fx[currency]={currency,date:point.date,perEuro:point.close};changed=true;}
  else if(!point&&spot){delete fx[currency];changed=true;}
 }
 return changed?{...quotes,fx}:quotes;
}
