(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.S3ACore=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const EPS=1e-10;
  const clone=x=>JSON.parse(JSON.stringify(x));
  const floorSafe=x=>Math.floor(x+1e-12);
  const isNum=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x));

  function ibs(high,low,close){
    high=Number(high); low=Number(low); close=Number(close);
    return high>low ? (close-low)/(high-low) : null;
  }
  function sma(values,n){
    const out=Array(values.length).fill(null); let s=0;
    for(let i=0;i<values.length;i++){
      s+=Number(values[i]);
      if(i>=n) s-=Number(values[i-n]);
      if(i>=n-1) out[i]=s/n;
    }
    return out;
  }
  function blockMeta(processedDays){
    const n=Math.max(0,Math.trunc(Number(processedDays)||0));
    return {blockNo:Math.floor(n/10)+1,blockDay:(n%10)+1,currentIndex:n};
  }
  function makeState(opts={}){
    const initial=Number(opts.initialCash??10000);
    return {
      version:'S3A_CALC_1.0', strategyId:'S3A',
      initialCash:initial, cash:Number(opts.cash??initial),
      targetPrincipal:Number(opts.targetPrincipal??initial),
      processedDays:Math.max(0,Math.trunc(Number(opts.processedDays)||0)),
      nextLotId:Math.max(1,Math.trunc(Number(opts.nextLotId)||1)),
      openLots:Array.isArray(opts.openLots)?clone(opts.openLots):[],
      blockPnl:opts.blockPnl?clone(opts.blockPnl):{},
      daily:Array.isArray(opts.daily)?clone(opts.daily):[],
      trades:Array.isArray(opts.trades)?clone(opts.trades):[],
      closedLots:Array.isArray(opts.closedLots)?clone(opts.closedLots):[],
      noCashBuyCount:Number(opts.noCashBuyCount||0),
      underfilledBuyCount:Number(opts.underfilledBuyCount||0),
      cashLimitedBuyCount:Number(opts.cashLimitedBuyCount||0),
      locRejectCount:Number(opts.locRejectCount||0),
      lastMarket:opts.lastMarket?clone(opts.lastMarket):null,
    };
  }
  function normalizeLot(lot){
    return {
      lotId:Math.trunc(Number(lot.lotId)),
      entryDate:String(lot.entryDate||''),
      entryIndex:Math.trunc(Number(lot.entryIndex)||0),
      entryPrice:Number(lot.entryPrice),
      originalQty:Math.trunc(Number(lot.originalQty??lot.qty)),
      remainingQty:Math.trunc(Number(lot.remainingQty??lot.qty)),
      entryCost:Number(lot.entryCost??(Number(lot.entryPrice)*Number(lot.qty))),
      tpRate:Number(lot.tpRate),
      tpPrice:Number(lot.tpPrice??(Number(lot.entryPrice)*(1+Number(lot.tpRate))))
    };
  }
  function effectivePrincipalForDay(state){
    const bm=blockMeta(state.processedDays);
    let add=0, src=null;
    if(bm.blockDay===1 && bm.blockNo>=3){
      src=bm.blockNo-2;
      const pnl=Number(state.blockPnl[src]||0);
      if(pnl>0) add=pnl*0.70;
    }
    return {principal:Number(state.targetPrincipal)+add,add,sourceBlock:src,...bm};
  }
  function buyPlan(state,market,opts={}){
    const bm0=blockMeta(state.processedDays);
    const eff=opts.compoundAlreadyApplied ? {principal:Number(state.targetPrincipal),add:0,sourceBlock:null,...bm0} : effectivePrincipalForDay(state);
    const prevClose=Number(market.prevClose);
    const sma200=isNum(market.prevSma200)?Number(market.prevSma200):null;
    const warmupDefaultBull=opts.warmupDefaultBull!==false;
    const bullish=sma200==null ? warmupDefaultBull : prevClose>=sma200-EPS;
    const factor=bullish?1.0:0.5;
    const limitMult=bullish?1.25:1.15;
    const desired=eff.principal/10*factor;
    const buyLimit=prevClose*limitMult;
    const fee=Number(opts.feeBpPerSide||0)/10000;
    const qTarget=prevClose>0?floorSafe(desired/prevClose):0;
    const reservePerShare=buyLimit*(1+fee);
    const qCash=reservePerShare>0?floorSafe(Number(state.cash)/reservePerShare):0;
    const qty=Math.max(0,Math.min(qTarget,qCash));
    const pibs=isNum(market.prevIbs)?Number(market.prevIbs):null;
    const tpRate=(pibs!=null && pibs<=0.25+EPS)?0.03:0.025;
    return {bullish,factor,limitMult,desired,buyLimit,qTarget,qCash,qty,tpRate,effectivePrincipal:eff.principal,compoundAdd:eff.add,compoundSourceBlock:eff.sourceBlock,blockNo:eff.blockNo,blockDay:eff.blockDay,startCash:Number(state.cash)};
  }
  function lotStatusForDay(state,lot,market,todayClose=null){
    lot=normalizeLot(lot);
    const bm=blockMeta(state.processedDays);
    const age=bm.currentIndex-lot.entryIndex;
    const prevSoxxWeak=isNum(market.prevSoxxClose)&&isNum(market.prevSoxxSma50) && Number(market.prevSoxxClose)<Number(market.prevSoxxSma50)-EPS;
    const prevLotDown=isNum(market.prevClose) && Number(market.prevClose)<=lot.entryPrice*0.94+EPS;
    const trendExit=prevSoxxWeak&&prevLotDown;
    const expired=age>=7;
    const tpHit=isNum(todayClose)&&Number(todayClose)>=lot.entryPrice*(1+lot.tpRate)-EPS;
    let reason=null;
    if(tpHit) reason='TP'; else if(expired) reason='D+7'; else if(trendExit) reason='TREND';
    return {...lot,age,prevSoxxWeak,prevLotDown,trendExit,expired,tpHit,exitReason:reason,mandatoryExit:expired||trendExit};
  }
  function previewDay(state,market,opts={}){
    const s=makeState(state); // normalized clone
    s.openLots=s.openLots.map(normalizeLot);
    const bp=buyPlan(s,market,opts);
    const todayClose=isNum(market.close)?Number(market.close):null;
    const lots=s.openLots.map(l=>lotStatusForDay(s,l,market,todayClose));
    let actualBuy=null;
    if(todayClose!=null){
      const locHit=todayClose<=bp.buyLimit+EPS;
      actualBuy={...bp,locHit,filledQty:(locHit?bp.qty:0),entryPrice:todayClose,estimatedCost:(locHit?bp.qty*todayClose:0)};
    }
    return {blockNo:bp.blockNo,blockDay:bp.blockDay,effectivePrincipal:bp.effectivePrincipal,compoundAdd:bp.compoundAdd,compoundSourceBlock:bp.compoundSourceBlock,startCash:s.cash,buyPlan:bp,lots,actualBuy};
  }
  function commitDay(state,market,opts={}){
    const fee=Number(opts.feeBpPerSide||0)/10000;
    const s=opts.mutate ? state : makeState(state); s.openLots=s.openLots.map(normalizeLot);
    const bm=blockMeta(s.processedDays);
    const date=String(market.date||'');
    const close=Number(market.close);
    if(!Number.isFinite(close)||close<=0) throw new Error('오늘 SOXL 종가가 필요합니다.');
    if(!isNum(market.prevClose)||Number(market.prevClose)<=0) throw new Error('전일 SOXL 종가가 필요합니다.');
    if(!s.blockPnl[bm.blockNo]) s.blockPnl[bm.blockNo]=0;
    // Delayed compounding at start of the day.
    let compoundAdd=0, compoundSourceBlock=null;
    if(bm.blockDay===1&&bm.blockNo>=3){
      compoundSourceBlock=bm.blockNo-2;
      const src=Number(s.blockPnl[compoundSourceBlock]||0);
      if(src>0){compoundAdd=src*0.70;s.targetPrincipal+=compoundAdd;}
    }
    const startCash=s.cash;
    const exits=[]; const survivors=[];
    for(const raw of s.openLots){
      const lot=normalizeLot(raw);
      const st=lotStatusForDay({...s,cash:startCash},lot,market,close);
      if(st.exitReason){
        const gross=lot.remainingQty*close;
        const sellFee=gross*fee;
        const proceeds=gross-sellFee;
        const pnl=proceeds-lot.entryCost;
        s.cash+=proceeds;
        s.blockPnl[bm.blockNo]=Number(s.blockPnl[bm.blockNo]||0)+pnl;
        const closed={...lot,exitDate:date,exitIndex:bm.currentIndex,exitPrice:close,exitReason:st.exitReason,realizedPnl:pnl,age:st.age};
        s.closedLots.push(closed); exits.push(closed);
        s.trades.push({date,type:'SELL',lotId:lot.lotId,qty:lot.remainingQty,price:close,gross,fee:sellFee,reason:st.exitReason,blockNo:bm.blockNo});
      }else survivors.push(lot);
    }
    s.openLots=survivors;

    // Buy plan must use start cash and target principal after possible start-of-block compounding.
    const planState={...s,cash:startCash,targetPrincipal:s.targetPrincipal,processedDays:state.processedDays};
    const bp=buyPlan(planState,market,{...opts,compoundAlreadyApplied:true});
    const locHit=close<=bp.buyLimit+EPS;
    if(bp.qCash<bp.qTarget) s.cashLimitedBuyCount++;
    if(locHit&&bp.qTarget>0&&bp.qty===0) s.noCashBuyCount++;
    if(locHit&&bp.qTarget>0 && bp.qty*close<bp.desired-0.01) s.underfilledBuyCount++;
    if(!locHit&&bp.qTarget>0) s.locRejectCount++;
    let buy=null;
    if(locHit&&bp.qty>0){
      const gross=bp.qty*close, buyFee=gross*fee, cost=gross+buyFee;
      if(cost>s.cash+1e-7) throw new Error('현금 초과 매수 검증 실패');
      s.cash-=cost;
      const lot={lotId:s.nextLotId,entryDate:date,entryIndex:bm.currentIndex,entryPrice:close,originalQty:bp.qty,remainingQty:bp.qty,entryCost:cost,tpRate:bp.tpRate,tpPrice:close*(1+bp.tpRate)};
      s.openLots.push(lot); s.nextLotId++;
      buy={...lot,buyLimit:bp.buyLimit,desired:bp.desired,qTarget:bp.qTarget,qCash:bp.qCash,bullish:bp.bullish};
      s.trades.push({date,type:'BUY',lotId:lot.lotId,qty:bp.qty,price:close,gross,fee:buyFee,reason:'NEW',blockNo:bm.blockNo,desired:bp.desired,buyLimit:bp.buyLimit,qTarget:bp.qTarget,qCash:bp.qCash,bullish:bp.bullish,tpRate:bp.tpRate});
    }
    const shares=s.openLots.reduce((a,l)=>a+l.remainingQty,0);
    const equity=s.cash+shares*close;
    if(s.cash<-1e-7) throw new Error('음수 현금 검증 실패');
    for(const l of s.openLots){ if(bm.currentIndex-l.entryIndex>7) throw new Error('D+7 초과 로트 잔존 검증 실패'); }
    const record={date,close,cash:s.cash,shares,equity,targetPrincipal:s.targetPrincipal,openLots:s.openLots.length,blockNo:bm.blockNo,blockDay:bm.blockDay,compoundAdd,
      soxlOpen:isNum(market.open)?Number(market.open):null,soxlHigh:isNum(market.high)?Number(market.high):null,soxlLow:isNum(market.low)?Number(market.low):null,
      soxlSma200:isNum(market.sma200)?Number(market.sma200):null,soxlIbs:(isNum(market.high)&&isNum(market.low)?ibs(market.high,market.low,close):null),
      soxxClose:isNum(market.soxxClose)?Number(market.soxxClose):null,soxxSma50:isNum(market.soxxSma50)?Number(market.soxxSma50):null};
    s.daily.push(record);
    s.lastMarket={date,close,high:record.soxlHigh,low:record.soxlLow,sma200:record.soxlSma200,ibs:record.soxlIbs,soxxClose:record.soxxClose,soxxSma50:record.soxxSma50};
    s.processedDays++;
    return {state:s,exits,buy,record,buyPlan:bp,compoundAdd,compoundSourceBlock};
  }

  function runBacktest(soxlRows,soxxRows,opts={}){
    const initial=Number(opts.initialCash??10000);
    const feeBp=Number(opts.feeBpPerSide||0);
    const sx=soxlRows.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const xx=soxxRows.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const sxClose=sx.map(r=>Number(r.close)), xxClose=xx.map(r=>Number(r.close));
    const sxSma200=sma(sxClose,200), xxSma50=sma(xxClose,50);
    const xxMap=new Map(xx.map((r,i)=>[String(r.date),{close:Number(r.close),sma50:xxSma50[i]}]));
    let state=makeState({initialCash:initial});
    for(let i=0;i<sx.length;i++){
      const r=sx[i], prev=i>0?sx[i-1]:null;
      if(!prev) {
        // Day 1 has no previous SOXL close, so only record equity with no trade, matching reference engine.
        state.daily.push({date:r.date,close:Number(r.close),cash:state.cash,shares:0,equity:state.cash,targetPrincipal:state.targetPrincipal,openLots:0,blockNo:1,blockDay:1});
        state.lastMarket={date:r.date,close:Number(r.close),high:Number(r.high),low:Number(r.low),sma200:sxSma200[i],ibs:ibs(r.high,r.low,r.close),soxxClose:xxMap.get(String(r.date))?.close??null,soxxSma50:xxMap.get(String(r.date))?.sma50??null};
        state.processedDays=1;
        continue;
      }
      const xPrev=xxMap.get(String(prev.date))||{};
      const xToday=xxMap.get(String(r.date))||{};
      const market={date:r.date,open:r.open,high:r.high,low:r.low,close:r.close,sma200:sxSma200[i],soxxClose:xToday.close,soxxSma50:xToday.sma50,
        prevClose:prev.close,prevSma200:sxSma200[i-1],prevIbs:ibs(prev.high,prev.low,prev.close),prevSoxxClose:xPrev.close,prevSoxxSma50:xPrev.sma50};
      state=commitDay(state,market,{feeBpPerSide:feeBp,warmupDefaultBull:opts.warmupDefaultBull!==false,mutate:true}).state;
    }
    const daily=state.daily;
    let peak=-Infinity,mdd=0;
    for(const d of daily){peak=Math.max(peak,d.equity);if(peak>0)mdd=Math.min(mdd,d.equity/peak-1);}
    const parseDate=s=>new Date(String(s)+'T00:00:00Z');
    const years=(parseDate(daily[daily.length-1].date)-parseDate(daily[0].date))/(365.2425*86400000);
    const final=daily[daily.length-1].equity;
    const cagr=Math.pow(final/initial,1/years)-1;
    const exitCounts={TP:0,'D+7':0,TREND:0};
    for(const x of state.closedLots) exitCounts[x.exitReason]=(exitCounts[x.exitReason]||0)+1;
    const buys=state.trades.filter(t=>t.type==='BUY').length;
    const sells=state.trades.filter(t=>t.type==='SELL').length;
    return {state,metrics:{startDate:daily[0].date,endDate:daily[daily.length-1].date,initial,finalEquity:final,cagr,mdd,calmar:mdd<0?cagr/Math.abs(mdd):null,buyCount:buys,sellCount:sells,closedLots:state.closedLots.length,openLots:state.openLots.length,tpExitCount:exitCounts.TP||0,expiryExitCount:exitCounts['D+7']||0,trendExitCount:exitCounts.TREND||0,noCashBuyCount:state.noCashBuyCount,underfilledBuyCount:state.underfilledBuyCount,cashLimitedBuyCount:state.cashLimitedBuyCount,locRejectCount:state.locRejectCount,targetPrincipalFinal:state.targetPrincipal,maxOpenLots:Math.max(...daily.map(x=>x.openLots||0)),minCash:Math.min(...daily.map(x=>x.cash))}};
  }

  function runSelfTests(){
    const results=[]; const test=(name,fn)=>{try{fn();results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.message||e)});}};
    const assert=(c,m)=>{if(!c) throw new Error(m||'assertion failed');};
    const near=(a,b,t=1e-9)=>Math.abs(a-b)<=t;
    test('IBS 25% 경계',()=>assert(near(ibs(50,46,47),0.25)));
    test('High=Low IBS null',()=>assert(ibs(10,10,10)===null));
    test('강세 100% 예산',()=>{const s=makeState({initialCash:10000});s.processedDays=1;const p=buyPlan(s,{prevClose:100,prevSma200:90,prevIbs:.5});assert(near(p.desired,1000)&&near(p.buyLimit,125)&&p.qty===10);});
    test('약세 50% 예산',()=>{const s=makeState({initialCash:10000});s.processedDays=1;const p=buyPlan(s,{prevClose:100,prevSma200:110,prevIbs:.5});assert(near(p.desired,500)&&near(p.buyLimit,115)&&p.qty===5);});
    test('IBS<=25 TP 3%',()=>{const s=makeState({initialCash:10000});s.processedDays=1;const p=buyPlan(s,{prevClose:100,prevSma200:90,prevIbs:.25});assert(near(p.tpRate,.03));});
    test('IBS>25 TP 2.5%',()=>{const s=makeState({initialCash:10000});s.processedDays=1;const p=buyPlan(s,{prevClose:100,prevSma200:90,prevIbs:.251});assert(near(p.tpRate,.025));});
    test('현금예약은 LOC 상한 기준',()=>{const s=makeState({initialCash:1000,cash:1000});s.processedDays=1;const p=buyPlan(s,{prevClose:100,prevSma200:90,prevIbs:.5});assert(p.qTarget===1&&p.qCash===8&&p.qty===1);});
    test('당일 매도대금 선사용 금지',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:1,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const p=previewDay(s,{prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:110});assert(p.buyPlan.qty===0);});
    test('TP 종가청산',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:1,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const r=commitDay(s,{date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:103});assert(r.exits.length===1&&r.exits[0].exitReason==='TP'&&near(r.exits[0].exitPrice,103));});
    test('D+7 청산',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:7,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.03}]});const r=commitDay(s,{date:'2026-01-08',prevClose:99,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:99});assert(r.exits[0].exitReason==='D+7');});
    test('추세실패는 두 조건 동시',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:3,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.03}]});const r=previewDay(s,{prevClose:94,prevSma200:90,prevIbs:.5,prevSoxxClose:90,prevSoxxSma50:100,close:95});assert(r.lots[0].exitReason==='TREND');});
    test('SOXX 강세면 -6% 단독손절 없음',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:3,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.03}]});const r=previewDay(s,{prevClose:94,prevSma200:90,prevIbs:.5,prevSoxxClose:110,prevSoxxSma50:100,close:95});assert(r.lots[0].exitReason===null);});
    test('청산사유 우선순위 TP>D+7>TREND',()=>{const s=makeState({initialCash:1000,cash:0,processedDays:7,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const r=previewDay(s,{prevClose:90,prevSma200:100,prevIbs:.5,prevSoxxClose:90,prevSoxxSma50:100,close:103});assert(r.lots[0].exitReason==='TP');});
    test('10거래일 블록 계산',()=>{assert(blockMeta(0).blockNo===1&&blockMeta(9).blockDay===10&&blockMeta(10).blockNo===2&&blockMeta(20).blockNo===3);});
    test('B001 이익은 B003 첫날 반영',()=>{const s=makeState({initialCash:10000,processedDays:20,targetPrincipal:10000,blockPnl:{1:1000}});const e=effectivePrincipalForDay(s);assert(near(e.add,700)&&near(e.principal,10700));});
    test('손실 블록은 원금 미감액',()=>{const s=makeState({initialCash:10000,processedDays:20,targetPrincipal:10000,blockPnl:{1:-1000}});const e=effectivePrincipalForDay(s);assert(near(e.add,0)&&near(e.principal,10000));});
    test('LOC 상한 초과시 매수 미체결',()=>{const s=makeState({initialCash:10000,processedDays:1});const r=commitDay(s,{date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:126});assert(r.buy===null&&r.state.locRejectCount===1);});
    test('하루 신규 로트 최대 1개',()=>{const s=makeState({initialCash:10000,processedDays:1});const r=commitDay(s,{date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:100});assert(r.state.openLots.length===1);});
    test('매도일 신규매수 허용',()=>{const s=makeState({initialCash:2000,cash:1000,processedDays:1,openLots:[{lotId:1,entryDate:'x',entryIndex:0,entryPrice:100,qty:10,entryCost:1000,tpRate:.025}]});const r=commitDay(s,{date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:103});assert(r.exits.length===1&&r.buy!==null);});
    test('로트 수량 합계와 평가주식 일치',()=>{const s=makeState({initialCash:10000,processedDays:1});const r=commitDay(s,{date:'2026-01-02',prevClose:100,prevSma200:90,prevIbs:.5,prevSoxxClose:100,prevSoxxSma50:90,close:100});const sum=r.state.openLots.reduce((a,l)=>a+l.remainingQty,0);assert(sum===r.record.shares);});
    return {ok:results.every(x=>x.ok),passed:results.filter(x=>x.ok).length,total:results.length,results};
  }

  return {ibs,sma,blockMeta,makeState,normalizeLot,effectivePrincipalForDay,buyPlan,lotStatusForDay,previewDay,commitDay,runBacktest,runSelfTests};
});
