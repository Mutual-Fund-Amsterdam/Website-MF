import type {InputSheet} from './input-workbook';
import type {Snapshot,FundNumber,DailyQuotes} from './types';
import {quoteKey} from './marketstack';
const txt=(v:unknown)=>String(v??'').trim();
const day=(v:unknown)=>v instanceof Date?v.toISOString().slice(0,10):txt(v);
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date());
const validDay=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&d<=today();

/** Current member units are the source. Legacy administration EUR totals are
 * reference calculations, not broker statements and not current NAV anchors. */
export function applyUnitLedger(snapshot:Snapshot,sheets:InputSheet[]){
 const ix=sheets.find(s=>s.sheet==='Fondsindex');
 if(txt(ix?.data[3]?.[15])!=='MF-UNITS-1')return;
 const dates={} as Record<FundNumber,string>;
 for(const row of ix!.data.slice(4,7)){
  const fund=Number(row[6]) as FundNumber,asOf=day(row[11]),payable=Number(row[12]??0),payableDate=day(row[14]);
  if(![1,2,3].includes(fund)||dates[fund]||!validDay(asOf)||!Number.isFinite(payable)||payable<0||Math.abs(payable*100-Math.round(payable*100))>1e-6||!validDay(payableDate))throw Error('Ongeldige deelbewijzenbasis of uitbetalingsverplichting in Fondsindex.');
  dates[fund]=asOf;
  const units=(snapshot.transactions??[]).filter(e=>e.fund===fund).reduce((n,e)=>n+e.units,0);
  if(!snapshot.totalUnitsByFund||units<=0||Math.abs(units-snapshot.totalUnitsByFund[fund])>1e-6)throw Error(`Deelbewijzen van fonds ${fund} sluiten niet aan op de huidige ledenboekingen.`);
  const cash=snapshot.cash.find(c=>c.fund===fund)!;cash.payablesEur=payable;cash.payablesAsOf=payableDate;
 }
 if(Object.keys(dates).length!==3)throw Error('Peildatum van deelbewijzen ontbreekt.');
 snapshot.unitLedger={version:1,asOf:dates};
 if(txt(ix?.data[3]?.[22])==='MF-CASH-BASIS-1')for(const cash of snapshot.cash)cash.basisNote=txt(ix!.data[cash.fund+3]?.[22]);
 const controls=sheets.find(s=>s.sheet==='Overzicht');
 const header=controls?.data.findIndex(r=>r.includes('Brondeelbewijzen'))??-1;
 if(controls&&header>=0){
  const headers=controls.data[header].map(txt),col=(n:string)=>headers.indexOf(n);
  for(const row of controls.data.slice(header+1)){
   const id=txt(row[col('Lid-ID')]);if(!id)break;
   const check=snapshot.ledger?.members.find(m=>m.id===id&&m.fund===Number(row[col('Fonds')]));
   if(check){check.sourceUnits=Number(row[col('Brondeelbewijzen')]);check.sourceUnitTolerance=Number(row[col('Tolerantie deelbewijzen')]);}
  }
 }
 if(ix!.data[3]?.[26]==="Cashfonds"){
  const balances=new Map<string,NonNullable<Snapshot["cashObservations"]>[number]>();
  const rates:Record<string,{date:string;close:number}[]>={};
  for(const row of ix!.data.slice(4)){
   if(row[26]!=null){const fund=Number(row[26]) as FundNumber,account=txt(row[27]),currency=txt(row[28]),date=day(row[29]),amount=Number(row[30]);
    if(![1,2,3].includes(fund)||!["Broker","ING","Overig","Verplichtingen"].includes(account)||!/^[A-Z]{3}$/.test(currency)||!validDay(date)||row[30]==null||!Number.isFinite(amount))throw Error("Ongeldige gedateerde kasstand.");
    const key=[fund,account,currency,date].join("|");if(balances.has(key))throw Error("Dubbele gedateerde kasstand.");balances.set(key,{fund,account,currency,date,amount});
   }
   if(row[31]!=null){const c=txt(row[31]),date=day(row[32]),close=Number(row[33]);
    if(!/^[A-Z]{3}$/.test(c)||!validDay(date)||!(close>0&&Number.isFinite(close)))throw Error("Ongeldige ECB-observatie.");
    (rates[c]??=[]).push({date,close});
   }
  }
  // The editable Cash rows are the current account statements. A correction
  // on the same date replaces the export's historical copy of that observation.
  for(const row of sheets.find(sheet=>sheet.sheet==='Cash')?.data.slice(5)??[]){
   if(![1,2,3].includes(Number(row[1]))||!row[2])continue;
   const fund=Number(row[1]) as FundNumber,account=txt(row[2]),currency=txt(row[3]),date=day(row[4]),amount=Number(row[5]);
   if(!validDay(date)||row[5]==null||!Number.isFinite(amount))throw Error('Ongeldige absolute kasstand op Cash.');
   balances.set([fund,account,currency,date].join('|'),{fund,account,currency,date,amount});
  }
  snapshot.cashObservations=[...balances.values()];snapshot.referenceFx=rates;
 }
 const sheet=sheets.find(s=>s.sheet==='Koersen');
 snapshot.manualPrices=[];
 type ImportedPrice = {ticker:string;exchange:string;date:string;close:number;currency:string;source:string;adjustedClose?:number;brokerName?:string};
 const rows:ImportedPrice[]=(sheet?.data.slice(5)??[]).filter(r=>txt(r[1])).map(r=>({ticker:txt(r[1]).toUpperCase(),exchange:txt(r[2]),date:day(r[3]),close:Number(r[4]),currency:txt(r[5]),source:txt(r[7])||'Handmatige koers in Excel'}));
 if(txt(ix?.data[3]?.[16])==='MF-PRICE-HISTORY-1'){
  const [adjustedHeader, nameHeader]=ix!.data[3].slice(23,25);
  for(const r of ix!.data.slice(4)){
   if(!txt(r[16]))continue;
   const price:ImportedPrice={ticker:txt(r[16]).toUpperCase(),exchange:txt(r[17]),date:day(r[18]),close:Number(r[19]),currency:txt(r[20]),source:txt(r[21])};
   if(adjustedHeader==='Adjusted close' && r[23]!=null)price.adjustedClose=Number(r[23]);
   if(nameHeader==='Instrumentnaam broker')price.brokerName=txt(r[24]);
   rows.push(price);
  }
 }
 const catalog=sheets.find(s=>s.sheet==='Aandelen');
 const known=(ticker:string,exchange:string,currency:string)=>snapshot.positions.some(p=>p.ticker===ticker&&p.exchange===exchange&&p.currency===currency)||catalog?.data.slice(5).some(r=>txt(r[1]).toUpperCase()===ticker&&txt(r[3])===currency&&txt(r[4])===exchange);
 for(const p of rows){
  if(!known(p.ticker,p.exchange,p.currency)){
   const trades=snapshot.ledger?.broker.filter(event=>event.symbol===p.ticker && event.currency===p.currency && (event.kind==='Buy'||event.kind==='Sell'))??[];
   const listed=snapshot.positions.some(position=>position.ticker===p.ticker)||catalog?.data.slice(5).some(row=>txt(row[1]).toUpperCase()===p.ticker);
   if(listed||!p.exchange||!p.source||!p.brokerName||!trades.some(event=>event.description===p.brokerName)||trades.some(event=>event.exchange && event.exchange!==p.exchange)){
    throw Error(`Koers ${p.ticker}: aandeel, beurs of valuta ontbreekt in de catalogus of brokerhistorie.`);
   }
  }
  if(!validDay(p.date)||!Number.isFinite(p.close)||p.close<=0)throw Error(`Ongeldige koers of koersdatum voor ${p.ticker}.`);
  if(p.adjustedClose!==undefined&&(!Number.isFinite(p.adjustedClose)||p.adjustedClose<=0)) throw Error(`Ongeldige aangepaste koers voor ${p.ticker}.`);
  snapshot.manualPrices.push({...(p.adjustedClose!==undefined?{adjustedClose:p.adjustedClose}:{}),symbol:p.ticker,exchange:p.exchange,currency:p.currency,date:p.date,close:p.close,source:p.source});
 }
}

/** Import only verified user-supplied observations; never calls a price API. */
export function mergeManualPrices(snapshot:Snapshot,previous:DailyQuotes|null,priorSnapshot?:Snapshot|null):DailyQuotes|null{
 if(!snapshot.manualPrices?.length&&!snapshot.referenceFx)return previous;
 const result:DailyQuotes={...(previous??{fetchedAt:new Date().toISOString()}),prices:{...previous?.prices},history:{...previous?.history}};
 let changed=false;
 for(const [currency,points] of Object.entries(snapshot.referenceFx??{})){
  const current=result.fxHistory?.[currency]??[],rows=new Map(current.map(p=>[p.date,p]));
  for(const point of points)if(rows.get(point.date)?.close!==point.close){changed=true;rows.set(point.date,point);}
  const history=[...rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
  result.fxHistory={...result.fxHistory,[currency]:history};
  if(currency==="USD")result.eurUsdHistory=[...new Map([...(result.eurUsdHistory??[]),...history].map(p=>[p.date,p])).values()].sort((a,b)=>a.date.localeCompare(b.date));
  const last=history.at(-1),spot=result.fx?.[currency];
  if(last&&(!spot||last.date>=spot.date&&last.close!==spot.perEuro||last.date>spot.date)){result.fx={...result.fx,[currency]:{currency,date:last.date,perEuro:last.close}};changed=true;}
 }
 const owned=new Map((priorSnapshot?.manualPrices??[]).map(p=>[[p.exchange,p.symbol,p.date].join("|"),p.close]));
 for(const p of snapshot.manualPrices??[]){
  const id=quoteKey({ticker:p.symbol,exchange:p.exchange}),old=result.prices[id],rows=result.history![id]??[];
  const existing=rows.find(r=>r.date===p.date);
  if(existing&&Math.abs(existing.close-p.close)>.005){
   const prior=owned.get([p.exchange,p.symbol,p.date].join("|"));
   if(prior===undefined||Math.abs(prior-existing.close)>.005)throw Error(`Tegenstrijdige historische koers voor ${p.symbol} op ${p.date}.`);
   result.history![id]=rows.map(r=>r.date===p.date?{date:p.date,close:p.close,adjustedClose:p.adjustedClose}:r);changed=true;
  }
  if(!existing){result.history![id]=[...rows,{date:p.date,close:p.close,...(p.adjustedClose!==undefined?{adjustedClose:p.adjustedClose}:{})}].sort((a,b)=>a.date.localeCompare(b.date));changed=true;}
  if(existing && p.adjustedClose!==undefined && existing.adjustedClose!==p.adjustedClose){
   result.history![id]=result.history![id].map(row=>row.date===p.date?{...row,adjustedClose:p.adjustedClose}:row);
   changed=true;
  }
  if(!old||old.date<p.date||old.date===p.date&&Math.abs(old.close-p.close)>.005){result.prices[id]=p;changed=true;}
 }
 if(changed)result.manualUpdatedAt=new Date().toISOString();
 return changed?result:previous;
}
