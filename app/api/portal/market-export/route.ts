import { NextResponse } from "next/server";
import { getMemberSession, getDailyQuotes } from "@/lib/portal/store";
import { quoteKey } from "@/lib/portal/marketstack";

export async function GET(){
 const headers={"Cache-Control":"private, no-store"};
 const session=await getMemberSession();
 if(session?.member.role.toLowerCase()!=="hoofdbestuurder")return NextResponse.json({error:"Alleen hoofdbestuur."},{status:403,headers});
 const q=await getDailyQuotes();
 if(!q)return NextResponse.json({error:"Koersen ontbreken."},{status:503,headers});
 const quotes:Record<string,[string,string,number]>={};
 for(const p of session.snapshot.positions){
  const k=quoteKey(p),obs=q.prices[k];
  if(!obs||obs.currency!==p.currency)return NextResponse.json({error:"Koers ontbreekt voor "+p.ticker},{status:409,headers});
  quotes[k]=[obs.currency,obs.date,obs.close];
 }
 const date=Object.values(quotes).map(row=>row[1]).sort().at(-1);
 const fx:Record<string,[string,number][]>={};
 for(const [currency,rate] of Object.entries(q.fx??{})){
  if(!rate||!date)continue;
  const rows=new Map((q.fxHistory?.[currency]??[]).filter(p=>p.date>=date.slice(0,4)+"-01-01"&&p.date<=date).map(p=>[p.date,p.close]));
  if(rate.date<=date)rows.set(rate.date,rate.perEuro);
  fx[currency]=[...rows].sort(([a],[b])=>a.localeCompare(b));
 }
 return NextResponse.json({format:"MF-KOERSEN-1",date,quotes,fx},{headers:{...headers,"Content-Disposition":'attachment; filename="Portaalkoersen.json"'}});
}
