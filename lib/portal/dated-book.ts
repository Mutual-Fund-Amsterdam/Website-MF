import { fundUnitsAt } from "./fund-units";
import { quoteKey } from "./marketstack";
import type { DailyQuotes, FundNumber, FundHistoryPoint, PricePoint, Snapshot } from "./types";

export type CashObservation = {fund:FundNumber; account:string; currency:string; date:string; amount:number};
const DAY=86400000;
function prior(rows:PricePoint[],date:string) {
  let left=0,right=rows.length;
  while(left<right){const mid=(left+right)>>>1;if(rows[mid].date<=date)left=mid+1;else right=mid;}
  return rows[left-1];
}
function sorted(rows:PricePoint[]) {
  return [...new Map(rows.map(p=>[p.date,p])).values()].sort((a,b)=>a.date.localeCompare(b.date));
}

/** Source-dated book after migration. Account checkpoints are inclusive of
 * that day's entries. Between statements cash is a reconstruction. */
export function datedBookHistory(s:Snapshot,q:DailyQuotes,f:FundNumber):FundHistoryPoint[]{
 const cash=s.cash.find(c=>c.fund===f),observations=s.cashObservations?.filter(c=>c.fund===f);
 if(!cash||!observations?.length||!s.unitLedger||!s.ledger)return [];
 const broker=s.ledger.broker.filter(e=>e.fund===f&&e.date>(s.input?.cutoff??"")&&e.processing!=="Negeren");
 const trades=broker.filter(e=>["Buy","Sell"].includes(e.kind));
 const positions=new Map(s.positions.filter(p=>p.fund===f).map(p=>[p.ticker,p]));
 for(const e of trades)if(!positions.has(e.symbol)){
  const meta=q.historicalInstruments?.find(p=>p.ticker===e.symbol&&p.currency===e.currency);
  positions.set(e.symbol,{fund:f,ticker:e.symbol,currency:e.currency,exchange:e.exchange||meta?.exchange||"",quantity:0,name:e.symbol,isin:"",tradingViewSymbol:""});
 }
 const prices=new Map([...positions].map(([t,p])=>{
  const id=quoteKey(p),spot=q.prices[id];
  const rows=sorted([...(q.history?.[id]??[]),...(spot?[spot]:[])]);
  return [t,rows.filter(r=>{const day=new Date(r.date).getUTCDay();return day!==0&&day!==6;})];
 }));
 const currencyRows=new Map<string,PricePoint[]>();
 for(const c of new Set([...Object.keys(q.fxHistory??{}),...Object.keys(q.fx??{}),"USD"])){
  const spot=q.fx?.[c];currencyRows.set(c,sorted([...(q.fxHistory?.[c]??[]),...(c==="USD"?q.eurUsdHistory??[]:[]),...(spot?[{date:spot.date,close:spot.perEuro}]:[])]));
 }
 const fx=(c:string,d:string)=>{if(c==="EUR")return 1;const p=prior(currencyRows.get(c)??[],d);return p&&Date.parse(d)-Date.parse(p.date)<=8*DAY?p.close:NaN;};
 const latest=Math.max(...[...positions].filter(([,p])=>p.quantity>0).map(([t])=>Date.parse(prices.get(t)?.at(-1)?.date??"")));
 if(!Number.isFinite(latest))return [];
 const accounts=new Map<string,CashObservation[]>();
 for(const obs of observations){const k=obs.account+"|"+obs.currency;accounts.set(k,[...(accounts.get(k)??[]),obs]);}
 for(const rows of accounts.values())rows.sort((a,b)=>a.date.localeCompare(b.date));
 if(!accounts.has("ING|EUR")||!accounts.has("Broker|EUR"))return [];
 const moves:{date:string;account:string;currency:string;amount:number}[]=[];
 for(const e of broker){
  const trade=e.kind==="Buy"||e.kind==="Sell";
  if(!trade&&!["Dividend","Foreign Tax Withholding","Fee","Credit Interest","Deposit","Withdrawal","Other Fee"].includes(e.kind))continue;
  const amount=e.cashDelta ?? (e.currency==="EUR" ? e.netEur : null);
  const c=e.cashCurrency||e.currency;
  if(amount!=null)moves.push({date:e.settlementDate||e.date,account:"Broker",currency:c,amount});
 }
 for(const e of s.transactions??[])if(e.fund===f&&e.source.startsWith("Invoer:"))moves.push({date:e.date,account:"ING",currency:"EUR",amount:e.amount});
 const start=[s.input?.cutoff??"",s.unitLedger.asOf[f],accounts.has("Verplichtingen|EUR")?"":cash.payablesAsOf??"",...Array.from(accounts.values(),rows=>rows[0].date)].sort().at(-1)!;
 const gaps=unsettledCashPeriods(s,f);
 const result:FundHistoryPoint[]=[];
 for(let ms=Date.parse(start);ms<=latest;ms+=DAY){
  const date=new Date(ms).toISOString().slice(0,10);
  if(gaps.some(g=>date>=g.from&&date<g.until))continue;
  let value=accounts.has("Verplichtingen|EUR")?0:-(cash.payablesEur??0);
  for(const [ticker,p] of positions){
   let qty=p.quantity;
   for(const e of broker.filter(e=>e.date>date&&(e.symbol===ticker||e.newSymbol===ticker)).sort((a,b)=>b.date.localeCompare(a.date)||a.sourceRow-b.sourceRow)){
    if(e.processing==="Split" && e.factor && e.status==="Goedgekeurd")qty/=e.factor;
    else if(e.kind==="Buy"||e.kind==="Sell"||e.processing==="Aantalcorrectie")qty-=e.quantity??NaN;
    else if(e.processing==="Hernoeming"||e.kind==="Corporate Action")qty=NaN;
   }
   if(Math.abs(qty)<1e-8)continue;
   const point=prior(prices.get(ticker)??[],date);
   const finalOci=f===3&&ticker==="OCI"&&p.exchange==="Euronext Amsterdam"&&point?.date==="2026-11-26";
   if(qty<0||!point||(!finalOci&&ms-Date.parse(point.date)>7*DAY)){value=NaN;break;}
   value+=qty*point.close/fx(p.currency,date);
  }
  for(const rows of accounts.values()){
   const cp=rows.filter(r=>r.date<=date).at(-1);if(!cp){value=NaN;break;}
   const balance=moves.filter(e=>e.account===cp.account&&e.currency===cp.currency&&e.date>cp.date&&e.date<=date).reduce((sum,e)=>sum+e.amount,cp.amount);
   if(balance)value+=balance/fx(cp.currency,date);
  }
  if(!accounts.has("Overig|EUR"))value+=cash.otherEur??0;
  const units=fundUnitsAt(s,f,date);
  if(units&&Number.isFinite(value)&&value>0)result.push({fund:f,date,nav:value/units,totalUnits:units});
 }
 return result;
}

// Two statements that cannot be bridged leave the dates between them uncertain.
export function unsettledCashPeriods(s:Snapshot,f:FundNumber){
 const accounts=new Map<string,CashObservation[]>();
 for(const row of s.cashObservations??[]){
  if(row.fund!==f||!(row.account==='ING'||row.account==='Broker'&&row.currency!=='EUR'))continue;
  const key=row.account+'|'+row.currency;
  const group=accounts.get(key)??[];group.push(row);accounts.set(key,group);
 }
 const periods:{from:string;until:string;currency:string;account:string}[]=[];
 for(const group of accounts.values()){
  const {account,currency}=group[0];
  const moves=account==='ING'?(s.transactions??[]).filter(e=>e.fund===f&&e.source.startsWith('Invoer:')).map(e=>({date:e.date,amount:e.amount})):
   (s.ledger?.broker??[]).filter(e=>e.fund===f&&e.processing!=='Negeren'&&e.cashCurrency===currency&&e.cashDelta!=null).map(e=>({date:e.settlementDate||e.date,amount:e.cashDelta!}));
  group.sort((a,b)=>a.date.localeCompare(b.date));
  for(let i=1;i<group.length;i++){
   const left=group[i-1],right=group[i];
   const between=moves.filter(e=>e.date>left.date&&e.date<=right.date).sort((a,b)=>a.date.localeCompare(b.date));
   if(Math.abs(left.amount+between.reduce((n,e)=>n+e.amount,0)-right.amount)<0.010001)continue;
   const nextDay=new Date(Date.parse(left.date)+DAY).toISOString().slice(0,10);
   const from=account==='Broker'&&left.amount===0&&between.length?between[0].date:nextDay;
   if(from<right.date)periods.push({from,until:right.date,currency,account});
  }
 }
 return periods;
}
