(function(root,factory){
  const api=factory(root.S3ACore || (typeof require==='function'?require('./s3a-core.js'):null));
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.S3ALedger=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(Core){
  'use strict';
  if(!Core) throw new Error('S3ACore is required');
  const EPS=1e-9;
  const clone=x=>JSON.parse(JSON.stringify(x));
  const isNum=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x));
  const n=x=>Number(x||0);
  const int=x=>Math.max(0,Math.trunc(Number(x)||0));
  const lotQty=s=>s.openLots.reduce((a,l)=>a+int(l.remainingQty),0);
  const normalizeStatus=s=>['filled','partial','unfilled'].includes(s)?s:'unfilled';
  const normalizeActualLot=l=>({...Core.normalizeLot(l),realizedPnlAccum:n(l.realizedPnlAccum)});

  function makeBook(opts={}){
    return {
      schemaVersion:'S3A_LEDGER_1.2',
      createdAt:opts.createdAt||new Date().toISOString(),
      baseState:Core.makeState(opts.baseState||{initialCash:10000}),
      journal:Array.isArray(opts.journal)?clone(opts.journal):[],
      audit:Array.isArray(opts.audit)?clone(opts.audit):[],
      legacyReadOnly:!!opts.legacyReadOnly,
      migrationNote:String(opts.migrationNote||''),
      nextJournalId:Math.max(1,Math.trunc(Number(opts.nextJournalId)||1))
    };
  }
  function marketValidForPlan(m){return isNum(m?.prevClose)&&Number(m.prevClose)>0;}
  function planState(state){return {initialCash:state.initialCash,cash:state.cash,targetPrincipal:state.targetPrincipal,processedDays:state.processedDays,nextLotId:state.nextLotId,openLots:state.openLots,blockPnl:state.blockPnl,noCashBuyCount:state.noCashBuyCount,underfilledBuyCount:state.underfilledBuyCount,cashLimitedBuyCount:state.cashLimitedBuyCount,locRejectCount:state.locRejectCount,lastMarket:state.lastMarket};}
  function safePreview(state,market,opts={}){
    if(marketValidForPlan(market)) return Core.previewDay(planState(state),market,opts);
    const bm=Core.blockMeta(state.processedDays);
    return {blockNo:bm.blockNo,blockDay:bm.blockDay,effectivePrincipal:state.targetPrincipal,compoundAdd:0,compoundSourceBlock:null,startCash:state.cash,
      buyPlan:{bullish:null,factor:0,limitMult:null,desired:0,buyLimit:0,qTarget:0,qCash:0,qty:0,tpRate:.025,effectivePrincipal:state.targetPrincipal,compoundAdd:0,compoundSourceBlock:null,blockNo:bm.blockNo,blockDay:bm.blockDay,startCash:state.cash},
      lots:(state.openLots||[]).map(l=>({...Core.normalizeLot(l),age:bm.currentIndex-Core.normalizeLot(l).entryIndex,exitReason:null,mandatoryExit:false,tpHit:false,expired:false,trendExit:false})),actualBuy:null,legacyNoPrev:true};
  }
  function buildDefaultExecution(state,market,opts={}){
    const p=safePreview(state,market,opts);
    const close=isNum(market.close)?Number(market.close):null;
    const sells=p.lots.filter(x=>x.exitReason).map(x=>({lotId:x.lotId,signalReason:x.exitReason,status:'filled',plannedQty:x.remainingQty,actualQty:x.remainingQty,actualPrice:close,manual:false}));
    let buy=null;
    if(p.actualBuy&&p.actualBuy.locHit&&p.actualBuy.filledQty>0){
      buy={status:'filled',plannedQty:p.actualBuy.filledQty,actualQty:p.actualBuy.filledQty,actualPrice:close,lotId:null,tpRate:p.buyPlan.tpRate,manual:false};
    }else if(p.buyPlan&&p.buyPlan.qty>0){
      buy={status:'unfilled',plannedQty:p.buyPlan.qty,actualQty:0,actualPrice:close,lotId:null,tpRate:p.buyPlan.tpRate,manual:false};
    }
    return {plan:p,execution:{sells,buy,note:'',preCashDelta:0,prePrincipalDelta:0}};
  }
  function normalizeExecution(ex={}){
    return {
      sells:Array.isArray(ex.sells)?ex.sells.map(x=>({lotId:Math.trunc(Number(x.lotId)),signalReason:String(x.signalReason||x.reason||'MANUAL'),status:normalizeStatus(x.status),plannedQty:int(x.plannedQty),actualQty:int(x.actualQty),actualPrice:isNum(x.actualPrice)?Number(x.actualPrice):null,manual:!!x.manual})):[],
      buy:ex.buy?{status:normalizeStatus(ex.buy.status),plannedQty:int(ex.buy.plannedQty),actualQty:int(ex.buy.actualQty),actualPrice:isNum(ex.buy.actualPrice)?Number(ex.buy.actualPrice):null,lotId:isNum(ex.buy.lotId)?Math.trunc(Number(ex.buy.lotId)):null,tpRate:isNum(ex.buy.tpRate)?Number(ex.buy.tpRate):null,manual:!!ex.buy.manual}:null,
      note:String(ex.note||''),preCashDelta:isNum(ex.preCashDelta)?Number(ex.preCashDelta):0,prePrincipalDelta:isNum(ex.prePrincipalDelta)?Number(ex.prePrincipalDelta):0
    };
  }
  function addAudit(book,action,details={}){
    book.audit.push({at:new Date().toISOString(),action:String(action),...clone(details)});
    if(book.audit.length>500) book.audit=book.audit.slice(-500);
  }
  function dayEntry(book,market,execution,feeBp=0,note=''){
    return {id:book.nextJournalId++,type:'DAY',date:String(market.date||''),market:clone(market),execution:normalizeExecution({...execution,note:note||execution?.note}),feeBp:Number(feeBp||0),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  }
  function cmpEntry(a,b){const d=String(a.date||'').localeCompare(String(b.date||''));return d||Number(a.id||0)-Number(b.id||0);}

  function applyDay(state,entry,opts={}){
    const s=opts.mutate?state:Core.makeState(state); s.openLots=s.openLots.map(normalizeActualLot);
    const market=clone(entry.market||{}); const ex=normalizeExecution(entry.execution||{}); const fee=Number(entry.feeBp??opts.feeBpPerSide??0)/10000;
    const conflicts=[],warnings=[]; const date=String(entry.date||market.date||''); market.date=date;
    const bm=Core.blockMeta(s.processedDays);
    if(ex.preCashDelta){s.cash+=ex.preCashDelta; if(s.cash<-EPS) conflicts.push({code:'NEGATIVE_CASH_ADJUSTMENT',date,message:'장 시작 전 현금조정으로 현금이 음수가 됩니다.'});}
    if(ex.prePrincipalDelta){s.targetPrincipal+=ex.prePrincipalDelta; if(s.targetPrincipal<=0) conflicts.push({code:'NONPOSITIVE_PRINCIPAL',date,message:'기준원금 조정 후 값이 0 이하입니다.'});}
    if(!s.blockPnl[bm.blockNo]) s.blockPnl[bm.blockNo]=0;
    let compoundAdd=0,compoundSourceBlock=null;
    if(bm.blockDay===1&&bm.blockNo>=3){compoundSourceBlock=bm.blockNo-2;const src=n(s.blockPnl[compoundSourceBlock]);if(src>0){compoundAdd=src*.70;s.targetPrincipal+=compoundAdd;}}
    const startCash=s.cash;
    const p=safePreview(s,market,{feeBpPerSide:Number(entry.feeBp||0),warmupDefaultBull:opts.warmupDefaultBull!==false,compoundAlreadyApplied:true});
    const plannedByLot=new Map((p.lots||[]).map(x=>[Number(x.lotId),x]));
    const actualSellByLot=new Set(); const exits=[]; let actualSellFillCount=0;

    for(const sx of ex.sells){
      if(!['filled','partial'].includes(sx.status)||sx.actualQty<=0) continue;
      const idx=s.openLots.findIndex(l=>Number(l.lotId)===Number(sx.lotId));
      if(idx<0){conflicts.push({code:'SELL_LOT_NOT_FOUND',date,lotId:sx.lotId,message:`L${String(sx.lotId).padStart(4,'0')} 매도 체결이 있으나 열린 로트가 없습니다.`});continue;}
      const lot=s.openLots[idx]; const qty=sx.actualQty; const beforeQty=lot.remainingQty;
      if(qty>beforeQty){conflicts.push({code:'SELL_QTY_EXCEEDS_LOT',date,lotId:lot.lotId,message:`매도 ${qty}주가 잔여 ${beforeQty}주를 초과합니다.`});continue;}
      const price=sx.actualPrice;
      if(!(price>0)){conflicts.push({code:'SELL_PRICE_INVALID',date,lotId:lot.lotId,message:'실제 매도가가 필요합니다.'});continue;}
      const planned=plannedByLot.get(Number(lot.lotId));
      if(!planned?.exitReason) warnings.push({code:'UNPLANNED_SELL',date,lotId:lot.lotId,message:'현재 재계산된 전략 신호에는 없는 실제 매도입니다.'});
      else if(sx.signalReason&&sx.signalReason!==planned.exitReason) warnings.push({code:'SELL_REASON_CHANGED',date,lotId:lot.lotId,message:`현재 신호 ${planned.exitReason}, 기록 사유 ${sx.signalReason}`});
      const gross=qty*price, sellFee=gross*fee, proceeds=gross-sellFee;
      const costBasis=lot.entryCost*(qty/beforeQty); const pnl=proceeds-costBasis;
      s.cash+=proceeds; s.blockPnl[bm.blockNo]=n(s.blockPnl[bm.blockNo])+pnl;
      lot.remainingQty=beforeQty-qty; lot.entryCost=Math.max(0,lot.entryCost-costBasis); lot.realizedPnlAccum=n(lot.realizedPnlAccum)+pnl;
      const reason=String(sx.signalReason||planned?.exitReason||'MANUAL');
      actualSellFillCount++;
      s.trades.push({date,type:'SELL',lotId:lot.lotId,qty,price,gross,fee:sellFee,reason,blockNo:bm.blockNo,costBasis,realizedPnl:pnl,actual:true,plannedReason:planned?.exitReason||null,plannedQty:beforeQty});
      actualSellByLot.add(Number(lot.lotId));
      if(lot.remainingQty===0){
        const closed={...lot,originalQty:lot.originalQty,remainingQty:0,exitDate:date,exitIndex:bm.currentIndex,exitPrice:price,exitReason:reason,realizedPnl:lot.realizedPnlAccum,age:bm.currentIndex-lot.entryIndex};
        s.closedLots.push(closed); exits.push(closed); s.openLots.splice(idx,1);
      }else{
        s.openLots[idx]=lot;
      }
    }
    for(const pl of p.lots||[]){if(pl.exitReason&&!actualSellByLot.has(Number(pl.lotId))){const r=ex.sells.find(x=>Number(x.lotId)===Number(pl.lotId));if(!r||r.status==='unfilled') warnings.push({code:'PLANNED_EXIT_UNFILLED',date,lotId:pl.lotId,message:`${pl.exitReason} 청산 신호가 있었지만 실체결되지 않았습니다.`});}}

    const bp=p.buyPlan||{}; const close=isNum(market.close)?Number(market.close):null;
    const locHit=close!=null && isNum(bp.buyLimit) ? close<=Number(bp.buyLimit)+EPS : false;
    if(marketValidForPlan(market)){
      if(n(bp.qCash)<n(bp.qTarget)) s.cashLimitedBuyCount++;
      if(locHit&&n(bp.qTarget)>0&&n(bp.qty)===0) s.noCashBuyCount++;
      if(locHit&&n(bp.qTarget)>0&&n(bp.qty)*close<n(bp.desired)-0.01) s.underfilledBuyCount++;
      if(!locHit&&n(bp.qTarget)>0) s.locRejectCount++;
    }
    let buy=null;
    const bx=ex.buy;
    if(bx&&['filled','partial'].includes(bx.status)&&bx.actualQty>0){
      const qty=bx.actualQty, price=bx.actualPrice;
      if(!(price>0)){conflicts.push({code:'BUY_PRICE_INVALID',date,message:'실제 매수가가 필요합니다.'});}
      else{
        const plannedQty=n(bp.qty); const plannedEligible=!!(p.actualBuy&&p.actualBuy.locHit&&p.actualBuy.filledQty>0);
        if(!plannedEligible) warnings.push({code:'UNPLANNED_BUY',date,message:'현재 재계산된 전략 주문에는 없는 실제 매수입니다.'});
        if(plannedQty>0&&qty>plannedQty) warnings.push({code:'BUY_QTY_OVER_PLAN',date,message:`실제 ${qty}주가 계획 ${plannedQty}주를 초과합니다.`});
        if(isNum(bp.buyLimit)&&price>Number(bp.buyLimit)+EPS) warnings.push({code:'BUY_PRICE_OVER_LOC',date,message:'실제 매수가가 계산된 LOC 상한보다 높습니다.'});
        const gross=qty*price,buyFee=gross*fee,cost=gross+buyFee;
        if(cost>startCash+1e-7){conflicts.push({code:'BUY_USES_SAME_DAY_SELL_CASH',date,message:`매수비용 ${cost.toFixed(2)}가 장 시작 현금 ${startCash.toFixed(2)}을 초과합니다.`});}
        else if(cost>s.cash+1e-7){conflicts.push({code:'BUY_CASH_INSUFFICIENT',date,message:'실제 장부 현금보다 매수비용이 큽니다.'});}
        else{
          let lotId=bx.lotId==null?s.nextLotId:Math.trunc(Number(bx.lotId));
          if(s.openLots.some(l=>Number(l.lotId)===lotId)||s.closedLots.some(l=>Number(l.lotId)===lotId)){conflicts.push({code:'BUY_DUPLICATE_LOT_ID',date,lotId,message:'이미 존재하는 로트 ID입니다.'});}
          else{
            const tpRate=isNum(bx.tpRate)?Number(bx.tpRate):Number(bp.tpRate||.025);
            s.cash-=cost;
            const lot={lotId,entryDate:date,entryIndex:bm.currentIndex,entryPrice:price,originalQty:qty,remainingQty:qty,entryCost:cost,tpRate,tpPrice:price*(1+tpRate),realizedPnlAccum:0};
            s.openLots.push(lot);s.nextLotId=Math.max(s.nextLotId,lotId+1);buy={...lot,buyLimit:bp.buyLimit,desired:bp.desired,qTarget:bp.qTarget,qCash:bp.qCash,bullish:bp.bullish};
            s.trades.push({date,type:'BUY',lotId,qty,price,gross,fee:buyFee,reason:'NEW',blockNo:bm.blockNo,desired:bp.desired,buyLimit:bp.buyLimit,qTarget:bp.qTarget,qCash:bp.qCash,bullish:bp.bullish,tpRate,actual:true,plannedQty});
          }
        }
      }
    }else if(p.actualBuy&&p.actualBuy.locHit&&p.actualBuy.filledQty>0){warnings.push({code:'PLANNED_BUY_UNFILLED',date,message:`신규 ${p.actualBuy.filledQty}주 계획이 있었지만 실체결되지 않았습니다.`});}

    const shares=lotQty(s); const equity=s.cash+shares*(close||0);
    if(s.cash<-1e-7) conflicts.push({code:'NEGATIVE_CASH',date,message:'재연산 결과 현금이 음수입니다.'});
    const record={date,close:close||0,cash:s.cash,shares,equity,targetPrincipal:s.targetPrincipal,openLots:s.openLots.length,blockNo:bm.blockNo,blockDay:bm.blockDay,compoundAdd,
      soxlOpen:isNum(market.open)?Number(market.open):null,soxlHigh:isNum(market.high)?Number(market.high):null,soxlLow:isNum(market.low)?Number(market.low):null,
      soxlSma200:isNum(market.sma200)?Number(market.sma200):null,soxlIbs:(isNum(market.high)&&isNum(market.low)&&close!=null?Core.ibs(market.high,market.low,close):null),
      soxxClose:isNum(market.soxxClose)?Number(market.soxxClose):null,soxxSma50:isNum(market.soxxSma50)?Number(market.soxxSma50):null,
      plannedBuyQty:n(bp.qty),actualBuyQty:buy?buy.originalQty:0,plannedExitCount:(p.lots||[]).filter(x=>x.exitReason).length,actualSellCount:actualSellFillCount,executionNote:ex.note||''};
    s.daily.push(record);
    s.lastMarket={date,close:record.close,high:record.soxlHigh,low:record.soxlLow,sma200:record.soxlSma200,ibs:record.soxlIbs,soxxClose:record.soxxClose,soxxSma50:record.soxxSma50};
    s.processedDays++;
    return {state:s,plan:p,record,exits,buy,conflicts,warnings,compoundAdd,compoundSourceBlock,startCash};
  }

  function replay(baseState,journal,opts={}){
    let s=Core.makeState(baseState); const computed={},conflicts=[],warnings=[];
    const entries=clone(journal||[]).filter(x=>x&&x.type==='DAY').sort(cmpEntry);
    const seen=new Set();
    for(const e of entries){
      if(seen.has(e.date)){conflicts.push({code:'DUPLICATE_DATE',date:e.date,message:'같은 날짜 기록이 두 개 이상입니다.'});continue;} seen.add(e.date);
      const r=applyDay(s,e,{...opts,mutate:true}); s=r.state; computed[e.id]={plan:r.plan,record:r.record,exits:r.exits,buy:r.buy,conflicts:r.conflicts,warnings:r.warnings,startCash:r.startCash};
      conflicts.push(...r.conflicts.map(x=>({...x,entryId:e.id}))); warnings.push(...r.warnings.map(x=>({...x,entryId:e.id})));
    }
    return {state:s,computed,conflicts,warnings};
  }

  function stateFingerprint(s){
    return {cash:n(s.cash),targetPrincipal:n(s.targetPrincipal),processedDays:int(s.processedDays),nextLotId:int(s.nextLotId),openLots:(s.openLots||[]).map(l=>({lotId:int(l.lotId),qty:int(l.remainingQty),price:n(l.entryPrice),cost:n(l.entryCost),tp:n(l.tpRate)})).sort((a,b)=>a.lotId-b.lotId),trades:(s.trades||[]).length,daily:(s.daily||[]).length,closed:(s.closedLots||[]).length};
  }
  function near(a,b,t=1e-5){return Math.abs(Number(a)-Number(b))<=t;}
  function sameFingerprint(a,b){
    const A=stateFingerprint(a),B=stateFingerprint(b); if(!near(A.cash,B.cash)||!near(A.targetPrincipal,B.targetPrincipal)||A.processedDays!==B.processedDays||A.nextLotId!==B.nextLotId||A.trades!==B.trades||A.daily!==B.daily||A.closed!==B.closed||A.openLots.length!==B.openLots.length)return false;
    return A.openLots.every((x,i)=>x.lotId===B.openLots[i].lotId&&x.qty===B.openLots[i].qty&&near(x.price,B.openLots[i].price)&&near(x.cost,B.openLots[i].cost)&&near(x.tp,B.openLots[i].tp));
  }

  function migrateV11(oldState,feeBp=0){
    const old=Core.makeState(oldState||{}); const daily=old.daily||[], trades=old.trades||[];
    if(!daily.length) return {book:makeBook({baseState:old}),fullReplay:false,note:'기존 일별기록이 없어 현재 상태를 기준점으로 사용합니다.'};
    try{
      const offset=Math.max(0,old.processedDays-daily.length);
      const first=daily[0]||{}; const base=Core.makeState({initialCash:old.initialCash,cash:old.initialCash,targetPrincipal:old.initialCash,processedDays:offset,nextLotId:1});
      const book=makeBook({baseState:base});
      for(let i=0;i<daily.length;i++){
        const d=daily[i],prev=i>0?daily[i-1]:null;
        const market={date:d.date,open:d.soxlOpen,high:d.soxlHigh,low:d.soxlLow,close:d.close,sma200:d.soxlSma200,soxxClose:d.soxxClose,soxxSma50:d.soxxSma50,
          prevClose:prev?.close??null,prevSma200:prev?.soxlSma200??null,prevIbs:prev?.soxlIbs??null,prevSoxxClose:prev?.soxxClose??null,prevSoxxSma50:prev?.soxxSma50??null};
        const dayTrades=trades.filter(t=>String(t.date)===String(d.date));
        const sells=dayTrades.filter(t=>t.type==='SELL').map(t=>({lotId:t.lotId,signalReason:t.reason,status:'filled',plannedQty:t.qty,actualQty:t.qty,actualPrice:t.price,manual:false}));
        const bt=dayTrades.find(t=>t.type==='BUY');
        const buy=bt?{status:'filled',plannedQty:bt.qty,actualQty:bt.qty,actualPrice:bt.price,lotId:bt.lotId,tpRate:bt.tpRate,manual:false}:null;
        book.journal.push({id:book.nextJournalId++,type:'DAY',date:String(d.date),market,execution:{sells,buy,note:'v1.1 자동 마이그레이션',preCashDelta:0,prePrincipalDelta:0},feeBp:Number(feeBp||0),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),migrated:true});
      }
      const rr=replay(book.baseState,book.journal,{warmupDefaultBull:false});
      if(rr.conflicts.length===0&&sameFingerprint(rr.state,old)){
        book.migrationNote='v1.1 기록을 전체 재연산 가능한 v1.2 장부로 변환했습니다.';return {book,fullReplay:true,note:book.migrationNote};
      }
    }catch(e){}
    const fallback=makeBook({baseState:old,legacyReadOnly:true,migrationNote:'기존 기록에 수동조정 또는 재현 불가능한 상태가 있어 현재 상태를 기준점으로 고정했습니다. v1.2부터의 기록은 자동 재연산/수정 가능합니다.'});
    return {book:fallback,fullReplay:false,note:fallback.migrationNote};
  }

  function runSelfTests(){
    const results=[];const test=(name,fn)=>{try{fn();results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.message||e)});}};const assert=(c,m)=>{if(!c)throw new Error(m||'assert');};const close=(a,b,t=1e-6)=>Math.abs(a-b)<=t;
    const base=()=>Core.makeState({initialCash:10000,processedDays:1});
    const market=(o={})=>({date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,open:100,high:103,low:99,close:100,sma200:91,soxxClose:101,soxxSma50:95,...o});
    test('부분 매수는 실제 수량만 로트 생성',()=>{const s=base(),d=buildDefaultExecution(s,market());d.execution.buy.status='partial';d.execution.buy.actualQty=4;const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:0});assert(r.state.openLots[0].remainingQty===4);});
    test('매수 미체결이면 로트 없음',()=>{const s=base(),d=buildDefaultExecution(s,market());d.execution.buy.status='unfilled';d.execution.buy.actualQty=0;const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:0});assert(r.state.openLots.length===0);});
    test('부분 매도는 잔여수량 유지',()=>{const s=Core.makeState({initialCash:10000,cash:9000,processedDays:2,openLots:[{lotId:1,entryDate:'x',entryIndex:1,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const m=market({date:'2026-01-03',close:103});const ex={sells:[{lotId:1,signalReason:'TP',status:'partial',actualQty:6,actualPrice:103}],buy:null};const r=applyDay(s,{date:m.date,market:m,execution:ex,feeBp:0});assert(r.state.openLots[0].remainingQty===4);});
    test('부분 매도 원가배분 정확',()=>{const s=Core.makeState({initialCash:10000,cash:9000,processedDays:2,openLots:[{lotId:1,entryDate:'x',entryIndex:1,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const m=market({date:'2026-01-03',close:103});const r=applyDay(s,{date:m.date,market:m,execution:{sells:[{lotId:1,signalReason:'TP',status:'partial',actualQty:5,actualPrice:103}],buy:null},feeBp:0});assert(close(r.state.openLots[0].entryCost,500)&&close(r.state.blockPnl[1],15));});
    test('실제 매수가로 TP 재설정',()=>{const s=base(),d=buildDefaultExecution(s,market());d.execution.buy.actualPrice=99;const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:0});assert(close(r.state.openLots[0].tpPrice,99*1.025));});
    test('당일 매도대금은 신규매수 재원 선사용 금지',()=>{const s=Core.makeState({initialCash:1000,cash:0,processedDays:1,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const m=market({close:103});const ex={sells:[{lotId:1,signalReason:'TP',status:'filled',actualQty:10,actualPrice:103}],buy:{status:'filled',actualQty:1,actualPrice:100,plannedQty:1,tpRate:.025}};const r=applyDay(s,{date:m.date,market:m,execution:ex,feeBp:0});assert(r.conflicts.some(x=>x.code==='BUY_USES_SAME_DAY_SELL_CASH'));});
    test('실체결 매도가가 현금/손익에 반영',()=>{const s=Core.makeState({initialCash:10000,cash:9000,processedDays:2,openLots:[{lotId:1,entryDate:'x',entryIndex:1,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const m=market({close:103});const r=applyDay(s,{date:m.date,market:m,execution:{sells:[{lotId:1,signalReason:'TP',status:'filled',actualQty:10,actualPrice:102.5}],buy:null},feeBp:0});assert(close(r.state.cash,10025));});
    test('과거 수정 후 replay가 이후 현금 재계산',()=>{const b=makeBook({baseState:base()});let m1=market({date:'2026-01-02'}),d1=buildDefaultExecution(b.baseState,m1);b.journal.push(dayEntry(b,m1,d1.execution,0));let r1=replay(b.baseState,b.journal);let m2=market({date:'2026-01-03',prevClose:100,close:103}),d2=buildDefaultExecution(r1.state,m2);b.journal.push(dayEntry(b,m2,d2.execution,0));const before=replay(b.baseState,b.journal).state.cash;b.journal[0].execution.buy.actualQty=5;b.journal[0].execution.buy.status='partial';const after=replay(b.baseState,b.journal).state.cash;assert(!close(before,after));});
    test('삭제된 로트의 후속 매도는 충돌 감지',()=>{const b=makeBook({baseState:base()});const e={id:1,type:'DAY',date:'2026-01-02',market:market(),execution:{sells:[{lotId:99,signalReason:'TP',status:'filled',actualQty:1,actualPrice:100}],buy:null},feeBp:0};const r=replay(b.baseState,[e]);assert(r.conflicts.some(x=>x.code==='SELL_LOT_NOT_FOUND'));});
    test('실제 매수가 계획보다 많으면 경고',()=>{const s=base(),d=buildDefaultExecution(s,market());d.execution.buy.actualQty=d.execution.buy.plannedQty+1;const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:0});assert(r.warnings.some(x=>x.code==='BUY_QTY_OVER_PLAN'));});
    test('계획 청산 미체결 경고',()=>{const s=Core.makeState({initialCash:10000,cash:9000,processedDays:2,openLots:[{lotId:1,entryDate:'x',entryIndex:1,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const m=market({close:103});const r=applyDay(s,{date:m.date,market:m,execution:{sells:[{lotId:1,signalReason:'TP',status:'unfilled',actualQty:0,actualPrice:103}],buy:null},feeBp:0});assert(r.warnings.some(x=>x.code==='PLANNED_EXIT_UNFILLED'));});
    test('외부 현금조정이 장 시작 현금에 반영',()=>{const s=base(),m=market();const d=buildDefaultExecution(s,m);d.execution.preCashDelta=500;const r=applyDay(s,{date:m.date,market:m,execution:d.execution,feeBp:0});assert(close(r.startCash,10500));});
    test('부분매도 후 최종청산 누적손익 보존',()=>{let s=Core.makeState({initialCash:10000,cash:9000,processedDays:2,openLots:[{lotId:1,entryDate:'x',entryIndex:1,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});let m=market({date:'2026-01-03',close:103});let r=applyDay(s,{date:m.date,market:m,execution:{sells:[{lotId:1,signalReason:'TP',status:'partial',actualQty:5,actualPrice:103}],buy:null},feeBp:0});s=r.state;m=market({date:'2026-01-04',prevClose:103,close:104});r=applyDay(s,{date:m.date,market:m,execution:{sells:[{lotId:1,signalReason:'TP',status:'filled',actualQty:5,actualPrice:104}],buy:null},feeBp:0});assert(r.state.closedLots.length===1&&close(r.state.closedLots[0].realizedPnl,35));});
    test('실체결 장부도 B+2 지연복리 적용',()=>{const s=Core.makeState({initialCash:10000,cash:10000,targetPrincipal:10000,processedDays:20,blockPnl:{1:100}});const m=market({date:'2026-02-01'});const r=applyDay(s,{date:m.date,market:m,execution:{sells:[],buy:null},feeBp:0});assert(close(r.state.targetPrincipal,10070));});
    test('시장값 수정 후에도 실제 체결수량은 사실값 유지',()=>{const s=base(),m=market(),ex={sells:[],buy:{status:'partial',plannedQty:10,actualQty:3,actualPrice:100,tpRate:.025}};const r=applyDay(s,{date:m.date,market:{...m,close:130},execution:ex,feeBp:0});assert(r.state.openLots[0].remainingQty===3&&r.warnings.some(x=>x.code==='UNPLANNED_BUY'));});
    test('부분체결 후 일별 주식수는 로트합과 일치',()=>{const s=base(),d=buildDefaultExecution(s,market());d.execution.buy.status='partial';d.execution.buy.actualQty=4;const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:0});assert(r.record.shares===r.state.openLots.reduce((a,l)=>a+l.remainingQty,0));});
    test('일자별 편도 비용이 실제 현금에 반영',()=>{const s=base(),d=buildDefaultExecution(s,market());const r=applyDay(s,{date:'2026-01-02',market:market(),execution:d.execution,feeBp:5});const q=r.buy.originalQty;assert(close(r.state.cash,10000-q*100*1.0005));});
    return {ok:results.every(x=>x.ok),passed:results.filter(x=>x.ok).length,total:results.length,results};
  }

  return {makeBook,safePreview,buildDefaultExecution,normalizeExecution,addAudit,dayEntry,applyDay,replay,migrateV11,sameFingerprint,stateFingerprint,runSelfTests};
});
