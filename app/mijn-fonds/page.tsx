import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getDailyQuotes, getFundDailyValues, getMemberSession, integrationGet } from "@/lib/portal/store";
import { quoteKey } from "@/lib/portal/marketstack";
import { unsettledCashPeriods } from "@/lib/portal/dated-book";
import { averageCost } from "@/lib/portal/position-cost";
import { portfolioView } from "@/lib/portal/portfolio";
import { memberValuesAtNav } from "@/lib/portal/member-history";
import {cashReviewIssues} from '@/lib/portal/cash-review';
import {currentBookPoint} from '@/lib/portal/book-valuation';
import type { FundNumber } from "@/lib/portal/types";
import { StockCharts } from "./market-chart";
import FundChart from "./fund-chart";
import FeedbackForm from "./feedback-form";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import {dailyChange} from "@/lib/portal/performance";
import {comparisonModes} from "@/lib/portal/comparison";
import {chartNav} from "@/lib/portal/chart-nav";
import {currentBookIssues} from "@/lib/portal/current-fund-history";
import MemberChart from "./member-chart";
import Composition from "./composition";
import {calculateRiskReport,riskCacheKey,type RiskReport} from "@/lib/portal/risk-report";
import RiskIndicators from "./risk-indicators";
import LogoutButton from "./logout-button";
import FundTabs from './fund-tabs';
import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mijn fonds", robots: { index: false, follow: false } };

const eur = (value: number) => `€ ${value.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (value: number) => `${(value * 100).toLocaleString("nl-NL", { maximumFractionDigits: 1 })}%`;
const date = (iso: string | null) => iso ? new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium" }).format(new Date(`${iso}T12:00:00`)) : "Geen peildatum";

export default async function FundPage({ searchParams }: { searchParams: Promise<{ fonds?: string; aandeel?: string }> }) {
  const session = await getMemberSession();
  if (!session) redirect("/inloggen");
  const { member, snapshot } = session;
  const query = await searchParams;
  const selected = Number(query.fonds) as FundNumber;
  const fund = member.allowedFunds.includes(selected) ? selected : member.fund;
  const positions = snapshot.positions.filter((position) => position.fund === fund);
  const [quotes, dailyFundValues] = await Promise.all([getDailyQuotes(), getFundDailyValues(snapshot)]);
  const cash = snapshot.cash.find((item) => item.fund === fund);
  const view = portfolioView(positions, cash, quotes);
  const cashIssues=cashReviewIssues(snapshot,fund);
  const admin = member.role.toLowerCase() === "hoofdbestuurder";
  const ownFund = fund === member.fund;
  const reconstructed = chartNav(snapshot, quotes, fund, dailyFundValues);
  const bookIssues=currentBookIssues(snapshot,fund);
  const lastReported=(snapshot.fundHistory??[]).filter(p=>p.fund===fund).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
  const bookPoint=currentBookPoint(snapshot,quotes,fund);
  // Keep the remaining holdings visible if even the final OCI close is unavailable.
  const unpriced = view.valued.filter(item => item.valueEur === null);
  const onlyOciMissing = fund === 3 && unpriced.length > 0 && unpriced.every(({ position }) =>
    position.ticker.toUpperCase() === "OCI" && position.exchange === "Euronext Amsterdam");
  const pricedPositions = view.valued.filter(item => item.valueEur !== null).map(item => item.position);
  const subtotal = onlyOciMissing
    ? currentBookPoint({ ...snapshot, positions: pricedPositions }, quotes, fund)
    : null;
  const allocation = subtotal ? portfolioView(pricedPositions, cash, quotes) : view;
  const priceDates=positions.map(p=>quotes?.prices[quoteKey(p)]?.date);
  const commonPriceDate=priceDates.filter((d):d is string=>!!d).sort()[0];
  const useReported=bookIssues.length>0||!!lastReported&&(priceDates.some(d=>!d)||!commonPriceDate||commonPriceDate<=lastReported.date);
  const displayedFundValue=snapshot.unitLedger?(bookPoint?.fundValue??subtotal?.fundValue??null):useReported ? (lastReported?lastReported.nav*lastReported.totalUnits:null) : view.fundValue;
  const history = ownFund ? memberValuesAtNav(member, snapshot, reconstructed) : [];
  // The summary and chart must use the same valuation and cashflow cutoff.
  const personalPoint = history.at(-1);
  const personalValue = !ownFund ? null : subtotal
    ? memberValuesAtNav(member, snapshot, [subtotal])[0]?.value ?? null
    : snapshot.unitLedger && !bookPoint ? null : personalPoint?.value ?? member.sourceValue;
  const savedRisk=await integrationGet<RiskReport>(`risk:${snapshot.digest}`);
  const riskReport=savedRisk?.method==="risk-5"&&savedRisk.cacheKey===riskCacheKey(snapshot,quotes,dailyFundValues)?savedRisk:calculateRiskReport(snapshot,quotes,dailyFundValues);
  const risk=riskReport.funds[fund];
  const stockShare = allocation.fundValue && allocation.stockValue !== null ? allocation.stockValue / allocation.fundValue : null;
  const cashShare = allocation.fundValue && allocation.cashValue !== null ? allocation.cashValue / allocation.fundValue : null;
  const largestSector = view.sectors[0];
  const largestPosition = view.valued.filter((item) => item.valueEur !== null).sort((a, b) => b.valueEur! - a.valueEur!)[0];
  const stockSeries = view.valued.map(({ position }) => ({ id: quoteKey(position), name: position.name, currency: position.currency, tradingViewSymbol: position.tradingViewSymbol, points: quotes?.history?.[quoteKey(position)] ?? [] }));

  return <main id="main-content" className={`page-shell ${styles.main}`}><div className="container">
    <div className={styles.top}><div><p className="eyebrow">Ledenomgeving / fonds {fund}</p><h1>Welkom, {member.name.split(" ")[0]}.</h1></div><LogoutButton /></div>
    {admin && <nav className={styles.boardNav} aria-label="Bestuur"><a href="/beheer/import">Excel importeren</a><a href="/beheer/feedback">Ontvangen feedback van leden →</a></nav>}
    <FundTabs member={member} active={fund}/>

    <div className={styles.cards}>
      <article><span>{subtotal ? "Fondswaarde exclusief OCI" : "Totale fondswaarde"}</span><strong>{displayedFundValue !== null ? eur(displayedFundValue) : "—"}</strong></article>
      <article><span>Jouw participatie</span><strong>{ownFund && member.participation !== null ? pct(member.participation) : "—"}</strong></article>
      <article><span>{subtotal ? "Jouw positie exclusief OCI" : "Jouw positie"}</span><strong>{personalValue !== null ? eur(personalValue) : "—"}</strong></article>
    </div>

    {!snapshot.unitLedger&&bookIssues.length>0&&<p className={styles.notice}>Een deel van de historische cijfers is nog niet beschikbaar.</p>}

    {unsettledCashPeriods(snapshot,fund).map(g=><p className={styles.notice} key={g.account+g.currency+g.from}>De historische fonds- en ledenwaarden vanaf {date(g.from)} tot de bevestigde stand van {date(g.until)} ontbreken. De boekingen op {g.account} in {g.currency} verklaren het verschil tussen de twee saldi nog niet volledig.</p>)}
    {ownFund && <MemberChart points={history} unavailableReason={cashIssues.length ? "De actuele waarde is nog niet beschikbaar." : undefined}/>}

    <section className={styles.panel}><div className={styles.sectionHeader}><div><p className="eyebrow">Fonds {fund}</p><h2>Actuele portefeuille.</h2></div><span className={styles.dataTag}>{positions.length} posities</span></div>
      <div className={styles.tableScroll}><div className={styles.table}><div className={`${styles.row} ${styles.head}`}><span>Aandeel</span><span>Aantal</span><span>Gem. aankoopprijs</span><span>Slotkoers</span><span title="Verandering ten opzichte van de vorige handelsdag">Dag</span><span>Rendement</span><span>Waarde</span><span>{subtotal ? "Gewicht excl. OCI" : "Fondsgewicht"}</span></div>
        {view.valued.map(({ position, quote, valueEur, usesClosingQuote }, index) => {
          const cost = averageCost(position,snapshot.ledger?.broker ?? []);
          const gain = cost !== null && quote?.currency === position.currency ? quote.close / cost - 1 : null;
          const key = quoteKey(position);
          const prices = quotes?.history?.[key] ?? [];
          // A calendar series can include weekend rows. Compare exchange closes on weekdays.
          const tradingDays = prices.filter(p => {
            const weekday = new Date(p.date).getUTCDay();
            return weekday > 0 && weekday < 6;
          });
          const quoteDay = quote ? new Date(quote.date).getUTCDay() : 0;
          const change = !usesClosingQuote && quote && quoteDay > 0 && quoteDay < 6 ? dailyChange(tradingDays,quote.date,quote.close) : null;
          const direction = change === null || change === 0 ? "neutral" : change > 0 ? "up" : "down";
          const dayLabel = change === null ? "Vorige handelsdag niet beschikbaar" : new Intl.NumberFormat("nl-NL", {
            style:"percent",signDisplay:"exceptZero",minimumFractionDigits:2,maximumFractionDigits:2
          }).format(change);
          return <div className={styles.row} key={`${quoteKey(position)}-${index}`}>
            <span className={styles.stockName}><Link href={`/mijn-fonds?fonds=${fund}&aandeel=${encodeURIComponent(quoteKey(position))}#koersverloop`}>{position.name}</Link><small>{position.ticker} · {position.exchange}</small></span>
            <span>{position.quantity.toLocaleString("nl-NL")}</span>
            <span title={cost === null ? "Kostprijs niet aantoonbaar uit de aankoopgeschiedenis" : undefined}>{cost === null ? "—" : position.currency+" "+cost.toLocaleString("nl-NL",{minimumFractionDigits:2,maximumFractionDigits:3})}</span>
            <span>{quote ? `${quote.currency} ${quote.close.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: usesClosingQuote ? 4 : 2 })}` : "—"}<small>{quote ? `${usesClosingQuote ? "Laatst bekende koers · " : ""}${date(quote.date)}` : "Koers ontbreekt"}</small></span>
            <span className={styles.dayChange} data-direction={direction} title={dayLabel}>
              {direction === "up" && <ArrowUpRight size={13} aria-hidden="true"/>}
              {direction === "down" && <ArrowDownRight size={13} aria-hidden="true"/>}
              {change === null ? "—" : dayLabel}
            </span>
            <span className={styles.dayChange} data-direction={gain === null || Math.round(gain*10000) === 0 ? "neutral" : gain>0 ? "up" : "down"}>{gain === null ? "—" : gain.toLocaleString("nl-NL",{style:"percent",signDisplay:"exceptZero",minimumFractionDigits:2,maximumFractionDigits:2})}</span>
            <span>{valueEur !== null ? eur(valueEur) : "—"}</span>
            <span>{!cashIssues.length&&valueEur !== null && allocation.fundValue ? pct(valueEur / allocation.fundValue) : "—"}</span>
          </div>;
        })}
      </div></div>
      <p className={styles.muted}>Het getoonde rendement vergelijkt de slotkoers met de gewogen aankoopprijs inclusief aankoopkosten, beide in de valuta van het aandeel. Wisselkoersresultaat tegenover de euro telt hierin niet mee. Deelverkopen behouden de gemiddelde kostprijs, splits verdelen die over het nieuwe aantal en na volledige verkoop begint een nieuwe positie. Dividend en gerealiseerde resultaten vallen erbuiten. Een streepje bij de aankoopprijs betekent dat de kostprijs ontbreekt.</p>
      {!subtotal && view.missing.length > 0 && <p className={styles.notice}>Voor {view.missing.length} {view.missing.length === 1 ? "positie" : "posities"} ontbreekt een passende koers of wisselkoers. Daarom zijn fondswegingen en de actuele fondswaarde nog niet volledig berekend.</p>}
    </section>

    <div className={styles.grid}>
      <section className={styles.panel}><p className="eyebrow">Liquiditeit</p><h2>Beschikbare cash.</h2><strong className={styles.bigNumber}>{!cashIssues.length&&view.cashValue !== null ? eur(Math.max(0, view.cashValue - 200)) : "Nog niet vastgesteld"}</strong></section>
      <section className={styles.panel}><p className="eyebrow">Verdeling bezittingen</p><h2>{subtotal ? "Cash & aandelen excl. OCI." : "Cash & aandelen."}</h2>{!cashIssues.length&&allocation.assetValue !== null && allocation.assetValue > 0 && stockShare !== null && cashShare !== null ? <Composition stocks={allocation.stockValue!} cash={allocation.cashValue!} other={allocation.otherValue??0} total={allocation.assetValue}/> : <div className={styles.compEmpty}>Verdeling verschijnt zodra cashstanden, koersen en wisselkoersen zijn aangesloten.</div>}</section>
    </div>

    <div className={styles.grid}>
      <section className={styles.panel}><p className="eyebrow" title="Sectorindeling uit de gezamenlijke aandelencatalogus van de fondsadministratie">Spreiding</p><h2>{subtotal ? "Sectoren excl. OCI." : "Sectoren."}</h2>{view.sectors.length ? <><div className={styles.sectorList}>{view.sectors.map((sector) => <div key={sector.name}><div><span>{sector.name}</span><b>{allocation.stockValue ? pct(sector.value / allocation.stockValue) : "—"}</b></div><progress max={allocation.stockValue ?? 1} value={sector.value}/></div>)}</div></> : <div className={styles.compEmpty}>Sectorverdeling verschijnt zodra koersen beschikbaar zijn.</div>}</section>
      <section className={styles.panel}><p className="eyebrow">Risico</p><h2>Indicatoren.</h2>{cashIssues.length?<p className={styles.muted}>Risicocijfers zijn nog niet beschikbaar.</p>:<RiskIndicators risk={risk}/>}<div className={styles.riskSignals}>{!subtotal&&!cashIssues.length&&cashShare !== null && <p>Cashgewicht: <b>{pct(cashShare)}</b>{cashShare > 0.2 ? " · boven signaleringsgrens 20%" : ""}</p>}{largestSector && view.stockValue !== null && <p>Grootste sector: <b>{largestSector.name} ({pct(largestSector.value / view.stockValue)})</b>{largestSector.value / view.stockValue > 0.35 ? " · boven signaleringsgrens 35%" : ""}</p>}{!cashIssues.length&&largestPosition && view.fundValue !== null && <p>Grootste positie: <b>{largestPosition.position.name} ({pct(largestPosition.valueEur! / view.fundValue)})</b></p>}</div></section>
    </div>

    {cashIssues.length===0&&<FundChart cashGaps={unsettledCashPeriods(snapshot,fund)} comparisons={comparisonModes(reconstructed,quotes,fund===2?"2022-09-21":"2022-10-21")} fund={fund}/>}
    <StockCharts key={query.aandeel ?? "eerste"} stocks={stockSeries} initialSelected={query.aandeel}/>
    <FeedbackForm fund={fund}/>
  </div></main>;
}
