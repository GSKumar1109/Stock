/*********************************
   * Configuration & State
   *********************************/
const DEFAULT_DEPOTS = Array.from({length:29}, (_,i)=>`Depot ${i+1}`);
const DEFAULT_PRODUCTS = Array.from({length:8}, (_,i)=>`Product ${i+1}`);
const DEFAULT_VARIANTS = ["Quarts","Pints","Nips","Dips"];

const el = id => document.getElementById(id);

const state = {
  depots: JSON.parse(localStorage.getItem('depots')||'null') || DEFAULT_DEPOTS,
  products: JSON.parse(localStorage.getItem('products')||'null') || DEFAULT_PRODUCTS,
  variants: JSON.parse(localStorage.getItem('variants')||'null') || DEFAULT_VARIANTS,
  date: new Date().toISOString().slice(0,10),
  productIndex: 0, // which product is in view
  data: {}, // keyed by date -> product -> depot -> variant -> fields
  factory: JSON.parse(localStorage.getItem('factory')||'{}') // product -> variant -> qty
};

function storageKey(){return 'sheet_v2';}

function loadSheet(){
  const raw = localStorage.getItem(storageKey());
  if(raw){
    try{ state.data = JSON.parse(raw) || {}; }catch{ state.data = {}; }
  }
}

function saveSheet(){
  localStorage.setItem(storageKey(), JSON.stringify(state.data));
  localStorage.setItem('factory', JSON.stringify(state.factory));
  document.getElementById('status').textContent = 'Saved';
  setTimeout(()=>{document.getElementById('status').textContent = 'Unsaved';}, 1200);
}

loadSheet();

/*********************************
 * Helpers
 *********************************/
function getTodayBlock(){
  if(!state.data[state.date]) state.data[state.date] = {};
  const d = state.data[state.date];
  const productName = state.products[state.productIndex];
  if(!d[productName]) d[productName] = {};
  return d[productName];
}

function getDepotVariantCell(obj, depot, variant){
  if(!obj[depot]) obj[depot] = {};
  if(!obj[depot][variant]) obj[depot][variant] = { opening:0, sales:0, po:0, dispatched:0 };
  return obj[depot][variant];
}

function n(v){ const x = parseFloat(v); return isNaN(x)?0:x; }
function fmt(x){ return Number(x||0).toLocaleString(undefined,{maximumFractionDigits:0}); }

function ensureFactory(product){
  if(!state.factory[product]) state.factory[product] = {};
  for(const v of state.variants){ if(state.factory[product][v]==null) state.factory[product][v]=0; }
}

/*********************************
 * UI Builders
 *********************************/
function buildProductSelect(){
  const sel = el('productSelect'); sel.innerHTML = '';
  state.products.forEach((p,i)=>{
    const o = document.createElement('option');
    o.value=i; o.textContent=p; sel.appendChild(o);
  });
  sel.value = state.productIndex;
}

function buildVariantToggle(){
  const box = el('variantToggle'); box.innerHTML='';
  state.variants.forEach(v=>{
    const b = document.createElement('button');
    b.textContent=v; b.className='chip'; b.onclick=()=>scrollToVariant(v);
    box.appendChild(b);
  });
}

function buildTable(){
  const thead = el('thead');
  const tbody = el('tbody');
  thead.innerHTML=''; tbody.innerHTML='';
  const product = state.products[state.productIndex];
  el('sheetTitle').textContent = `${product} • ${state.date}`;

  // Header
  const tr1 = document.createElement('tr');
  const hDepot = document.createElement('th'); hDepot.className='sticky-col'; hDepot.style.minWidth='180px'; hDepot.textContent='Depot'; tr1.appendChild(hDepot);
  for(const variant of state.variants){
    const th = document.createElement('th'); th.colSpan=6; th.id = `variant-${variant}`; th.textContent = variant; tr1.appendChild(th);
  }
  const thReq = document.createElement('th'); thReq.textContent='Total Required'; tr1.appendChild(thReq);
  thead.appendChild(tr1);

  const tr2 = document.createElement('tr');
  const empty = document.createElement('th'); empty.className='sticky-col'; tr2.appendChild(empty);
  for(const variant of state.variants){
    ['Opening','PO','Sales','Dispatched','Remaining','Req. From Factory'].forEach(lbl=>{
      const th=document.createElement('th'); th.textContent=lbl; tr2.appendChild(th);
    })
  }
  const thTotalEmpty = document.createElement('th'); tr2.appendChild(thTotalEmpty);
  thead.appendChild(tr2);

  // Rows
  const block = getTodayBlock();
  const term = el('searchDepot').value.toLowerCase();

  for(const depot of state.depots){
    if(term && !depot.toLowerCase().includes(term)) continue;
    const tr = document.createElement('tr');
    const tdDepot = document.createElement('td'); tdDepot.textContent=depot; tdDepot.className='sticky-col'; tr.appendChild(tdDepot);

    let depotTotalRequired = 0;

    for(const variant of state.variants){
      const cell = getDepotVariantCell(block, depot, variant);
      // editable inputs
      const opening = input(cell,'opening');
      const po = input(cell,'po');
      const sales = input(cell,'sales');
      const dispatched = input(cell,'dispatched');
      // computed
      const remaining = document.createElement('td'); remaining.className='muted'; remaining.textContent = fmt(calcRemaining(cell));
      const required = document.createElement('td'); required.className='muted';
      const r = calcRequired(cell);
      required.textContent = fmt(r);
      if(r>0) required.classList.add('warn');
      depotTotalRequired += r;

      [opening,po,sales,dispatched,remaining,required].forEach(td=>tr.appendChild(td));
    }

    const tdTot = document.createElement('td'); tdTot.innerHTML = `<strong>${fmt(depotTotalRequired)}</strong>`; if(depotTotalRequired>0) tdTot.classList.add('warn'); tr.appendChild(tdTot);
    tbody.appendChild(tr);
  }

  // Totals bar
  renderTotals();

  function input(cell, key){
    const td = document.createElement('td');
    const inp = document.createElement('input'); inp.className='inline-input'; inp.inputMode='numeric'; inp.placeholder='0'; inp.value = cell[key];
    inp.oninput = (e)=>{
      const val = n(e.target.value);
      cell[key] = val;
      // when dispatched changes, decrement factory stock for this product & variant
      if(key==='dispatched'){
        const productName = state.products[state.productIndex];
        ensureFactory(productName);
        const before = inp.getAttribute('data-prev') ? n(inp.getAttribute('data-prev')) : 0;
        const delta = val - before; // additional dispatched
        state.factory[productName][variant] = Math.max(0, n(state.factory[productName][variant]) - delta);
        buildFactory();
        inp.setAttribute('data-prev', String(val));
      }
      // refresh computed cells quickly
      remaining.textContent = fmt(calcRemaining(cell));
      const r2 = calcRequired(cell); required.textContent = fmt(r2); required.classList.toggle('warn', r2>0);
      savePending();
    };
    // track previous dispatched value for delta calcs
    if(key==='dispatched') inp.setAttribute('data-prev', String(cell[key]||0));
    td.appendChild(inp); return td;
  }
}

function renderTotals(){
  const box = el('totals'); box.innerHTML='';
  const block = getTodayBlock();
  const product = state.products[state.productIndex];

  let sumOpening=0, sumPO=0, sumSales=0, sumDispatched=0, sumRemaining=0, sumRequired=0;

  for(const depot of state.depots){
    const depotObj = block[depot]||{};
    for(const v of state.variants){
      const c = depotObj[v]||{opening:0,po:0,sales:0,dispatched:0};
      const rem = calcRemaining(c);
      const req = calcRequired(c);
      sumOpening += c.opening||0; sumPO += c.po||0; sumSales += c.sales||0; sumDispatched += c.dispatched||0; sumRemaining += rem; sumRequired += req;
    }
  }

  box.appendChild(kpi('Total Opening', sumOpening));
  box.appendChild(kpi('Total PO (Pre-booking)', sumPO));
  box.appendChild(kpi('Total Sales', sumSales));
  box.appendChild(kpi('Total Dispatched to Depots', sumDispatched));
  box.appendChild(kpi('Total Remaining', sumRemaining));
  box.appendChild(kpi('Required From Factory', sumRequired));

  function kpi(t,v){ const d=document.createElement('div'); d.className='kpi'; d.innerHTML=`<h3>${t}</h3><div class="v">${fmt(v)}</div>`; return d; }
}

function buildFactory(){
  const product = state.products[state.productIndex];
  ensureFactory(product);
  const chips = el('factoryChips'); chips.innerHTML='';
  for(const p of state.products){
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = p; b.onclick=()=>{ state.productIndex = state.products.indexOf(p); syncUI(); };
    if(p===product) b.style.borderColor = 'var(--accent)';
    chips.appendChild(b);
  }

  const grid = el('factoryGrid'); grid.innerHTML = '';
  for(const v of state.variants){
    const row = document.createElement('div'); row.style.display='flex'; row.style.gap='8px'; row.style.alignItems='center'; row.style.marginBottom='8px';
    const lab = document.createElement('div'); lab.style.width='120px'; lab.textContent=v; row.appendChild(lab);
    const inp = document.createElement('input'); inp.value = state.factory[product][v]||0; inp.inputMode='numeric'; inp.className='inline-input'; inp.oninput=(e)=>{
      state.factory[product][v] = n(e.target.value); savePending();
    };
    row.appendChild(inp);
    const tag = document.createElement('span'); tag.className='pill'; tag.textContent='In Factory'; row.appendChild(tag);
    grid.appendChild(row);
  }
}

function buildMasters(){
  el('depotNames').value = state.depots.join('\n');
  el('productNames').value = state.products.join('\n');
  const vbox = el('variantList'); vbox.innerHTML='';
  state.variants.forEach(v=>{
    const s = document.createElement('span'); s.className='chip'; s.textContent=v; vbox.appendChild(s);
  });
}

/*********************************
 * Calculations
 *********************************/
function calcRemaining(cell){
  return n(cell.opening) + n(cell.dispatched) - n(cell.sales);
}
function calcRequired(cell){
  const remaining = calcRemaining(cell);
  const req = n(cell.po) - remaining; // PO minus remaining physical
  return Math.max(0, req);
}

/*********************************
 * Events & Sync
 *********************************/
function syncUI(){
  el('workDate').value = state.date;
  buildProductSelect();
  buildVariantToggle();
  buildTable();
  buildFactory();
}

let saveTO=null; function savePending(){
  el('status').textContent = 'Unsaved';
  if(saveTO) clearTimeout(saveTO);
  saveTO = setTimeout(()=>{ saveSheet(); }, 500);
}

// Init
window.addEventListener('load', ()=>{
  // set defaults
  el('workDate').value = state.date;

  // wire controls
  el('workDate').addEventListener('change', (e)=>{ state.date = e.target.value; syncUI(); });
  el('productSelect').addEventListener('change', (e)=>{ state.productIndex = Number(e.target.value); syncUI(); });
  el('searchDepot').addEventListener('input', ()=>buildTable());
  el('saveBtn').addEventListener('click', saveSheet);
  el('resetBtn').addEventListener('click', ()=>{ if(confirm('Clear current sheet entries for this date & product?')){ const block=getTodayBlock(); const depots=Object.keys(block); for(const d of depots){ delete block[d]; } buildTable(); savePending(); } });

  // masters
  el('editMastersBtn').addEventListener('click', ()=>{ buildMasters(); el('masters').style.display='block'; window.scrollTo({top:document.body.scrollHeight,behavior:'smooth'}) });
  el('closeMasters').addEventListener('click', ()=>{ el('masters').style.display='none'; });

  el('applyDepots').addEventListener('click', ()=>{
    const list = el('depotNames').value.split(/\n+/).map(s=>s.trim()).filter(Boolean);
    if(list.length!==29){ alert('Please enter exactly 29 depot names.'); return; }
    state.depots = list; localStorage.setItem('depots', JSON.stringify(state.depots)); buildTable();
  });
  el('resetDepots').addEventListener('click', ()=>{ state.depots = DEFAULT_DEPOTS.slice(); localStorage.setItem('depots', JSON.stringify(state.depots)); buildMasters(); buildTable(); });

  el('applyProducts').addEventListener('click', ()=>{
    const list = el('productNames').value.split(/\n+/).map(s=>s.trim()).filter(Boolean);
    if(list.length!==8){ alert('Please enter exactly 8 product names.'); return; }
    state.products = list; localStorage.setItem('products', JSON.stringify(state.products)); state.productIndex = 0; syncUI();
  });
  el('resetProducts').addEventListener('click', ()=>{ state.products = DEFAULT_PRODUCTS.slice(); localStorage.setItem('products', JSON.stringify(state.products)); state.productIndex=0; buildMasters(); syncUI(); });

  syncUI();
});

function scrollToVariant(variant){
  const th = document.getElementById('variant-'+variant);
  if(!th) return; const table = document.getElementById('depotTable');
  const container = th.closest('div[style*="overflow"]') || table.parentElement;
  const rect = th.getBoundingClientRect();
  container.scrollTo({ left: rect.left + container.scrollLeft - 150, behavior:'smooth' });
}