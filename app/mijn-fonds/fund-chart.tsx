"use client";
import ChartPeriod from "@/components/portal/chart-period";
import ChartFrame from "@/components/portal/chart-frame";
import {useState} from "react";
import {CartesianGrid,ComposedChart,Line,ReferenceLine,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {chartPeriod,comparisonChartRows,type FundChartPeriod,type MeetingComparison} from "@/lib/portal/comparison";
import styles from "./page.module.css";

export default function FundChart({comparisons,fund,cashGaps=[]}: {cashGaps?:{from:string;until:string}[];comparisons:{year:MeetingComparison;historical:MeetingComparison};fund:number}){
 const [mode,setMode]=useState<"year"|"historical">("year");
 const comparison=comparisons[mode];
 const [period,setPeriod]=useState<FundChartPeriod>("all");
 const rows=mode==="year"?comparison.points:chartPeriod(comparison.points,period,comparison.start);
 // These adjacent Index entries have a documented booking-order conflict.
 // Match the observed change too, so a corrected workbook clears the warning.
 const conflict=({1:{from:"2022-12-31",to:"2023-01-01",change:0.09042213},2:{from:"2023-02-28",to:"2023-03-01",change:-0.24232274}} as Record<number,{from:string;to:string;change:number}>)[fund];
 const gap=mode==="historical"&&conflict&&rows.some((p,i)=>{
  const previous=rows[i-1];
  return previous?.date===conflict.from&&p.date===conflict.to&&Math.abs((1+p.fund)/(1+previous.fund)-1-conflict.change)<1e-7;
 });
 const observations = new Map(rows.map(p => [p.date,p]));
 const benchmarkDates = new Map(comparison.benchmarkHistory?.map(p => [p.date,p.benchmark]));
 const chartRows=comparisonChartRows({...comparison,points:rows},gap?[conflict.from,conflict.to]:[]);
 for(const row of chartRows)if(cashGaps.some(g=>row.date>=g.from&&row.date<g.until)&&!observations.has(row.date)){row.fund=null;row.lineFund=null;}
 const pct=(v:number)=>`${(v*100).toLocaleString("nl-NL",{maximumFractionDigits:2})}%`;
 const date=(v:string)=>new Intl.DateTimeFormat("nl-NL",{dateStyle:"medium"}).format(new Date(v+"T12:00:00"));
 return <ChartFrame title="Fondsrendement"><section className={styles.panel}><p className="eyebrow">Historische ontwikkeling</p><h2>Fondsrendement.</h2>
  <p className={styles.chartCaption}>Startpunt (0%) · {mode==="year"?"eerste meeting, ":"historische start, "}{new Intl.DateTimeFormat("nl-NL",{dateStyle:"long"}).format(new Date(comparison.start+"T12:00:00"))}.</p>
  <div className={styles.historyPeriods} role="group" aria-label="Vergelijking">{([["year","Dit fondsjaar"],["historical","Historisch tegenover S&P 500"]] as const).map(([id,label])=><button type="button" key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}</div>
  {mode==="historical"&&<ChartPeriod value={period} onChange={setPeriod} options={[["6m","6 maanden"],["1y","1 jaar"],["2y","2 jaar"],["all","Hele periode"]]} />}
  <div className={styles.memberLegend}><span><i/>Fonds {fund}</span><span><i/>S&amp;P 500 (EUR)</span></div>
  {rows.length>0?<div data-plot className={styles.fundChart}><ResponsiveContainer width="100%" height="100%"><ComposedChart accessibilityLayer data={chartRows}>
   <CartesianGrid stroke="rgba(233,229,218,.1)" vertical={false}/>
   <XAxis dataKey="timestamp" type="number" domain={["dataMin","dataMax"]} stroke="#abb2b9" minTickGap={45} tickFormatter={v=>date(new Date(v).toISOString().slice(0,10))}/>
   <YAxis orientation="right" width={90} stroke="#abb2b9" tickFormatter={pct} domain={[(min:number)=>Math.min(-.01,min),(max:number)=>Math.max(.01,max)]}/>
   <ReferenceLine y={0} stroke="#c7c4bc" strokeDasharray="5 5" label={{value:"0%",fill:"#c7c4bc",position:"insideTopLeft"}}/>
   <ReferenceLine x={Date.parse(comparison.start)} stroke="#c7c4bc" strokeDasharray="3 5"/>
   <Tooltip filterNull={false} content={({active,label})=>{
     if (!active || typeof label !== "number") return null;
     const day=new Date(label).toISOString().slice(0,10);
     const point=observations.get(day);
     const benchmark=point?.benchmark ?? benchmarkDates.get(day);
     return <div className={styles.historyTooltip}><b>{date(day)}</b>
       <p>Fonds {fund}: {point ? pct(point.fund) : "Geen fondsstand"}{point?.estimated ? " (geschat)" : ""}{gap && (day===conflict.from || day===conflict.to) ? " (boekingsdatum onzeker)" : ""}</p>
       <p>S&amp;P 500: {benchmark == null ? "Geen benchmarkstand" : pct(benchmark)}</p>
     </div>;
   }}/>
   <Line type="linear" dataKey="lineFund" name={`Fonds ${fund}`} stroke="#5893b1" dot={false} isAnimationActive={false} connectNulls={!cashGaps.length}/>
   <Line type="linear" dataKey="benchmark" name="S&P 500 (EUR)" stroke="#c9cdd2" dot={false} isAnimationActive={false} connectNulls/>
  </ComposedChart></ResponsiveContainer></div>:<p className={styles.muted}>Voor deze periode zijn nog geen fondswaarden beschikbaar.</p>}
  <p className={styles.chartCaption}>De lijnen verbinden de beschikbare meetpunten. {comparison.dailyFrom?"Binnen dit fondsjaar zijn tussenliggende deelwaarden geschat. ":""}{mode==="year"&&rows[0]?.estimated?"De deelwaarde op de eerste meeting is nog niet bevestigd. ":""}{gap?`De boekingsvolgorde is onzeker tussen ${date(conflict.from)} en ${date(conflict.to)}. De lijn overbrugt deze twee bronstanden. `:""}{rows.length>0?`Peildatum: ${date(rows.at(-1)!.date)}.`:""}</p>
 </section></ChartFrame>;
}
