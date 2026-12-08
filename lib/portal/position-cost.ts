import type { BrokerEvent } from "./ledger";
import type { Position } from "./types";
import { disclosedSplits } from "./history-splits";

const epsilon = 1e-7;
type Lot = { quantity: number; cost: number | null };

// Replay the book in its listed currency. The broker inventory checkpoint can reveal an
// unpriced transfer. Only a later, evidenced opening can restore its basis.
export function averageCost(position: Position, events: BrokerEvent[]): number | null {
  const relevant = events.filter(e => e.fund === position.fund &&
    (e.symbol === position.ticker || e.newSymbol === position.ticker) &&
    !(e.processing === "Negeren" && e.status === "Goedgekeurd"));
  const actions = disclosedSplits.filter(s => s.symbol === position.ticker &&
    !relevant.some(e => e.processing === "Split" && e.status === "Goedgekeurd" && e.date === s.date));
  const timeline = [
    ...actions.map(s => ({date:s.date, order:0, factor:s.factor, event:null as BrokerEvent | null})),
    ...relevant.map(e => ({date:e.date, order:e.kind === "Ankerpositie" ? 3 : e.processing === "Split" ? 0 : 1,
      factor:0, event:e})),
  ].sort((a,b) => a.date.localeCompare(b.date) || a.order-b.order ||
    (a.event?.source === "Invoer" && b.event?.source === "Invoer" ? 1 : -1) * ((a.event?.sourceRow ?? 0)-(b.event?.sourceRow ?? 0)));
  const lot: Lot = {quantity:0, cost:0};
  for (const {factor,event:e} of timeline) {
    if (!e) { lot.quantity *= factor; continue; }
    if (e.kind === "Ankerpositie") {
      if (e.basisNative != null && e.currency === position.currency && e.quantity != null) {
        lot.quantity=e.quantity; lot.cost=e.basisNative;
      } else if (e.quantity == null || Math.abs(lot.quantity-e.quantity)>epsilon) {
        lot.quantity=e.quantity ?? 0;
        lot.cost=e.quantity===0 ? 0 : null;
      }
    } else if (e.processing === "Split" && e.status === "Goedgekeurd" && e.factor && e.factor>0) {
      lot.quantity *= e.factor;
    } else if (e.kind === "Buy" && e.quantity && e.quantity>0) {
      const booked=e.nativeCash;
      const gross=e.price == null ? null : -e.price*e.quantity;
      const net=e.currency!==position.currency ? null : booked!=null && (e.source==="Invoer" || e.cashCurrency===e.currency) ? booked :
        e.currency==="EUR" ? e.netEur : gross!=null && e.grossEur && e.netEur!=null ? gross*e.netEur/e.grossEur : null;
      lot.cost=lot.cost!==null && net!=null && net<0 ? lot.cost-net : null;
      lot.quantity+=e.quantity;
    } else if (e.kind === "Sell" && e.quantity && e.quantity<0) {
      const left=lot.quantity+e.quantity;
      lot.cost=left < -epsilon ? null : Math.abs(left)<epsilon ? 0 :
        lot.cost===null ? null : lot.cost*left/lot.quantity;
      lot.quantity=Math.abs(left)<epsilon ? 0 : left;
    } else if (["Corporate Action","Cancel"].includes(e.kind) || ["Aantalcorrectie","Hernoeming"].includes(e.processing ?? "")) {
      lot.cost=null;
      if(e.processing==="Aantalcorrectie")lot.quantity+=e.quantity??0;
    }
  }
  return lot.cost!==null && lot.cost>0 && Math.abs(lot.quantity-position.quantity)<epsilon ? lot.cost/position.quantity : null;
}
