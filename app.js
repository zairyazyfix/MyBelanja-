const DB='myexpenses-local-v1';
const TX_STORE='transactions';
const DATA_STORE='collections';
let db, editingId=null, receiptBlob=null, budget=0, lang='ms';
let appearance=localStorage.getItem('myexpenses-theme')||'system';
let collections={};
const DELETE_QUEUE_KEY='mybelanja-pending-transaction-deletes-v1';
const DELETE_UNDO_MS=8000;
const deleteTimers=new Map();
const defaults={
  profile:{name:'MyBelanja',picture:null},
  accounts:[{id:'cash',name:'Cash',type:'Cash',opening:0,archived:false}],
  templates:[],
  incomes:[],
  deductions:[],
  debts:[],
  recurring:[],
  savings:[],
  subscriptions:[],
  bnpl:[],
  budgets:[{id:'main',name:'Monthly Budget',amount:2000,period:'monthly',category:'All'}],
  assets:[],
  liabilities:[],
  notifications:[],
  notificationPrefs:{payday:true,budget:true,debt:true,subscription:true,bnpl:true},
  budgetThresholds:[50,75,90,100],
  cycle:{type:'calendar',startDay:25}
};

const $=id=>document.getElementById(id);
const today=()=>{
  const date=new Date();
  return dateValue(date);
};
function dateValue(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`}
const monthNow=()=>today().slice(0,7);
const uid=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
const money=n=>'RM '+Number(n||0).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
function formatDate(value){
  if(!value)return '—';
  const date=new Date(`${String(value).slice(0,10)}T12:00:00`);
  if(Number.isNaN(date.getTime()))return String(value);
  return new Intl.DateTimeFormat(lang==='en'?'en-GB':'ms-MY',{day:'2-digit',month:'2-digit',year:'numeric'}).format(date);
}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const monthRows=(rows,m)=>rows.filter(x=>String(x.date||'').startsWith(m));
const totals=rows=>({inc:rows.filter(x=>x.type==='in').reduce((s,x)=>s+Number(x.amount||0),0),out:rows.filter(x=>x.type==='out').reduce((s,x)=>s+Number(x.amount||0),0)});

function haptic(kind='selection'){
  if(!('vibrate'in navigator))return;
  const duration=kind==='warning'?28:kind==='success'?16:8;
  try{navigator.vibrate(duration)}catch{}
}
function toast(message,{action,label='Undo',duration=2400,tone=''}={}){message=tr(message);
  const el=$('toast');el.replaceChildren();
  const text=document.createElement('span');text.className='toast-message';text.textContent=message;el.appendChild(text);
  if(action){
    const button=document.createElement('button');button.type='button';button.className='toast-action';button.textContent=label;
    button.onclick=async()=>{clearTimeout(toast.t);el.classList.remove('show');await action()};
    el.appendChild(button);
  }
  el.dataset.tone=tone;el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),duration);
}
function emptyState({title,description,actionLabel,actionTab,actionId,icon='inbox'}){
  const icons={
    inbox:'<path d="M4 5h16l2 9v5H2v-5l2-9Zm-2 9h6l2 3h4l2-3h6"/>',
    search:'<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/>',
    chart:'<path d="M4 20V4m0 16h17M8 16v-4m5 4V7m5 9v-7"/>',
    debt:'<path d="M4 7h16M4 12h10M4 17h7"/><circle cx="18" cy="17" r="3"/>',
    savings:'<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5M12 8v4l3 2"/>'
  };
  const cta=actionTab?`<button type="button" class="empty-action" data-empty-nav="${esc(actionTab)}"${actionId?` data-empty-action="${esc(actionId)}"`:''}>${esc(actionLabel||'Get started')}</button>`:'';
  return `<div class="empty-state"><span class="empty-art"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]||icons.inbox}</svg></span><strong>${esc(title)}</strong><p>${esc(description)}</p>${cta}</div>`;
}
function skeletonMarkup(rows=3){
  return `<div class="skeleton-list" aria-label="Loading content" role="status">${Array.from({length:rows},()=>'<div class="skeleton-row"><i class="skeleton-circle"></i><span class="skeleton-lines"><i></i><i></i></span><i class="skeleton-value"></i></div>').join('')}</div>`;
}
function setSkeleton(elementId,rows=3){const element=$(elementId);if(element)element.innerHTML=skeletonMarkup(rows)}
function readDeleteQueue(){
  try{
    const value=JSON.parse(localStorage.getItem(DELETE_QUEUE_KEY)||'{}');
    return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
  }catch{return {}}
}
function writeDeleteQueue(queue){localStorage.setItem(DELETE_QUEUE_KEY,JSON.stringify(queue))}
function pendingDelete(id){return Object.prototype.hasOwnProperty.call(readDeleteQueue(),String(id))}
function activeTransactions(rows){const queue=readDeleteQueue();return rows.filter(row=>!queue[String(row.id)])}
function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,2);
    request.onupgradeneeded=()=>{
      const result=request.result;
      if(!result.objectStoreNames.contains(TX_STORE))result.createObjectStore(TX_STORE,{keyPath:'id',autoIncrement:true});
      if(!result.objectStoreNames.contains(DATA_STORE))result.createObjectStore(DATA_STORE,{keyPath:'key'});
    };
    request.onsuccess=()=>{db=request.result;resolve()};
    request.onerror=()=>reject(request.error);
  });
}
function allTransactions(){return new Promise((res,rej)=>{const r=db.transaction(TX_STORE).objectStore(TX_STORE).getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>rej(r.error)})}
function putTransaction(v){return new Promise((res,rej)=>{const tx=db.transaction(TX_STORE,'readwrite');tx.objectStore(TX_STORE).put(v);tx.oncomplete=()=>res(v);tx.onerror=()=>rej(tx.error)})}
function deleteTransaction(id){return new Promise((res,rej)=>{const tx=db.transaction(TX_STORE,'readwrite');tx.objectStore(TX_STORE).delete(id);tx.oncomplete=res;tx.onerror=()=>rej(tx.error)})}
function getTransaction(id){return new Promise(res=>{const r=db.transaction(TX_STORE).objectStore(TX_STORE).get(Number(id));r.onsuccess=()=>res(r.result)})}
function getCollection(key){return new Promise((res,rej)=>{const r=db.transaction(DATA_STORE).objectStore(DATA_STORE).get(key);r.onsuccess=()=>res(r.result?.value);r.onerror=()=>rej(r.error)})}
function setCollection(key,value){return new Promise((res,rej)=>{const tx=db.transaction(DATA_STORE,'readwrite');tx.objectStore(DATA_STORE).put({key,value});tx.oncomplete=res;tx.onerror=()=>rej(tx.error)})}

async function loadCollections(){
  for(const [key,fallback] of Object.entries(defaults)){
    const value=await getCollection(key);
    collections[key]=Array.isArray(fallback)?(Array.isArray(value)?value:structuredClone(fallback)):((value&&typeof value==='object')?{...structuredClone(fallback),...value}:structuredClone(fallback));
  }
  budget=Number(localStorage.getItem('myexpenses-budget')||collections.budgets?.[0]?.amount||2000);
  lang=localStorage.getItem('myexpenses-language')||'ms';
  if(!collections.profile?.name)collections.profile={name:'MyBelanja',picture:null};
}

async function saveCollection(key){await setCollection(key,collections[key])}

const categories={
  out:['Food','Transport','Petrol','Bills','Shopping','Health','Entertainment','Housing','Education','Personal Care','Other'],
  in:['Salary','Allowance','Bonus','Overtime','Commission','Freelance','Side Income','Gift','Other']
};
function fillCategories(){
  const old=$('category')?.value;
  const list=categories[$('type')?.value==='in'?'in':'out']||categories.out;
  if($('category'))$('category').innerHTML=list.map(x=>`<option>${esc(x)}</option>`).join('');
  if(old&&list.includes(old))$('category').value=old;
  fillAccounts();
}
function fillAccounts(){
  if(!$('account'))return;
  const active=collections.accounts.filter(a=>!a.archived);
  const options=active.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  $('account').innerHTML=options||'<option value="">Cash</option>';
  $('toAccount').innerHTML=options||'<option value="">Cash</option>';
  $('toAccountField').classList.toggle('hidden',$('type').value!=='transfer');
  $('accountFields').classList.toggle('hidden',$('type').value==='transfer'&&active.length<2);
}

function accountBalance(accountId){
  let balance=0;
  const account=collections.accounts.find(a=>a.id===accountId);
  balance=Number(account?.opening||0);
  return 0; // calculated by aggregate in renderBalance
}

function transactionAffectsAccount(transaction, accountId){
  if(transaction.accountId===accountId||transaction.sourceAccountId===accountId||transaction.destinationAccountId===accountId)return true;
  if(transaction.accountId||transaction.sourceAccountId||transaction.destinationAccountId)return false;
  return accountId==='cash';
}

function applyAccountDelta(balance, transaction, accountId){
  if(transaction.type==='in'){
    if(transaction.accountId===accountId||(accountId==='cash'&&!transaction.accountId&&!transaction.sourceAccountId&&!transaction.destinationAccountId))balance+=Number(transaction.amount||0);
  }else if(transaction.type==='out'){
    if(transaction.accountId===accountId||(accountId==='cash'&&!transaction.accountId&&!transaction.sourceAccountId&&!transaction.destinationAccountId))balance-=Number(transaction.amount||0);
  }else if(transaction.type==='transfer'){
    if(transaction.sourceAccountId===accountId)balance-=Number(transaction.amount||0);
    if(transaction.destinationAccountId===accountId)balance+=Number(transaction.amount||0);
  }
  return balance;
}

async function render(){
  setSkeleton('recent',2);setSkeleton('cashflowChart',2);setSkeleton('list',3);
  const rows=activeTransactions(await allTransactions());
  const m=monthNow();
  const cur=monthRows(rows,m);
  const t=totals(cur);
  const accountBalance=collections.accounts.reduce((sum,a)=>{
    if(a.archived)return sum;
    const opening=Number(a.opening||0);
    const accountRows=rows.filter(r=>transactionAffectsAccount(r,a.id));
    const delta=accountRows.reduce((n,r)=>applyAccountDelta(n,r,a.id),opening);
    return sum+delta;
  },0);
  $('balance').textContent=money(accountBalance);
  $('monthIncome').textContent=(t.inc?'+':'')+money(t.inc);
  $('monthExpense').textContent=(t.out?'-':'')+money(t.out);
  $('income').textContent=money(t.inc); $('spent').textContent=money(t.out);
  $('monthNet').textContent=money(t.inc-t.out);
  $('monthNet').classList.toggle('negative',t.inc<t.out);
  renderCashflowChart(rows);
  const pct=budget?Math.min(100,t.out/budget*100):0;
  $('spentBudget').textContent=money(t.out); $('budgetTotal').textContent='of '+money(budget);
  $('budgetBar').style.width=pct+'%'; $('budgetBar').style.background=pct>=100?'#b64a4a':pct>=90?'#c49a4c':'#d6b56d';
  $('budgetPct').textContent=pct.toFixed(0)+'% used'; $('budgetRemain').textContent=money(Math.max(0,budget-t.out));

  const recent=cur.slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)||'')||Number(b.id)-Number(a.id)).slice(0,5);
  $('recent').innerHTML=recent.length?recent.map(transactionHtml).join(''):emptyState({title:'No transactions yet',description:'Your recent activity will appear here after you add a transaction.',actionLabel:'Add transaction',actionTab:'add',icon:'inbox'});
  
  renderQuick();
  await renderHistory(rows);
  renderUpcoming(rows);
  renderSavingsOverview();
  renderSafeSpend(false,rows);
  renderNetWorth(false,rows);
  renderInsights(rows);
  applyProfile();
  applyLanguage();
}

function transactionHtml(x){
  const sign=x.type==='in'?'+':(x.type==='out'?'-':'');
  const cls=x.type==='in'?'in':x.type==='out'?'out':'';
  const category=x.category||x.type;
  const id=Number(x.id);
  return `<div class="tx" data-transaction-id="${id}"><div class="tx-content"><button type="button" class="tx-main" onclick="showTransactionDetails(${id})"><span class="category-icon">${categorySvg(category,x.type)}</span><span class="grow"><span class="txname">${esc(x.title)}</span><small>${esc(category)} · ${formatDate(x.date)}${x.receipt?' · Receipt':''}</small></span><span class="amount ${cls}">${sign}${money(x.amount)}</span></button><div class="actions"><button class="btn-light btn-small" onclick="editTransaction(${id})">Edit</button><button class="btn-red btn-small" onclick="deleteTransactionConfirm(${id})">Delete</button></div></div></div>`;
}
document.addEventListener('click',event=>{
  const action=event.target.closest('[data-empty-nav]');
  if(action){show(action.dataset.emptyNav);if(action.dataset.emptyAction)setTimeout(()=>$(action.dataset.emptyAction)?.click(),0)}
});

function categorySvg(category,type='out'){
  const key=String(category||'').toLowerCase();
  const shapes={
    food:'<path d="M4 10h16l-1.5 9h-13zM7 10l2-5m6 5-1-5M4 14h16"/>',
    transport:'<path d="M5 16V9l2-4h10l2 4v7M5 11h14M7 16v2m10-2v2M8 13h.01M16 13h.01"/>',
    petrol:'<path d="M5 21V4h10v17M5 8h10M15 8h3l2 3v6a2 2 0 0 1-4 0v-4h-1"/>',
    bills:'<path d="M7 3h10v18l-2-1.5L12 21l-3-1.5L7 21zM10 8h4m-4 4h4"/>',
    shopping:'<path d="M4 8h16l-1 13H5L4 8ZM9 8a3 3 0 0 1 6 0"/>',
    health:'<path d="M12 21s-8-4.5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6.5-8 11-8 11ZM12 9v6m-3-3h6"/>',
    salary:'<path d="M3 7h18v12H3zM3 10h18m-9 3h.01"/>',
    savings:'<path d="M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5M12 8v4l3 2"/>',
    entertainment:'<path d="m8 5 11 7-11 7z"/>',
    other:'<circle cx="12" cy="12" r="8"/><path d="M12 8v8m-4-4h8"/>'
  };
  const found=Object.keys(shapes).find(k=>key.includes(k)||key.includes(({food:'makan',transport:'pengangkutan',petrol:'petrol',bills:'bil',shopping:'beli',health:'kesihatan',salary:'gaji',savings:'simpan',entertainment:'hiburan'}[k]||'__')));
  const icon=type==='in'&&!found?'salary':(found||'other');
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${shapes[icon]}</svg>`;
}

window.showTransactionDetails=async id=>{
  const x=await getTransaction(id);if(!x)return;
  const receipt=x.receipt instanceof Blob?`<img class="receipt detail-receipt" src="${URL.createObjectURL(x.receipt)}" alt="Receipt for ${esc(x.title)}">`:'';
  openModal('Transaction details',`<div class="detail-amount ${x.type==='in'?'in':x.type==='out'?'out':''}">${x.type==='in'?'+':x.type==='out'?'-':''}${money(x.amount)}</div><div class="detail-row"><span>Title</span><strong>${esc(x.title)}</strong></div><div class="detail-row"><span>Category</span><strong>${esc(x.category||x.type)}</strong></div><div class="detail-row"><span>Date</span><strong>${formatDate(x.date)}</strong></div><div class="detail-row"><span>Type</span><strong>${esc(x.type)}</strong></div>${x.description?`<div class="detail-row"><span>Notes</span><strong>${esc(x.description)}</strong></div>`:''}${receipt}`);
};

function renderCashflowChart(rows,target='cashflowChart'){
  const series=[];
  for(let offset=5;offset>=0;offset--){
    const date=new Date();date.setDate(1);date.setMonth(date.getMonth()-offset);
    const key=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
    const values=totals(monthRows(rows,key));
    series.push({key,label:date.toLocaleDateString(lang==='en'?'en-MY':'ms-MY',{month:'short'}),...values});
  }
  const max=Math.max(1,...series.flatMap(x=>[x.inc,x.out]));
  const base=101, chartHeight=74, groupWidth=54, startX=22, barWidth=12;
  const grid=[0,0.5,1].map(p=>`<line x1="13" y1="${base-chartHeight*p}" x2="347" y2="${base-chartHeight*p}" class="chart-gridline"/>`).join('');
  const bars=series.map((x,i)=>{
    const gx=startX+i*groupWidth, incomeHeight=Math.max(x.inc?2:0,x.inc/max*chartHeight), expenseHeight=Math.max(x.out?2:0,x.out/max*chartHeight);
    return `<g class="chart-month" tabindex="0" role="group" aria-label="${esc(x.label)}: income ${money(x.inc)}, expenses ${money(x.out)}"><title>${esc(x.label)} · Income ${money(x.inc)} · Expenses ${money(x.out)}</title><rect class="chart-income" x="${gx}" y="${base-incomeHeight}" width="${barWidth}" height="${incomeHeight}" rx="4"/><rect class="chart-expense" x="${gx+16}" y="${base-expenseHeight}" width="${barWidth}" height="${expenseHeight}" rx="4"/><text x="${gx+13}" y="119" text-anchor="middle" class="chart-label">${esc(x.label)}</text></g>`;
  }).join('');
  $(target).innerHTML=`<svg viewBox="0 0 360 128" preserveAspectRatio="none" aria-hidden="true">${grid}${bars}</svg>`;
}

async function renderHistory(rows){
  if(!rows){if(!$('list').children.length)setSkeleton('list',3);rows=await allTransactions()}
  rows=activeTransactions(rows);
  const m=$('monthFilter')?.value||monthNow(), filter=$('filter')?.value||'all', q=($('search')?.value||'').toLowerCase();
  const list=rows.filter(x=>String(x.date||'').startsWith(m)&&(filter==='all'||x.type===filter)&&(x.title+' '+(x.category||'')).toLowerCase().includes(q)).sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.id)-Number(a.id));
  $('count').textContent=list.length+' records';
  if(!list.length){
    const searched=Boolean(q);
    $('list').innerHTML=emptyState(searched
      ?{title:'No matching transactions',description:'Try a different search or clear the current filters.',icon:'search'}
      :{title:'No transactions for this month',description:'Add an income or expense to start your history.',actionLabel:'Add transaction',actionTab:'add',icon:'inbox'});
    return;
  }
  const grouped=list.reduce((groups,tx)=>{(groups[tx.date] ||= []).push(tx);return groups},{});
  $('list').innerHTML=Object.entries(grouped).map(([date,items])=>`<section class="tx-date-group"><h3>${esc(formatDateHeading(date))}<span>${items.length}</span></h3>${items.map(transactionHtml).join('')}</section>`).join('');
  
}

function formatDateHeading(date){
  if(!date)return 'Undated';
  const d=new Date(`${date}T00:00:00`);
  if(Number.isNaN(d.getTime()))return date;
  const todayDate=new Date(`${today()}T00:00:00`),yesterday=new Date(todayDate);yesterday.setDate(yesterday.getDate()-1);
  if(d.getTime()===todayDate.getTime())return lang==='en'?'Today':'Hari ini';
  if(d.getTime()===yesterday.getTime())return lang==='en'?'Yesterday':'Semalam';
  return formatDate(date);
}

function renderQuick(){
  const favorites=collections.templates.filter(t=>t.favorite).concat(collections.templates.filter(t=>!t.favorite)).slice(0,8);
  $('quickTemplates').innerHTML=(favorites.length?favorites:defaults.templates).map((t,i)=>`<button type="button" class="quick-card" data-template="${esc(t.id)}"><span>${esc(t.icon||'●')}</span><strong>${esc(t.name||'Petrol')}</strong></button>`).join('') || '<button type="button" class="quick-card" id="addTemplateQuick"><span>＋</span><strong>Add</strong></button>';
  document.querySelectorAll('[data-template]').forEach(el=>el.onclick=()=>applyTemplate(el.dataset.template));
  const add=$('addTemplateQuick');if(add)add.onclick=()=>openModule('templates');
}

function applyTemplate(id){
  const t=collections.templates.find(x=>x.id===id);if(!t)return;
  editingId=null;receiptBlob=null;$('type').value=t.type||'out';fillCategories();$('title').value=t.name||'';$('amount').value=t.amount||'';$('date').value=today();$('category').value=t.category||$('category').value;if(t.accountId)$('account').value=t.accountId;t.lastUsed=today();saveCollection('templates');show('add');
}

async function addOrUpdateTransaction(event){
  event.prevent.preventDefault();
}
window.editTransaction=async id=>{
  const x=await getTransaction(id); if(!x)return;
  editingId=id;receiptBlob=null;$('type').value=x.type||'out';fillCategories();$('title').value=x.title||'';$('amount').value=x.amount||'';$('date').value=x.date||today();if(x.category)$('category').value=x.category;if(x.accountId)$('account').value=x.accountId;if(x.sourceAccountId)$('account').value=x.sourceAccountId;if(x.destinationAccountId)$('toAccount').value=x.destinationAccountId;
  $('formTitle').textContent='Edit Transaction';$('saveBtn').textContent='Save changes';$('cancelEdit').classList.remove('hidden');
  if(x.receipt){$('receiptPreview').src=URL.createObjectURL(x.receipt);$('receiptPreview').classList.remove('hidden')}show('add');
};
window.deleteTransactionConfirm=async id=>{
  const transaction=await getTransaction(id);
  if(!transaction||pendingDelete(id))return;
  const message=`Delete "${transaction.title}" (${money(transaction.amount)}, ${formatDate(transaction.date)})? You can undo this for 8 seconds.`;
  haptic('warning');
  if(!await askConfirm(message))return;
  const queue=readDeleteQueue(),expiresAt=Date.now()+DELETE_UNDO_MS;
  queue[String(id)]=expiresAt;writeDeleteQueue(queue);
  schedulePendingDelete(id,expiresAt);
  await render();
  const count=Object.keys(queue).length;
  toast(count>1?`${count} transactions deleted`:`"${transaction.title}" deleted`,{label:count>1?'Undo all':'Undo',duration:DELETE_UNDO_MS,action:()=>count>1?undoPendingDeletes():undoDelete(id),tone:'warning'});
};
function schedulePendingDelete(id,expiresAt){
  const key=String(id),old=deleteTimers.get(key);if(old)clearTimeout(old);
  const timer=setTimeout(async()=>{
    try{
      const queue=readDeleteQueue();
      if(!queue[key])return;
      if(queue[key]>Date.now()){schedulePendingDelete(key,queue[key]);return}
      await deleteTransaction(Number(key));
      delete queue[key];writeDeleteQueue(queue);deleteTimers.delete(key);
      if(document.querySelector('.view:not(.hidden)')?.id==='history'||document.querySelector('.view:not(.hidden)')?.id==='home')await render();
    }catch(error){toast(`Could not finish deleting transaction: ${error.message}`,{duration:5000,tone:'warning'})}
  },Math.max(0,expiresAt-Date.now()));
  deleteTimers.set(key,timer);
}
async function undoDelete(id){
  const key=String(id),queue=readDeleteQueue();
  if(!queue[key])return;
  const timer=deleteTimers.get(key);if(timer)clearTimeout(timer);
  deleteTimers.delete(key);delete queue[key];writeDeleteQueue(queue);
  haptic('success');await render();toast('Transaction restored');
}
async function undoPendingDeletes(){
  const queue=readDeleteQueue(),ids=Object.keys(queue);
  if(!ids.length)return;
  ids.forEach(id=>{const timer=deleteTimers.get(id);if(timer)clearTimeout(timer);deleteTimers.delete(id)});
  clearPendingDeleteQueue();haptic('success');await render();toast(`${ids.length} transactions restored`);
}
async function recoverPendingDeletes(){
  const queue=readDeleteQueue();
  for(const [id,expiresAt] of Object.entries(queue)){
    if(!Number.isFinite(expiresAt)){delete queue[id];continue}
    if(expiresAt<=Date.now()){
      await deleteTransaction(Number(id));delete queue[id];
    }else schedulePendingDelete(id,expiresAt);
  }
  writeDeleteQueue(queue);
}
async function showPendingDeleteUndo(){
  const queue=readDeleteQueue(),latest=Object.entries(queue).sort((a,b)=>b[1]-a[1])[0];
  if(!latest)return;
  const [id,expiresAt]=latest,transaction=await getTransaction(Number(id));
  if(!transaction||expiresAt<=Date.now())return;
  const count=Object.keys(queue).length;
  toast(count>1?`${count} transactions deleted`:`"${transaction.title}" deleted`,{label:count>1?'Undo all':'Undo',duration:expiresAt-Date.now(),action:()=>count>1?undoPendingDeletes():undoDelete(id),tone:'warning'});
}
function clearPendingDeleteQueue(){
  for(const timer of deleteTimers.values())clearTimeout(timer);
  deleteTimers.clear();localStorage.removeItem(DELETE_QUEUE_KEY);
}

let currentRoute='home',currentJump='';
function show(tab,jump='',record=true){
  if(record&&(tab!==currentRoute||jump!==currentJump))history.pushState({tab,jump},'');
  currentRoute=tab;currentJump=jump;
  haptic('selection');
  document.querySelectorAll('main > section').forEach(s=>s.classList.add('hidden'));
  $(tab)?.classList.remove('hidden');
  document.querySelectorAll('.bottom-nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===tab));
  if(tab==='calendar')renderCalendar();
  if(tab==='budgets')renderBudgets();
  if(tab==='templates')renderTemplates();
  if(tab==='salary')renderSalary();
  if(tab==='deductions')renderDeductions();
  if(tab==='accounts')renderAccounts();
  if(tab==='debt')renderDebt();
  if(tab==='recurring')renderRecurring();
  if(tab==='savings')renderSavings();
  if(tab==='subscriptions')renderSubscriptions();
  if(tab==='bnpl')renderBNPL();
  if(tab==='safe'){setSkeleton('safeModule',3);renderSafeSpend(true)}
  if(tab==='networth'){setSkeleton('networthModule',3);renderNetWorth(true)}
  if(tab==='reports'){setSkeleton('reportsModule',4);renderReports()}
  if(tab==='settings')renderSettings();
  if(tab==='more')renderMore();
  if(tab==='planner')renderPlanner();
  if(tab==='history')renderHistory();
  window.scrollTo({top:0,behavior:'smooth'});
}
function openModule(id){show(id)}

document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>show(b.dataset.tab));
window.addEventListener('popstate',e=>{
  if(document.body.classList.contains('drawer-open'))setDrawer(false);
  $('modal').classList.add('hidden');
  const {tab='home',jump=''}=e.state||{};show(tab,jump,false);scrollToCard(jump);
});
document.querySelectorAll('[data-nav]').forEach(b=>b.onclick=()=>show(b.dataset.nav));

document.querySelectorAll('[data-lang]').forEach(b=>b.onclick=()=>setLanguage(b.dataset.lang));
$('type').onchange=fillCategories;$('search').oninput=()=>renderHistory();$('filter').onchange=()=>renderHistory();$('monthFilter').onchange=()=>renderHistory();
$('cancelEdit').onclick=()=>resetForm();
$('receipt').onchange=e=>{const f=e.target.files[0];receiptBlob=f||null;if(f){$('receiptPreview').src=URL.createObjectURL(f);$('receiptPreview').classList.remove('hidden')}else $('receiptPreview').classList.add('hidden')};
$('txForm').onsubmit=async e=>{
  e.preventDefault();
  const type=$('type').value, amount=Number($('amount').value), title=$('title').value.trim(), date=$('date').value;
  if(!title||amount<=0||!date)return toast('Please enter valid transaction details.');
  if(editingId){
    const old=await getTransaction(editingId);
    await putTransaction({...old,id:editingId,type,title,amount,date,category:type==='transfer'?'Transfer':$('category').value,accountId:type==='transfer'?$('account').value:$('account').value,sourceAccountId:type==='transfer'?$('account').value:undefined,destinationAccountId:type==='transfer'?$('toAccount').value:undefined,receipt:receiptBlob||old?.receipt||null});
  }else{
    await putTransaction({type,title,amount,date,category:type==='transfer'?'Transfer':$('category').value,accountId:$('account').value,sourceAccountId:type==='transfer'?$('account').value:undefined,destinationAccountId:type==='transfer'?$('toAccount').value:undefined,receipt:receiptBlob||null,createdAt:new Date().toISOString()});
  }
  haptic('success');toast('Transaction saved');resetForm();await render();show('history');
};
function resetForm(){editingId=null;receiptBlob=null;$('txForm').reset();$('date').value=today();$('formTitle').textContent='Add Transaction';$('saveBtn').textContent='Save transaction';$('cancelEdit').classList.add('hidden');$('receiptPreview').classList.add('hidden');fillCategories()}

function openModal(title,body,footer=''){
  $('modalTitle').textContent=title;$('modalBody').innerHTML=body+(footer?`<div class="actions">${footer}</div>`:'');$('modal').classList.remove('hidden');
}
$('modalClose').onclick=()=>$('modal').classList.add('hidden');$('modal').onclick=e=>{if(e.target=== $('modal'))$('modal').classList.add('hidden')};

const MENU_ICONS={wallet:'M3 7h18v13H3zM3 7l13-4v4M17 13h.01',cal:'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4',repeat:'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',card:'M2 5h20v14H2zM2 10h20',chart:'M4 20V10M12 20V4M20 20v-7',shield:'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c1-5 15-5 16 0',gear:'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4'};
function askConfirm(message){
  message=tr(message);
  return new Promise(done=>{
    const d=document.createElement('dialog'),en=lang==='en';d.className='confirm';
    d.innerHTML=`<p></p><form method="dialog" class="actions"><button class="btn-light" value="no">${en?'Cancel':'Batal'}</button><button value="yes">${en?'Confirm':'Sahkan'}</button></form>`;
    d.querySelector('p').textContent=message;
    d.addEventListener('close',()=>{d.remove();done(d.returnValue==='yes')});
    document.body.append(d);d.showModal();
  });
}
function renderMore(){
  const groups=[
    ['Finance Tools',[['budgets','Budgets','Spending limits','chart'],['templates','Quick Templates','Reusable entries','repeat'],['salary','Salary & Payday','Schedule and history','wallet'],['deductions','Deductions','EPF, SOCSO, EIS, PCB','card'],['accounts','Accounts','Cash, bank, e-wallet','wallet'],['debt','Debt Management','Loans and commitments','card'],['recurring','Recurring Expenses','Repeat payments','repeat'],['savings','Savings','Goals and progress','shield'],['subscriptions','Subscriptions','Renewals','repeat'],['bnpl','BNPL','Instalments','card']]],
    ['Planning & Reports',[['calendar','Calendar','Financial events','cal'],['safe','Financial Safety','Safe-to-Spend','shield'],['networth','Net Worth','Assets and liabilities','chart'],['reports','Reports','Summaries and PDF','chart']]],
    ['Application',[['settings','Settings','Language and display','gear'],['settings','Backup & Restore','Protect your data','shield','Data & Backup'],['settings','Profile','Name and picture','user','Profile'],['settings','About MyBelanja','GOBROKE STUDIO','user','About MyBelanja']]]
  ];
  $('moduleList').innerHTML=groups.map(([name,items])=>`<h2 class="menu-title">${esc(name)}</h2><div class="module-grid">${items.map(([id,title,sub,icon,jump])=>`<button type="button" class="module-link" data-open="${id}" data-jump="${esc(jump||'')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICONS[icon]}"/></svg><strong>${esc(title)}</strong><small>${esc(sub)}</small></button>`).join('')}</div>`).join('');
  $('moduleList').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>goTo(b.dataset.open,b.dataset.jump));
}
function renderPlanner(){
  $('plannerGrid').innerHTML=[['salary','Salary & Payday','wallet'],['deductions','Deductions','card'],['budgets','Budget','chart'],['safe','Safe-to-Spend','shield'],['calendar','Calendar','cal']].map(([id,title,icon])=>`<button class="module-link" data-open="${id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICONS[icon]}"/></svg><strong>${esc(title)}</strong></button>`).join('');
  document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openModule(b.dataset.open));
}

function renderUpcoming(rows=[]){
  const events=[];
  collections.incomes.filter(x=>x.date).forEach(x=>events.push({date:x.date,title:x.name,amount:x.amount,type:'income'}));
  collections.debts.forEach(d=>d.nextPayment&&events.push({date:d.nextPayment,title:d.name,amount:d.monthlyInstalment,type:'debt'}));
  collections.subscriptions.filter(s=>s.status!=='cancelled').forEach(s=>s.nextPayment&&events.push({date:s.nextPayment,title:s.name,amount:s.amount,type:'subscription'}));
  collections.bnpl.forEach(p=>p.instalments?.forEach(i=>i.status!=='paid'&&events.push({date:i.date,title:p.purchaseName+' instalment',amount:i.amount,type:'bnpl'})));
  collections.recurring.filter(r=>r.status!=='paused').forEach(r=>r.nextPayment&&events.push({date:r.nextPayment,title:r.name,amount:r.amount,type:'recurring'}));
  const upcoming=events.filter(e=>e.date>=today()).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,6);
  $('upcoming').innerHTML=upcoming.length?upcoming.map(e=>`<div class="stat-row"><span><i class="event-dot" style="background:${e.type==='income'?'#16844b':'#d6b56d'}"></i>${esc(e.title)}<br><small>${formatDate(e.date)}</small></span><strong>${money(e.amount)}</strong></div>`).join(''):emptyState({title:'Nothing due soon',description:'Upcoming bills, debt payments and income dates will show here.',actionLabel:'View calendar',actionTab:'calendar',icon:'chart'});
}
function renderSavingsOverview(){
  const sum=collections.savings.reduce((n,g)=>n+Number(g.saved||0),0),target=collections.savings.reduce((n,g)=>n+Number(g.target||0),0);
  $('savingsOverview').innerHTML=collections.savings.length?`<div class="row between"><strong>${money(sum)}</strong><small>${target?Math.round(sum/target*100):0}% of ${money(target)}</small></div><div class="progress"><div class="bar" style="width:${target?Math.min(100,sum/target*100):0}%"></div></div>`:emptyState({title:'Start a savings goal',description:'Track progress toward an emergency fund or something you are planning for.',actionLabel:'Create a goal',actionTab:'savings',icon:'savings'});
}
function renderInsights(rows){
  const cur=monthRows(rows,monthNow()),t=totals(cur);const max=budget?Math.round(t.out/budget*100):0;
  const high=t.out>0?cur.filter(x=>x.type==='out').sort((a,b)=>b.amount-a.amount)[0]:null;
  $('insights').innerHTML=`<div class="stat-row"><span>Budget usage</span><strong>${max}%</strong></div><div class="stat-row"><span>Largest expense</span><strong>${high?esc(high.title):'-'} ${high?money(high.amount):''}</strong></div><div class="stat-row"><span>Net this month</span><strong>${money(t.inc-t.out)}</strong></div>`;
}

function renderCalendar(){
  const month=$('calendarMonth')?.value||monthNow();
  const events=[];
  collections.incomes.filter(i=>i.date?.startsWith(month)).forEach(i=>events.push({date:i.date,title:i.name,type:'Payday',color:'#16844b'}));
  collections.debts.forEach(d=>d.nextPayment?.startsWith(month)&&events.push({date:d.nextPayment,title:d.name,type:'Debt',color:'#b64a4a'}));
  collections.subscriptions.forEach(s=>s.nextPayment?.startsWith(month)&&s.status!=='cancelled'&&events.push({date:s.nextPayment,title:s.name,type:'Subscription',color:'#3b69a5'}));
  collections.bnpl.forEach(p=>p.instalments?.filter(i=>i.date.startsWith(month)).forEach(i=>events.push({date:i.date,title:p.purchaseName,type:i.status==='paid'?'Paid instalment':'BNPL',color:'#d6b56d'})));
  collections.recurring.forEach(r=>r.nextPayment?.startsWith(month)&&events.push({date:r.nextPayment,title:r.name,type:'Recurring',color:'#7a5fa5'}));
  $('calendarModule').innerHTML=`<div class="cardhead"><h2>Financial Calendar</h2><input id="calendarMonth" type="month" value="${esc(month)}" style="width:auto"></div><div>${events.sort((a,b)=>a.date.localeCompare(b.date)).map(e=>`<div class="stat-row"><span><i class="event-dot" style="background:${e.color}"></i>${esc(e.title)}<br><small>${formatDate(e.date)} · ${e.type}</small></span></div>`).join('')||emptyState({title:'No events this month',description:'Your scheduled paydays and upcoming commitments will appear in the calendar.',actionTab:'debt',actionLabel:'Add a commitment',icon:'chart'})}</div>`;
  $('calendarMonth').onchange=renderCalendar;
}

function renderBudgets(){
  const main=collections.budgets[0]||{amount:2000,period:'monthly',category:'All'};
  $('budgetModule').innerHTML=`<div class="cardhead"><h2>Budget Management</h2><button id="budgetSave" class="btn-small">Save</button></div>
    <label>Budget period</label><select id="budgetPeriod"><option value="monthly" ${main.period==='monthly'?'selected':''}>Monthly</option><option value="weekly" ${main.period==='weekly'?'selected':''}>Weekly</option><option value="payday" ${main.period==='payday'?'selected':''}>Payday cycle</option><option value="custom" ${main.period==='custom'?'selected':''}>Custom</option></select>
    <label>Budget category</label><select id="budgetCategory"><option ${main.category==='All'?'selected':''}>All</option>${categories.out.map(c=>`<option ${main.category===c?'selected':''}>${c}</option>`).join('')}</select>
    <label>Budget amount (RM)</label><input id="budgetAmount" type="number" min="0" step="0.01" value="${Number(main.amount||0)}">
    <label>Alert thresholds</label><input id="budgetThresholds" value="${collections.budgetThresholds.join(', ')}" placeholder="50, 75, 90, 100">
    <p class="notice">Alerts are calculated locally. Historical transactions are never changed when the budget cycle changes.</p>`;
  $('budgetSave').onclick=async()=>{
    const amount=Math.max(0,Number($('budgetAmount').value)||0);
    collections.budgets=[{id:'main',name:'Main Budget',amount,period:$('budgetPeriod').value,category:$('budgetCategory').value}];
    collections.budgetThresholds=$('budgetThresholds').value.split(',').map(x=>Number(x.trim())).filter(x=>x>0);
    budget=amount;localStorage.setItem('myexpenses-budget',amount);await saveCollection('budgets');await saveCollection('budgetThresholds');await render();toast('Budget saved');
  };
}

function renderTemplates(){
  $('templateModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Quick Add Templates</h2><button id="addTemplate" class="btn-small">Add template</button></div><div id="templateList"></div></div>`;
  const draw=()=>{$('templateList').innerHTML=collections.templates.length?collections.templates.map(t=>`<div class="list-item"><div class="row between"><div><strong>${esc(t.icon||'●')} ${esc(t.name)}</strong><br><small>${esc(t.category)} · ${money(t.amount)}</small></div><div><button class="btn-light btn-small" data-template-edit="${esc(t.id)}">Edit</button> <button class="btn-red btn-small" data-template-delete="${esc(t.id)}">Delete</button></div></div></div>`).join(''):'<div class="empty">No templates yet.</div>';
    document.querySelectorAll('[data-template-edit]').forEach(b=>b.onclick=()=>templateForm(b.dataset.templateEdit));
    document.querySelectorAll('[data-template-delete]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Delete template? Previous transactions will remain.')){collections.templates=collections.templates.filter(t=>t.id!==b.dataset.templateDelete);await saveCollection('templates');draw();await render();toast('Template deleted')}})};
  draw();$('addTemplate').onclick=()=>templateForm();
}
function templateForm(id){
  const t=collections.templates.find(x=>x.id===id)||{name:'',type:'out',amount:'',category:'Food',accountId:'cash',description:'',icon:'●',favorite:false};
  openModal(id?'Edit Template':'New Template',`<label>Name</label><input id="mtName" value="${esc(t.name)}"><label>Type</label><select id="mtType"><option value="out" ${t.type==='out'?'selected':''}>Expense</option><option value="in" ${t.type==='in'?'selected':''}>Income</option></select><label>Default amount</label><input id="mtAmount" type="number" min="0" step="0.01" value="${t.amount||''}"><label>Category</label><input id="mtCategory" value="${esc(t.category)}"><label>Icon</label><input id="mtIcon" value="${esc(t.icon||'●')}"><label>Colour</label><input id="mtColor" type="color" value="${esc(t.color||'#d6b56d')}"><label><input id="mtFavorite" type="checkbox" ${t.favorite?'checked':''}> Favourite</label>`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="mtSave">Save template</button></div>');
  $('mtSave').onclick=async()=>{
    const item={id:t.id||uid(),name:$('mtName').value.trim(),type:$('mtType').value,amount:Number($('mtAmount').value||0),category:$('mtCategory').value.trim(),accountId:t.accountId||'cash',description:t.description||'',icon:$('mtIcon').value||'●',color:$('mtColor').value,favorite:$('mtFavorite').checked,lastUsed:t.lastUsed||null};
    if(!item.name)return toast('Template name is required.');
    const i=collections.templates.findIndex(x=>x.id===item.id);i>=0?collections.templates[i]=item:collections.templates.push(item);
    await saveCollection('templates');$('modal').classList.add('hidden');renderTemplates();await render();toast('Template saved');
  };
}

function renderSalary(){
  $('salaryModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Salary & Payday Planner</h2><button id="addIncome" class="btn-small">Add schedule</button></div><div id="salaryList"></div></div>`;
  const draw=()=>{$('salaryList').innerHTML=collections.incomes.length?collections.incomes.map(x=>`<div class="list-item"><div class="row between"><div><strong>${esc(x.name)}</strong><br><small>${esc(x.category)} · ${x.date?formatDate(x.date):'No date'} · ${esc(x.status||'scheduled')}</small></div><strong>${money(x.amount)}</strong></div><div class="actions"><button class="btn-light btn-small" data-income-confirm="${esc(x.id)}">Mark received</button><button class="btn-red btn-small" data-income-delete="${esc(x.id)}">Delete</button></div></div>`).join(''):emptyState({title:'No income schedules',description:'Add your next payday or another income source to plan ahead.',actionLabel:'Add schedule',actionTab:'salary',actionId:'addIncome',icon:'chart'});
    document.querySelectorAll('[data-income-confirm]').forEach(b=>b.onclick=()=>confirmIncome(b.dataset.incomeConfirm));
    document.querySelectorAll('[data-income-delete]').forEach(b=>b.onclick=async()=>{collections.incomes=collections.incomes.filter(x=>x.id!==b.dataset.incomeDelete);await saveCollection('incomes');draw();toast('Schedule deleted')})};draw();$('addIncome').onclick=()=>incomeForm();
}
function incomeForm(){
  openModal('Income Schedule',`<label>Name</label><input id="miName" value="Monthly Salary"><label>Income category</label><select id="miCategory">${['Gaji','Allowance','Bonus','Overtime','Commission','Freelance','Side Income','Other'].map(x=>`<option>${x}</option>`).join('')}</select><label>Expected amount</label><input id="miAmount" type="number" step="0.01"><label>Expected date</label><input id="miDate" type="date"><label>Frequency</label><select id="miFrequency"><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="twice_monthly">Twice monthly</option><option value="irregular">Irregular</option></select><label>Notes</label><textarea id="miNotes"></textarea>`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="miSave">Save schedule</button></div>');
  $('miSave').onclick=async()=>{const item={id:uid(),name:$('miName').value.trim(),category:$('miCategory').value,amount:Number($('miAmount').value||0),date:$('miDate').value,frequency:$('miFrequency').value,accountId:'cash',notes:$('miNotes').value,status:'scheduled',actualAmount:0};if(!item.name||!item.date)return toast('Name and date are required.');collections.incomes.push(item);await saveCollection('incomes');$('modal').classList.add('hidden');renderSalary();await render();toast('Payday saved')};
}
async function confirmIncome(id){
  const x=collections.incomes.find(i=>i.id===id);if(!x)return;
  openModal('Confirm Salary Received',`<label>Actual amount</label><input id="miActual" type="number" step="0.01" value="${x.amount||''}"><label>Received date</label><input id="miReceived" type="date" value="${today()}"><label>Destination account</label><select id="miAccount">${collections.accounts.filter(a=>!a.archived).map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="miConfirm">Create income transaction</button></div>');
  $('miConfirm').onclick=async()=>{
    const amount=Number($('miActual').value||0),date=$('miReceived').value,accountId=$('miAccount').value;
    if(!amount||!date)return toast('Enter amount and date.');
    const rows=await allTransactions();if(rows.some(r=>r.relatedId===id&&r.relatedType==='income'&&r.date===date&&r.amount===amount))return toast('This income was already recorded.');
    await putTransaction({type:'in',title:x.name,amount,date,category:x.category,accountId,relatedId:id,relatedType:'income',createdAt:new Date().toISOString()});
    x.status='received';x.actualAmount=amount;x.receivedDate=date;await saveCollection('incomes');$('modal').classList.add('hidden');renderSalary();await render();toast('Salary received');
  };
}

function renderDeductions(){
  $('deductionModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Salary Deductions</h2><button id="addDeduction" class="btn-small">Add month</button></div><div id="deductionList"></div></div>`;
  const draw=()=>{$('deductionList').innerHTML=collections.deductions.length?collections.deductions.map(d=>`<div class="list-item"><div class="row between"><strong>${esc(d.month)}</strong><strong>${money(d.gross-d.net)}</strong></div><small>Gross ${money(d.gross)} · Net ${money(d.net)}</small></div>`).join(''):'<div class="empty">No deduction records.</div>'};draw();
  $('addDeduction').onclick=()=>{openModal('Monthly Salary Record',`<label>Month</label><input id="mdMonth" type="month" value="${monthNow()}"><label>Gross salary</label><input id="mdGross" type="number" step="0.01"><label>Net salary</label><input id="mdNet" type="number" step="0.01"><label>EPF / KWSP</label><input id="mdEPF" type="number" step="0.01"><label>SOCSO / PERKESO</label><input id="mdSOCSO" type="number" step="0.01"><label>EIS</label><input id="mdEIS" type="number" step="0.01"><label>PCB / Income tax</label><input id="mdPCB" type="number" step="0.01"><label>Other deductions</label><input id="mdOther" type="number" step="0.01">`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="mdSave">Save record</button></div>');
    $('mdSave').onclick=async()=>{const gross=Number($('mdGross').value||0),net=Number($('mdNet').value||0);const d={id:uid(),month:$('mdMonth').value,gross,net,epf:Number($('mdEPF').value||0),socso:Number($('mdSOCSO').value||0),eis:Number($('mdEIS').value||0),pcb:Number($('mdPCB').value||0),other:Number($('mdOther').value||0)};collections.deductions=collections.deductions.filter(x=>x.month!==d.month);collections.deductions.push(d);await saveCollection('deductions');$('modal').classList.add('hidden');renderDeductions();toast('Deduction record saved')}
  };
}

function renderAccounts(){
  $('accountModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Accounts & Wallets</h2><button id="addAccount" class="btn-small">Add account</button></div><div id="accountList"></div></div><div class="card"><div class="cardhead"><h2>Account Transfer</h2></div><label>From</label><select id="transferFrom">${collections.accounts.filter(a=>!a.archived).map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><label>To</label><select id="transferTo">${collections.accounts.filter(a=>!a.archived).map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select><label>Amount</label><input id="transferAmount" type="number" min="0.01" step="0.01"><button id="makeTransfer" style="margin-top:12px;width:100%">Transfer</button></div>`;
  $('accountList').innerHTML=collections.accounts.length?collections.accounts.map(a=>`<div class="list-item"><div class="row between"><div><strong>${esc(a.name)}</strong><br><small>${esc(a.type)}${a.archived?' · Archived':''}</small></div><strong>${money(a.opening||0)}</strong></div></div>`).join(''):'<div class="empty">No accounts.</div>';
  $('addAccount').onclick=()=>{openModal('New Account',`<label>Name</label><input id="maName"><label>Type</label><select id="maType"><option>Cash</option><option>Bank account</option><option>E-wallet</option><option>Savings account</option><option>Custom</option></select><label>Opening balance</label><input id="maOpening" type="number" step="0.01" value="0">`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="maSave">Save account</button></div>');
    $('maSave').onclick=async()=>{const name=$('maName').value.trim();if(!name)return toast('Account name required.');collections.accounts.push({id:uid(),name,type:$('maType').value,opening:Number($('maOpening').value||0),archived:false});await saveCollection('accounts');$('modal').classList.add('hidden');renderAccounts();fillAccounts();await render();toast('Account saved')}
  };
  $('makeTransfer').onclick=async()=>{const amount=Number($('transferAmount').value||0),source=$('transferFrom').value,destination=$('transferTo').value,date=today();if(!amount||source===destination)return toast('Enter a valid transfer.');const rows=await allTransactions();if(rows.some(r=>r.type==='transfer'&&r.amount===amount&&r.date===date&&r.sourceAccountId===source&&r.destinationAccountId===destination))return toast('This transfer was already recorded.');await putTransaction({type:'transfer',title:'Account transfer',amount,date,category:'Transfer',accountId:source,sourceAccountId:source,destinationAccountId:destination,createdAt:new Date().toISOString(),dedupeId:uid()});await render();renderAccounts();toast('Transfer saved')};
}

function renderDebt(){
  $('debtModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Fixed Debt & Commitments</h2><button id="addDebt" class="btn-small">Add debt</button></div><div id="debtList"></div></div>`;
  const draw=()=>{$('debtList').innerHTML=collections.debtss?.length?'':'';};
  const list=collections.debts;
  $('debtList').innerHTML=list.length?list.map(d=>`<div class="list-item"><div class="row between"><div><strong>${esc(d.name)}</strong><br><small>${esc(d.lender)} · ${esc(d.status||'Upcoming')}</small></div><strong>${money(d.outstanding)}</strong></div><small>Instalment ${money(d.monthlyInstalment)} · Due ${formatDate(d.nextPayment||d.dueDate)}</small><div class="actions"><button class="btn-light btn-small" data-debt-pay="${esc(d.id)}">Record payment</button><button class="btn-red btn-small" data-debt-delete="${esc(d.id)}">Delete</button></div></div>`).join(''):emptyState({title:'No debts or commitments',description:'Add a recurring payment or debt to keep due dates in view.',actionLabel:'Add debt',actionTab:'debt',actionId:'addDebt',icon:'debt'});
  document.querySelectorAll('[data-debt-pay]').forEach(b=>b.onclick=()=>debtPayment(b.dataset.debtPay));
  document.querySelectorAll('[data-debt-delete]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Delete this debt record?')){collections.debts=collections.debts.filter(d=>d.id!==b.dataset.debtDelete);await saveCollection('debts');renderDebt();toast('Debt deleted')}});
  $('addDebt').onclick=()=>{openModal('New Debt',`<label>Debt name</label><input id="mdName"><label>Lender</label><input id="mdLender"><label>Original amount</label><input id="mdOriginal" type="number" step="0.01"><label>Outstanding balance</label><input id="mdOutstanding" type="number" step="0.01"><label>Monthly instalment</label><input id="mdInstalment" type="number" step="0.01"><label>Interest rate (%)</label><input id="mdInterest" type="number" step="0.01"><label>Due date</label><input id="mdDue" type="date"><label>Start date</label><input id="mdStart" type="date"><label>Notes</label><textarea id="mdNotes"></textarea>`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="mdSave">Save debt</button></div>');
    $('mdSave').onclick=async()=>{const name=$('mdName').value.trim();if(!name)return toast('Debt name required.');collections.debts.push({id:uid(),name,lender:$('mdLender').value.trim(),original:Number($('mdOriginal').value||0),outstanding:Number($('mdOutstanding').value||0),monthlyInstalment:Number($('mdInstalment').value||0),interest:Number($('mdInterest').value||0),dueDate:$('mdDue').value,nextPayment:$('mdDue').value,startDate:$('mdStart').value,notes:$('mdNotes').value,status:'Upcoming',payments:[]});await saveCollection('debts');$('modal').classList.add('hidden');renderDebt();await render();toast('Debt saved')}
  };
}
async function debtPayment(id){
  const d=collections.debts.find(x=>x.id===id);if(!d)return;
  openModal('Record Debt Payment',`<label>Total payment</label><input id="dpAmount" type="number" step="0.01" value="${d.monthlyInstalment||''}"><label>Principal</label><input id="dpPrincipal" type="number" step="0.01" value="${d.monthlyInstalment||''}"><label>Interest</label><input id="dpInterest" type="number" step="0.01" value="0"><label>Payment date</label><input id="dpDate" type="date" value="${today()}">`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="dpSave">Confirm payment</button></div>');
  $('dpSave').onclick=async()=>{const amount=Number($('dpAmount').value||0),date=$('dpDate').value,principal=Number($('dpPrincipal').value||0);if(!amount||!date)return toast('Enter valid payment details.');
    const rows=await allTransactions();if(rows.some(r=>r.relatedId===id&&r.relatedType==='debt'&&r.date===date&&r.amount===amount))return toast('This payment was already recorded.');
    await putTransaction({type:'out',title:d.name+' payment',amount,date,category:'Debt',accountId:'cash',relatedId:id,relatedType:'debt',principalPaid:principal,interestPaid:Number($('dpInterest').value||0),createdAt:new Date().toISOString()});
    d.outstanding=Math.max(0,Number(d.outstanding||0)-principal);d.payments=d.payments||[];d.payments.push({id:uid(),amount,date,principal,interest:Number($('dpInterest').value||0)});d.status='Paid';await saveCollection('debts');$('modal').classList.add('hidden');renderDebt();await render();toast('Debt payment recorded')};
}

function renderRecurring(){
  $('recurringModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Recurring Expenses</h2><button id="addRecurring" class="btn-small">Add schedule</button></div><div id="recurringList"></div></div>`;
  $('recurringList').innerHTML=collections.recurring.length?collections.recurring.map(r=>`<div class="list-item"><div class="row between"><div><strong>${esc(r.name)}</strong><br><small>${esc(r.frequency)} · ${formatDate(r.nextPayment)} · ${esc(r.status||'active')}</small></div><strong>${money(r.amount)}</strong></div><div class="actions"><button class="btn-light btn-small" data-recurring-toggle="${esc(r.id)}">${r.status==='paused'?'Resume':'Pause'}</button><button class="btn-red btn-small" data-recurring-delete="${esc(r.id)}">Delete</button></div></div>`).join(''):emptyState({title:'No recurring expenses',description:'Add recurring bills so you can keep track of their next due dates.',actionLabel:'Add schedule',actionTab:'recurring',actionId:'addRecurring',icon:'chart'});
  document.querySelectorAll('[data-recurring-toggle]').forEach(b=>b.onclick=async()=>{const r=collections.recurring.find(x=>x.id===b.dataset.recurringToggle);r.status=r.status==='paused'?'active':'paused';await saveCollection('recurring');renderRecurring();toast(r.status==='paused'?'Schedule paused':'Schedule resumed')});
  document.querySelectorAll('[data-recurring-delete]').forEach(b=>b.onclick=async()=>{const item=collections.recurring.find(r=>r.id===b.dataset.recurringDelete);if(!item||!await askConfirm(`Delete recurring expense "${item.name}"?`))return;collections.recurring=collections.recurring.filter(r=>r.id!==b.dataset.recurringDelete);await saveCollection('recurring');renderRecurring();toast('Schedule deleted')});
  $('addRecurring').onclick=()=>{openModal('Recurring Expense',`<label>Name</label><input id="mrName"><label>Amount</label><input id="mrAmount" type="number" step="0.01"><label>Category</label><input id="mrCategory" value="Bills"><label>Frequency</label><select id="mrFrequency"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="custom">Custom</option></select><label>Start date</label><input id="mrStart" type="date" value="${today()}"><label>Next payment</label><input id="mrNext" type="date" value="${today()}">`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="mrSave">Save schedule</button></div>');
    $('mrSave').onclick=async()=>{const name=$('mrName').value.trim();if(!name)return toast('Name required.');collections.recurring.push({id:uid(),name,amount:Number($('mrAmount').value||0),category:$('mrCategory').value,frequency:$('mrFrequency').value,startDate:$('mrStart').value,nextPayment:$('mrNext').value,status:'active'});await saveCollection('recurring');$('modal').classList.add('hidden');renderRecurring();await render();toast('Recurring expense saved')}
  };
}

function renderSavings(){
  $('savingsModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Savings Goals</h2><button id="addGoal" class="btn-small">Add goal</button></div><div id="goalList"></div></div>`;
  const draw=()=>{$('goalList').innerHTML=collections.savings.length?collections.savings.map(g=>`<div class="list-item"><div class="row between"><div><strong>${esc(g.name)}</strong><br><small>${g.targetDate?formatDate(g.targetDate):'No target date'}</small></div><strong>${money(g.saved||0)} / ${money(g.target||0)}</strong></div><div class="progress"><div class="bar" style="width:${g.target?Math.min(100,g.saved/g.target*100):0}%"></div></div><div class="actions"><button class="btn-light btn-small" data-goal-add="${esc(g.id)}">Add contribution</button><button class="btn-red btn-small" data-goal-delete="${esc(g.id)}">Archive</button></div></div>`).join(''):emptyState({title:'No savings goals yet',description:'Create a goal and record contributions as you make progress.',actionLabel:'Create goal',actionTab:'savings',actionId:'addGoal',icon:'savings'});
    document.querySelectorAll('[data-goal-add]').forEach(b=>b.onclick=()=>savingsContribution(b.dataset.goalAdd));
    document.querySelectorAll('[data-goal-delete]').forEach(b=>b.onclick=async()=>{const goal=collections.savings.find(g=>g.id===b.dataset.goalDelete);if(!goal||!await askConfirm(`Archive savings goal "${goal.name}"?`))return;collections.savings=collections.savings.filter(g=>g.id!==b.dataset.goalDelete);await saveCollection('savings');draw();await render();toast('Goal archived')})};draw();
  $('addGoal').onclick=()=>{openModal('New Savings Goal',`<label>Goal name</label><input id="msName"><label>Target amount</label><input id="msTarget" type="number" step="0.01"><label>Current saved</label><input id="msSaved" type="number" step="0.01" value="0"><label>Target date</label><input id="msDate" type="date">`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="msSave">Save goal</button></div>');
    $('msSave').onclick=async()=>{const name=$('msName').value.trim();if(!name)return toast('Goal name required.');collections.savings.push({id:uid(),name,target:Number($('msTarget').value||0),saved:Number($('msSaved').value||0),targetDate:$('msDate').value,contributions:[]});await saveCollection('savings');$('modal').classList.add('hidden');draw();await render();toast('Savings goal saved')}
  };
}
function savingsContribution(id){
  const g=collections.savings.find(x=>x.id===id);if(!g)return;
  openModal('Savings Contribution',`<label>Amount</label><input id="sgAmount" type="number" step="0.01"><label>Date</label><input id="sgDate" type="date" value="${today()}"><label>Destination savings account or goal</label><input id="sgAccount" value="${esc(g.name)}">`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="sgSave">Record contribution</button></div>');
  $('sgSave').onclick=async()=>{const amount=Number($('sgAmount').value||0);if(!amount)return toast('Enter an amount.');
    g.saved=Number(g.saved||0)+amount;g.contributions=g.contributions||[];g.contributions.push({id:uid(),amount,date:$('sgDate').value});await saveCollection('savings');$('modal').classList.add('hidden');renderSavings();await render();toast('Contribution saved')};
}

function renderSubscriptions(){
  $('subscriptionModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Subscriptions</h2><button id="addSubscription" class="btn-small">Add subscription</button></div><div id="subscriptionList"></div></div>`;
  const draw=()=>{$('subscriptionList').innerHTML=collections.subscriptions.length?collections.subscriptions.map(s=>`<div class="list-item"><div class="list-item-main">${logoHtml(s.photo,s.name)}<div class="row between"><div><strong>${esc(s.name)}</strong><br><small>${esc(s.provider||'')} · ${esc(s.frequency)} · ${esc(s.status||'active')}</small></div><strong>${money(s.amount)}</strong></div></div><small>Next: ${formatDate(s.nextPayment)}</small><div class="actions"><button class="btn-light btn-small" data-sub-confirm="${esc(s.id)}">Mark paid</button><button class="btn-red btn-small" data-sub-toggle="${esc(s.id)}">${s.status==='cancelled'?'Reactivate':'Cancel'}</button></div></div>`).join(''):emptyState({title:'No subscriptions',description:'Track renewal dates and confirmed subscription payments here.',actionLabel:'Add subscription',actionTab:'subscriptions',actionId:'addSubscription',icon:'chart'});
    document.querySelectorAll('[data-sub-confirm]').forEach(b=>b.onclick=()=>confirmSubscription(b.dataset.subConfirm));
    document.querySelectorAll('[data-sub-toggle]').forEach(b=>b.onclick=async()=>{const s=collections.subscriptions.find(x=>x.id===b.dataset.subToggle);s.status=s.status==='cancelled'?'active':'cancelled';await saveCollection('subscriptions');draw();await render();toast(s.status==='cancelled'?'Subscription cancelled':'Subscription reactivated')})};draw();
  $('addSubscription').onclick=()=>{openModal('New Subscription',`<label>Name</label><input id="msubName"><label>Provider</label><input id="msubProvider"><label>Logo / icon photo</label><input id="msubPhoto" type="file" accept="image/*"><img id="msubPhotoPreview" class="photo-preview hidden" alt="Subscription logo preview"><label>Amount</label><input id="msubAmount" type="number" step="0.01"><label>Frequency</label><select id="msubFrequency"><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option><option value="custom">Custom</option></select><label>Next payment</label><input id="msubNext" type="date" value="${today()}">`);
    let photo=null;$('msubPhoto').onchange=e=>{photo=e.target.files[0]||null;if(photo){$('msubPhotoPreview').src=URL.createObjectURL(photo);$('msubPhotoPreview').classList.remove('hidden')}else $('msubPhotoPreview').classList.add('hidden')};
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="msubSave">Save subscription</button></div>');
    $('msubSave').onclick=async()=>{const name=$('msubName').value.trim();if(!name)return toast('Name required.');collections.subscriptions.push({id:uid(),name,provider:$('msubProvider').value.trim(),photo,amount:Number($('msubAmount').value||0),frequency:$('msubFrequency').value,nextPayment:$('msubNext').value,status:'active',history:[]});await saveCollection('subscriptions');$('modal').classList.add('hidden');draw();await render();toast('Subscription saved')}
  };
}
async function confirmSubscription(id){
  const s=collections.subscriptions.find(x=>x.id===id);if(!s)return;
  openModal('Confirm Subscription Payment',`<label>Paid amount</label><input id="subAmount" type="number" step="0.01" value="${s.amount||''}"><label>Payment date</label><input id="subDate" type="date" value="${today()}">`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="subSave">Record payment</button></div>');
  $('subSave').onclick=async()=>{const amount=Number($('subAmount').value||0),date=$('subDate').value,rows=await allTransactions();if(!amount||!date)return toast('Enter valid payment details.');if(rows.some(r=>r.relatedId===id&&r.relatedType==='subscription'&&r.date===date&&r.amount===amount))return toast('This subscription payment was already recorded.');
    await putTransaction({type:'out',title:s.name+' subscription',amount,date,category:'Subscriptions',accountId:'cash',relatedId:id,relatedType:'subscription',createdAt:new Date().toISOString()});s.history=s.history||[];s.history.push({id:uid(),amount,date});await saveCollection('subscriptions');$('modal').classList.add('hidden');renderSubscriptions();await render();toast('Subscription payment recorded')};
}

function renderBNPL(){
  $('bnplModule').innerHTML=`<div class="card"><div class="cardhead"><h2>BNPL Purchases</h2><button id="addBNPL" class="btn-small">Add purchase</button></div><div id="bnplList"></div></div>`;
  const draw=()=>{$('bnplList').innerHTML=collections.bnpl.length?collections.bnpl.map(p=>{const remaining=p.instalments?.filter(i=>i.status!=='paid').length||0;return `<div class="list-item"><div class="list-item-main">${logoHtml(p.photo,p.provider||p.purchaseName)}<div class="row between"><div><strong>${esc(p.provider)} · ${esc(p.purchaseName)}</strong><br><small>${remaining} instalments remaining · ${esc(p.status||'active')}</small></div><strong>${money(p.outstanding)}</strong></div></div><div class="actions"><button class="btn-light btn-small" data-bnpl-pay="${esc(p.id)}">Record payment</button><button class="btn-red btn-small" data-bnpl-delete="${esc(p.id)}">Delete</button></div></div>`}).join(''):'<div class="empty">No BNPL purchases.</div>';
    document.querySelectorAll('[data-bnpl-pay]').forEach(b=>b.onclick=()=>bnplPayment(b.dataset.bnplPay));
    document.querySelectorAll('[data-bnpl-delete]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Delete this BNPL record?')){collections.bnpl=collections.bnpl.filter(p=>p.id!==b.dataset.bnplDelete);await saveCollection('bnpl');draw();await render();toast('BNPL record deleted')}})};draw();
  $('addBNPL').onclick=()=>{openModal('New BNPL Purchase',`<label>Provider</label><select id="mbProvider"><option>Atome</option><option>SPayLater</option><option>Grab PayLater</option><option>Custom</option></select><label>Purchase name</label><input id="mbName"><label>Logo / icon photo</label><input id="mbPhoto" type="file" accept="image/*"><img id="mbPhotoPreview" class="photo-preview hidden" alt="BNPL logo preview"><label>Purchase amount</label><input id="mbAmount" type="number" step="0.01"><label>Number of instalments</label><input id="mbCount" type="number" min="1" step="1" value="3"><label>First payment date</label><input id="mbFirst" type="date" value="${today()}"><label>Payment frequency</label><select id="mbFrequency"><option value="monthly">Monthly</option><option value="biweekly">Fortnightly</option><option value="weekly">Weekly</option></select>`);
    let photo=null;$('mbPhoto').onchange=e=>{photo=e.target.files[0]||null;if(photo){$('mbPhotoPreview').src=URL.createObjectURL(photo);$('mbPhotoPreview').classList.remove('hidden')}else $('mbPhotoPreview').classList.add('hidden')};
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="mbSave">Save purchase</button></div>');
    $('mbSave').onclick=async()=>{const name=$('mbName').value.trim(),amount=Number($('mbAmount').value||0),count=Math.max(1,parseInt($('mbCount').value||'1')),first=$('mbFirst').value;if(!name||amount<=0||!first)return toast('Enter valid BNPL details.');
      const instalments=[];const start=new Date(first+'T12:00:00');for(let i=0;i<count;i++){const d=new Date(start);if($('mbFrequency').value==='monthly')d.setMonth(d.getMonth()+i);else d.setDate(d.getDate()+($('mbFrequency').value==='weekly'?7:14)*i);instalments.push({id:uid(),date:dateValue(d),amount:Number((amount/count).toFixed(2)),status:'Upcoming'})}
      collections.bnpl.push({id:uid(),provider:$('mbProvider').value,purchaseName:name,photo,purchaseAmount:amount,outstanding:amount,instalmentAmount:Number((amount/count).toFixed(2)),count,frequency:$('mbFrequency').value,firstPayment:first,status:'active',instalments,history:[]});await saveCollection('bnpl');$('modal').classList.add('hidden');draw();await render();toast('BNPL purchase saved')};
  };
}
async function bnplPayment(id){
  const p=collections.bnpl.find(x=>x.id===id);if(!p)return;
  const next=p.instalments?.find(i=>i.status!=='paid');openModal('Record BNPL Payment',`<label>Payment amount</label><input id="bpAmount" type="number" step="0.01" value="${next?.amount||p.instalmentAmount||''}"><label>Payment date</label><input id="bpDate" type="date" value="${today()}"><label>Instalment status</label><select id="bpStatus"><option value="paid">Paid</option><option value="partial">Partial</option></select>`);
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="bpSave">Confirm payment</button></div>');
  $('bpSave').onclick=async()=>{const amount=Number($('bpAmount').value||0),date=$('bpDate').value;if(!amount||!date)return toast('Enter valid payment details.');
    const rows=await allTransactions();if(rows.some(r=>r.relatedId===id&&r.relatedType==='bnpl'&&r.date===date&&r.amount===amount))return toast('This BNPL payment was already recorded.');
    await putTransaction({type:'out',title:p.provider+' '+p.purchaseName+' instalment',amount,date,category:'BNPL',accountId:'cash',relatedId:id,relatedType:'bnpl',createdAt:new Date().toISOString()});
    p.outstanding=Math.max(0,Number(p.outstanding||0)-amount);p.history=p.history||[];p.history.push({id:uid(),amount,date,status:$('bpStatus').value});if($('bpStatus').value==='paid'&&next)next.status='paid';else if(next)next.status='partial';if(p.outstanding===0)p.status='settled';await saveCollection('bnpl');$('modal').classList.add('hidden');renderBNPL();await render();toast('BNPL payment recorded')};
}

async function renderSafeSpend(full=false,rows=null){
  rows=activeTransactions(rows||await allTransactions());
  const actual=collections.accounts.reduce((sum,a)=>{
    if(a.archived)return sum;let balance=Number(a.opening||0);
    rows.filter(r=>transactionAffectsAccount(r,a.id)).forEach(r=>{balance=applyAccountDelta(balance,r,a.id)});
    return sum+balance;
  },0);
  const future=[];
  collections.debts.forEach(d=>d.nextPayment>=today()&&future.push({label:d.name,amount:Number(d.monthlyInstalment||0)}));
  collections.subscriptions.filter(s=>s.status!=='cancelled').forEach(s=>s.nextPayment>=today()&&future.push({label:s.name,amount:Number(s.amount||0)}));
  collections.bnpl.forEach(p=>p.instalments?.forEach(i=>i.status!=='paid'&&i.date>=today()&&future.push({label:p.purchaseName,amount:Number(i.amount||0)})));
  collections.recurring.filter(r=>r.status!=='paused').forEach(r=>r.nextPayment>=today()&&future.push({label:r.name,amount:Number(r.amount||0)}));
  const commitments=future.reduce((n,x)=>n+x.amount,0);
  const nextIncome=collections.incomes.filter(i=>i.status!=='received'&&i.date>=today()).sort((a,b)=>a.date.localeCompare(b.date))[0];
  const days=nextIncome?Math.max(0,(new Date(nextIncome.date+'T00:00:00')-new Date(new Date().toISOString().slice(0,10)+'T00:00:00'))/86400000):30;
  const savings=collections.savings.reduce((n,g)=>n+Math.max(0,(g.target||0)-(g.saved||0))*0.1,0);
  const safe=Math.max(0,actual-commitments-savings);
  $('safeSpend').textContent=money(safe);
  if(full)$('safeModule').innerHTML=`<div class="cardhead"><h2>Safe-to-Spend</h2></div><div class="balance" style="color:var(--navy)">${money(safe)}</div><div class="stat-row"><span>Actual available balance</span><strong>${money(actual)}</strong></div><div class="stat-row"><span>Upcoming commitments</span><strong>${money(commitments)}</strong></div><div class="stat-row"><span>Suggested savings reserve</span><strong>${money(savings)}</strong></div><div class="stat-row"><span>Next payday</span><strong>${nextIncome?formatDate(nextIncome.date):'Not scheduled'} · ${Math.round(days)} days</strong></div><div class="stat-row"><span>Daily spending limit</span><strong>${money(days?safe/days:0)}</strong></div><div class="progress"><div class="bar" style="width:${actual?Math.min(100,commitments/actual*100):0}%"></div></div><p class="notice">${commitments>actual?'Projected balance may become negative. Review upcoming commitments.':'Future obligations are separate from actual scheduled income.'}</p>`;
}

async function renderNetWorth(full=false,rows=null){
  rows=activeTransactions(rows||await allTransactions());
  const accountAssets=collections.accounts.filter(a=>!a.archived).reduce((n,a)=>{
    let b=Number(a.opening||0);rows.filter(r=>transactionAffectsAccount(r,a.id)).forEach(r=>{b=applyAccountDelta(b,r,a.id)});return n+b;
  },0);
  const savings=collections.savings.reduce((n,g)=>n+Number(g.saved||0),0);
  const manualAssets=collections.assets.reduce((n,a)=>n+Number(a.value||0),0);
  const debtLiabilities=collections.debts.reduce((n,d)=>n+Number(d.outstanding||0),0)+collections.bnpl.reduce((n,p)=>n+Number(p.outstanding||0),0)+collections.liabilities.reduce((n,l)=>n+Number(l.outstanding||0),0);
  const net=accountAssets+savings+manualAssets-debtLiabilities;
  $('netWorth').textContent=money(net);
  if(full)$('networthModule').innerHTML=`<div class="card"><div class="cardhead"><h2>Net Worth</h2><button id="addAsset" class="btn-small">Add asset</button></div><div class="balance" style="color:var(--navy)">${money(net)}</div><div class="stat-row"><span>Accounts</span><strong>${money(accountAssets)}</strong></div><div class="stat-row"><span>Savings</span><strong>${money(savings)}</strong></div><div class="stat-row"><span>Manual assets</span><strong>${money(manualAssets)}</strong></div><div class="stat-row"><span>Liabilities</span><strong>${money(debtLiabilities)}</strong></div></div>`;
  if(full&&$('addAsset'))$('addAsset').onclick=()=>{openModal('New Asset',`<label>Asset name</label><input id="naName"><label>Type</label><select id="naType"><option>Cash</option><option>Investment</option><option>Vehicle</option><option>Property</option><option>Other</option></select><label>Current value</label><input id="naValue" type="number" step="0.01">`);
    $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="naSave">Save asset</button></div>');
    $('naSave').onclick=async()=>{const name=$('naName').value.trim();if(!name)return toast('Asset name required.');collections.assets.push({id:uid(),name,type:$('naType').value,value:Number($('naValue').value||0)});await saveCollection('assets');$('modal').classList.add('hidden');renderNetWorth(true);toast('Asset saved')}
  };
}

async function renderReports(){
  const rows=activeTransactions(await allTransactions()),month=$('reportMonth')?.value||monthNow();
  const cur=monthRows(rows,month),t=totals(cur);
  const categoriesOut={};cur.filter(r=>r.type==='out').forEach(r=>categoriesOut[r.category||'Other']=(categoriesOut[r.category||'Other']||0)+Number(r.amount||0));
  const colors=['#c5a356','#243650','#4d806a','#c4715e','#7c78a8','#6b94a5','#bc925a','#79828e'];
  const entries=Object.entries(categoriesOut).sort((a,b)=>b[1]-a[1]);
  let running=0;const stops=entries.map(([,value],i)=>{const start=running/Math.max(1,t.out)*100;running+=value;const end=running/Math.max(1,t.out)*100;return `${colors[i%colors.length]} ${start}% ${end}%`}).join(',');
  const breakdown=entries.length?`<div class="category-breakdown"><div class="donut-chart" role="img" aria-label="Expense categories breakdown" style="--donut:${stops}"><div><strong>${money(t.out)}</strong><small>Expenses</small></div></div><div class="category-legend">${entries.map(([category,value],i)=>`<div class="legend-row"><span><i style="--legend-color:${colors[i%colors.length]}"></i>${esc(category)}</span><strong>${money(value)} <small>${t.out?Math.round(value/t.out*100):0}%</small></strong></div>`).join('')}</div></div>`:emptyState({title:'No report data yet',description:'Add transactions to see your monthly category and cashflow breakdown.',actionLabel:'Add transaction',actionTab:'add',icon:'chart'});
  $('reportsModule').innerHTML=`<div class="card"><div class="cardhead"><div><h2>Financial Reports</h2><small class="muted">Built from your confirmed transactions</small></div><button id="printReport" class="btn-small">Export PDF</button></div><label>Month</label><input id="reportMonth" type="month" value="${esc(month)}"><div class="grid two report-metrics"><div class="metric"><small>Income</small><strong class="income">${money(t.inc)}</strong></div><div class="metric"><small>Expenses</small><strong class="expense">${money(t.out)}</strong></div></div><div class="stat-row"><span>Net cashflow</span><strong>${money(t.inc-t.out)}</strong></div></div><div class="card"><div class="cardhead"><div><h2>Cashflow trend</h2><small class="muted">Six-month income and expenses</small></div></div><div id="reportCashflowChart" class="chart-frame" role="img" aria-label="Six-month cashflow trend"></div></div><div class="card"><div class="cardhead"><div><h2>Spending by category</h2><small class="muted">${entries.length} active categories · ${money(t.out)} total</small></div></div>${breakdown}</div>`;
  renderCashflowChart(rows,'reportCashflowChart');
  $('reportMonth').onchange=renderReports;$('printReport').onclick=()=>window.print();
}

function renderSettings(){
  $('settingsModule').innerHTML=`<div class="card"><h2>Profile</h2><div class="row"><span id="settingsAvatar" class="avatar">${esc(initials(collections.profile.name))}</span><div class="grow"><label>Display name</label><input id="profileNameInput" value="${esc(collections.profile.name||'MyBelanja')}"></div></div><label>Profile picture</label><input id="profilePicture" type="file" accept="image/*"><div class="actions"><button id="profileSave" class="btn-small">Save profile</button><button id="profileRemove" class="btn-light btn-small">Remove picture</button></div></div>
  <div class="card"><div class="cardhead"><div><h2>Appearance</h2><small class="muted">Choose your preferred display</small></div></div><select id="themeSelect"><option value="system" ${appearance==='system'?'selected':''}>Use device setting</option><option value="light" ${appearance==='light'?'selected':''}>Light</option><option value="dark" ${appearance==='dark'?'selected':''}>Dark</option></select></div>
  <div class="card"><h2>Language / Bahasa</h2><div class="actions"><button id="setBM" class="btn-small">Bahasa Melayu</button><button id="setEN" class="${lang==='en'?'':'btn-light'} btn-small">English</button></div></div>
  <div class="card"><h2>Data & Backup</h2><p class="muted">All financial records, profile information and receipt images are stored locally on this device.</p><div class="actions"><button id="exportBackup" class="btn-small">Export backup</button><button id="importBackup" class="btn-light btn-small">Restore backup</button><input id="backupFile" type="file" accept="application/json,.json" class="hidden"></div><p class="notice" style="margin-top:12px">Restore validates the file, downloads a safety backup of current data, and requires confirmation before replacement.</p></div>
  <div class="card"><h2>Notifications</h2><label><input id="notifBudget" type="checkbox" ${collections.notificationPrefs.budget?'checked':''}> Budget and safe-to-spend alerts</label><label><input id="notifDebt" type="checkbox" ${collections.notificationPrefs.debt?'checked':''}> Debt and BNPL reminders</label><label><input id="notifPayday" type="checkbox" ${collections.notificationPrefs.payday?'checked':''}> Payday reminders</label><button id="notifSave" class="btn-small" style="margin-top:10px">Save preferences</button></div>
  <div class="card"><h2>About MyBelanja</h2><p><strong>MyBelanja</strong><br><small>Designed and developed by GOBROKE STUDIO.</small></p><p class="muted">BUILDING IDEAS. SPENDING WISELY.</p></div>`;
  if(collections.profile.picture instanceof Blob)$('settingsAvatar').innerHTML=$('avatar').innerHTML;
  $('profilePicture').onchange=async e=>{const f=e.target.files[0];if(!f)return;collections.profile.picture=f;await saveCollection('profile');applyProfile();$('settingsAvatar').innerHTML='<img src="'+URL.createObjectURL(f)+'" alt="Profile" style="width:42px;height:42px;border-radius:50%;object-fit:cover">';
  };
  $('profileSave').onclick=async()=>{collections.profile.name=$('profileNameInput').value.trim()||'MyBelanja';await saveCollection('profile');applyProfile();toast('Profile saved')};
  $('profileRemove').onclick=async()=>{collections.profile.picture=null;$('profilePicture').value='';await saveCollection('profile');applyProfile();renderSettings();toast('Profile picture removed')};
  $('setBM').onclick=()=>setLanguage('ms');$('setEN').onclick=()=>setLanguage('en');
  $('themeSelect').onchange=()=>{appearance=$('themeSelect').value;localStorage.setItem('myexpenses-theme',appearance);applyTheme();toast('Appearance updated')};
  $('notifSave').onclick=async()=>{collections.notificationPrefs={...collections.notificationPrefs,budget:$('notifBudget').checked,debt:$('notifDebt').checked,payday:$('notifPayday').checked};await saveCollection('notificationPrefs');toast('Notification preferences saved')};
  $('exportBackup').onclick=exportBackup;$('importBackup').onclick=()=>$('backupFile').click();$('backupFile').onchange=restoreBackup;
}
function initials(name){return String(name||'MB').split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()}
function logoHtml(photo,name){
  if(photo instanceof Blob)return `<span class="logo-icon"><img src="${URL.createObjectURL(photo)}" alt="${esc(name||'Logo')}"></span>`;
  return `<span class="logo-icon" aria-label="${esc(name||'Logo')}">${esc(initials(name||''))}</span>`;
}
function applyProfile(){
  const name=collections.profile?.name||'MyBelanja';const av=$('avatar');
  av.innerHTML='';
  if(collections.profile?.picture instanceof Blob){const img=document.createElement('img');img.src=URL.createObjectURL(collections.profile.picture);img.alt='Profile';img.style.cssText='width:42px;height:42px;border-radius:50%;object-fit:cover';av.appendChild(img)}else av.textContent=initials(name);
}
function applyTheme(){
  const dark=appearance==='dark'||(appearance==='system'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#101827':'#101827');
}
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>{if(appearance==='system')applyTheme()});

async function blobToData(blob){
  return await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob)});
}
function dataToBlob(value){
  if(typeof value!=='string'||!value.startsWith('data:'))return null;
  const [head,data]=value.split(',');
  const mime=(head.match(/:(.*?);/)||[])[1]||'application/octet-stream';
  const binary=atob(data);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return new Blob([bytes],{type:mime});
}
function downloadBlob(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}

async function exportBackup(){
  const transactions=await allTransactions();const encoded=[];
  for(const tx of transactions){const copy={...tx};if(tx.receipt)copy.receiptData=await blobToData(tx.receipt);delete copy.receipt;encoded.push(copy)}
  const collectionSnapshot={};
  for(const key of Object.keys(defaults)){
    if(key==='subscriptions'||key==='bnpl'){
      collectionSnapshot[key]=await Promise.all((collections[key]||[]).map(async item=>{
        const copy={...item};
        if(item.photo instanceof Blob){copy.photoData=await blobToData(item.photo);delete copy.photo}else delete copy.photo;
        return copy;
      }));
    }else collectionSnapshot[key]=collections[key];
  }
  for(const [key,value] of Object.entries(collectionSnapshot)){if(value instanceof Blob)collectionSnapshot[key]=await blobToData(value)}
  const profileCopy={...collections.profile};if(collections.profile.picture instanceof Blob)profileCopy.pictureData=await blobToData(collections.profile.picture);delete profileCopy.picture;
  collectionSnapshot.profile=profileCopy;
  const payload={app:'MyBelanja',version:2,previousApp:'MyExpenses',exportedAt:new Date().toISOString(),budget,language:lang,transactions:encoded,collections:collectionSnapshot,settings:{budget,language:lang}};
  downloadBlob(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),'mybelanja-backup-'+today()+'.json');toast('Backup exported');
}

async function restoreBackup(event){
  const file=event.target.files[0];event.target.value='';if(!file)return;
  try{
    const data=JSON.parse(await file.text());
    if(!['MyBelanja','MyExpenses'].includes(data.app)||!Array.isArray(data.transactions))throw new Error('Invalid MyBelanja backup file');
    if(!await askConfirm('Restore this backup and replace current records? A safety backup will be downloaded first.'))return;
    await exportBackup();
    clearPendingDeleteQueue();
    const txStore=db.transaction(TX_STORE,'readwrite').objectStore(TX_STORE);await new Promise((res,rej)=>{const r=txStore.clear();r.onsuccess=res;r.onerror=()=>rej(r.error)});
    for(const x of data.transactions){const copy={...x};delete copy.receiptData;if(x.receiptData)copy.receipt=dataToBlob(x.receiptData);await putTransaction(copy)}
    if(data.collections){
      for(const [key,value] of Object.entries(data.collections)){
        let restored=value;
        if(key==='profile'&&value.pictureData){restored={...value,picture:dataToBlob(value.pictureData)};delete restored.pictureData}
        if((key==='subscriptions'||key==='bnpl')&&Array.isArray(value)){
          restored=value.map(item=>{
            const copy={...item};
            if(item.photoData)copy.photo=dataToBlob(item.photoData);
            delete copy.photoData;
            return copy;
          });
        }
        collections[key]=restored;await saveCollection(key)
      }
    }
    budget=Number(data.budget||data.settings?.budget||collections.budgets?.[0]?.amount||2000);localStorage.setItem('myexpenses-budget',budget);
    lang=data.language||data.settings?.language||'ms';localStorage.setItem('myexpenses-language',lang);
    await loadCollections();await render();toast('Backup restored successfully');
  }catch(error){alert('Restore failed: '+error.message)}
}

$('ocrButton').onclick=()=>{openModal('Receipt Details','<p class="notice">Automatic OCR is not always available offline. Enter the details manually.</p><label>Merchant / description</label><input id="ocrTitle" value="'+esc($('title').value)+'"><label>Amount (RM)</label><input id="ocrAmount" type="number" step="0.01" value="'+esc($('amount').value)+'"><label>Date</label><input id="ocrDate" type="date" value="'+esc($('date').value)+'">');
  $('modalBody').insertAdjacentHTML('beforeend','<div class="actions"><button id="ocrApply">Apply details</button></div>');
  $('ocrApply').onclick=()=>{$('title').value=$('ocrTitle').value;$('amount').value=$('ocrAmount').value;$('date').value=$('ocrDate').value;$('modal').classList.add('hidden')}
};

async function setLanguage(next){
  if(next===lang)return;
  lang=next;localStorage.setItem('myexpenses-language',next);
  const keep=['category','account','toAccount'].map(id=>[id,$(id).value]);
  applyLanguage();applyProfile();renderDrawer();loadVersion();labelQuickActions();
  fillCategories();fillAccounts();keep.forEach(([id,v])=>{if(v)$(id).value=v});
  await render();
  if(currentRoute!=='home'&&currentRoute!=='add')show(currentRoute,currentJump,false);
  if(document.body.classList.contains('drawer-open'))markDrawer();
}
const en={
  totalBalance:'Total Balance',monthlyIncome:'Monthly Income',monthlyExpenses:'Monthly Expenses',budgetProgress:'Monthly Budget',manage:'Manage',quickAdd:'Quick Add',recentTransactions:'Recent Transactions',viewAll:'View all',safeToSpend:'Safe-to-Spend',netWorth:'Net Worth',upcoming:'Upcoming Payments',insights:'Financial Insights',savings:'Savings Overview',addTransaction:'Add Transaction',transactionType:'Transaction type',expense:'Expense',income:'Income',transfer:'Transfer',transactionName:'Transaction name',amount:'Amount (RM)',date:'Date',category:'Category',account:'Account',toAccount:'To account',receipt:'Receipt image (optional)',ocrManual:'Manual OCR / enter details',saveTransaction:'Save transaction',cancel:'Cancel',transactionHistory:'Transaction History',searchPlaceholder:'Search transactions or categories',all:'All',financeTools:'Finance Tools',home:'Home',history:'History',plan:'Plan',more:'More',calendar:'Calendar'
};
const ms={
  totalBalance:'Jumlah Baki',monthlyIncome:'Pendapatan Bulanan',monthlyExpenses:'Perbelanjaan Bulanan',cashflow:'Aliran Tunai',sixMonthView:'Pendapatan lawan perbelanjaan · 6 bulan lepas',income:'Pendapatan',expense:'Perbelanjaan',monthNet:'Bersih bulan ini',budgetProgress:'Bajet Bulanan',remainingBudget:'Baki bajet',manage:'Urus',quickAdd:'Tambah Pantas',recentTransactions:'Transaksi Terkini',monthActivity:'Aktiviti anda bulan ini',viewAll:'Lihat semua',safeToSpend:'Selamat Dibelanjakan',netWorth:'Nilai Bersih',upcoming:'Bayaran Akan Datang',calendar:'Kalendar',insights:'Analisis Kewangan',savings:'Ringkasan Simpanan',addTransaction:'Tambah Transaksi',transactionType:'Jenis transaksi',transfer:'Pindahan',transactionName:'Nama transaksi',amount:'Jumlah (RM)',date:'Tarikh',category:'Kategori',account:'Akaun',toAccount:'Ke akaun',receipt:'Gambar resit (pilihan)',ocrManual:'OCR manual / isi butiran',saveTransaction:'Simpan transaksi',cancel:'Batal',transactionHistory:'Sejarah Transaksi',searchPlaceholder:'Cari transaksi atau kategori',all:'Semua',home:'Utama',history:'Sejarah',plan:'Rancang',more:'Lagi'
};
function applyLanguage(){
  const isEn=lang==='en';
  document.documentElement.lang=lang;
  document.querySelectorAll('[data-i18n]').forEach(el=>{el.dataset.en??=el.textContent;el.textContent=isEn?el.dataset.en:ms[el.dataset.i18n]||el.dataset.en});
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el=>{el.dataset.enHint??=el.placeholder;el.placeholder=isEn?el.dataset.enHint:ms[el.dataset.i18nPlaceholder]||el.dataset.enHint});
  document.querySelectorAll('[data-lang]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.lang===lang));
  $('profileChip').setAttribute('aria-label',isEn?'Open or close menu':'Buka atau tutup menu');
  translate(document.body);
}

function scrollToCard(jump){
  if(jump)setTimeout(()=>[...document.querySelectorAll('#settingsModule h2')].find(h=>(h.firstChild?.en||h.textContent)===jump)?.closest('.card').scrollIntoView(),350);
}
function goTo(id,jump=''){show(id,jump);scrollToCard(jump)}

Object.assign(MENU_ICONS,{home:'M3 10l9-7 9 7v11H3z',list:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',plus:'M12 5v14M5 12h14'});
const DRAWER=[
  ['Main','Utama',[['home','Dashboard','Papan Pemuka','home'],['history','Transactions','Transaksi','list'],['budgets','Budget','Bajet','chart'],['templates','Quick Add Templates','Templat Pantas','repeat']]],
  ['Income & Expenses','Pendapatan & Perbelanjaan',[['salary','Salary & Payday Planner','Perancang Gaji','wallet'],['deductions','Salary Deduction Tracker','Potongan Gaji','card'],['recurring','Recurring Expenses','Perbelanjaan Berulang','repeat']]],
  ['Financial Planning','Perancangan Kewangan',[['savings','Savings Goals','Matlamat Simpanan','shield'],['bnpl','BNPL Tracker','Penjejak BNPL','card'],['subscriptions','Subscription Tracker','Penjejak Langganan','repeat'],['calendar','Financial Calendar','Kalendar Kewangan','cal'],['accounts','Accounts & Wallets','Akaun & Dompet','wallet'],['debt','Debt & Commitments','Hutang & Komitmen','card'],['safe','Safe-to-Spend','Selamat Dibelanjakan','shield'],['networth','Net Worth','Nilai Bersih','chart']]],
  ['Insights','Analisis',[['reports','Analytics & Reports','Analitik & Laporan','chart']]],
  ['App','Aplikasi',[['settings','Settings','Tetapan','gear'],['settings','Backup & Restore','Sandaran & Pemulihan','shield','Data & Backup'],['settings','About MyBelanja','Tentang MyBelanja','user','About MyBelanja']]]
];
let appVersion='';
function renderDrawer(){
  const en=lang==='en';
  $('drawerNav').innerHTML=DRAWER.map(([enName,msName,items])=>`<section><h2 class="d-group">${esc(en?enName:msName)}</h2>${items.map(([id,enTitle,msTitle,icon,jump])=>`<button type="button" class="d-item" data-route="${id}" data-jump="${esc(jump||'')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICONS[icon]}"/></svg>${esc(en?enTitle:msTitle)}</button>`).join('')}</section>`).join('');
  $('drawerNav').querySelectorAll('.d-item').forEach(x=>x.onclick=()=>{setDrawer(false);goTo(x.dataset.route,x.dataset.jump)});
  $('drawerEdit').textContent=en?'Edit Profile':'Edit Profil';
}
async function loadVersion(){
  try{appVersion=(await (await fetch('./manifest.webmanifest')).json()).version||''}catch{appVersion=''}
  $('drawerVersion').textContent='MyBelanja'+(appVersion?' • '+(lang==='en'?'Version ':'Versi ')+appVersion:'');
}
function markDrawer(){
  document.querySelectorAll('.d-item').forEach(b=>{
    if(b.dataset.route===currentRoute&&b.dataset.jump===currentJump)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
}
function setDrawer(open){
  if(open){
    const picture=collections.profile?.picture instanceof Blob;
    $('drawerAvatar').innerHTML=picture?$('avatar').innerHTML:`<svg viewBox="0 0 24 24"><path d="${MENU_ICONS.user}"/></svg>`;
    $('drawerName').textContent=collections.profile?.name||'MyBelanja';
    markDrawer();
    $('drawer').style.top=$('scrim').style.top=document.querySelector('.topbar').getBoundingClientRect().bottom+'px';
  }
  document.body.classList.toggle('drawer-open',open);
  $('drawer').inert=!open;$('main').inert=open;document.querySelector('.bottom-nav').inert=open;$('profileChip').setAttribute('aria-expanded',open);
  (open?$('drawerEdit'):$('profileChip')).focus({preventScroll:true});
}
$('profileChip').onclick=()=>setDrawer(!document.body.classList.contains('drawer-open'));
$('scrim').onclick=()=>setDrawer(false);
$('drawerEdit').onclick=()=>{setDrawer(false);goTo('settings','Profile')};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('drawer-open'))setDrawer(false)});
let swipeStart=null;
document.addEventListener('touchstart',e=>{const t=e.touches[0];swipeStart=e.touches.length===1?{x:t.clientX,y:t.clientY}:null},{passive:true});
document.addEventListener('touchend',e=>{
  if(!swipeStart)return;
  const t=e.changedTouches[0],dx=t.clientX-swipeStart.x,dy=t.clientY-swipeStart.y,x=swipeStart.x;swipeStart=null;
  if(Math.abs(dx)<60||Math.abs(dx)<Math.abs(dy)*1.8)return;
  const open=document.body.classList.contains('drawer-open');
  if(open&&dx<0)setDrawer(false);
},{passive:true});
$('scrim').addEventListener('touchmove',e=>e.preventDefault(),{passive:false});

function startEntry(type){
  if(editingId)resetForm();
  show('add');$('type').value=type;fillCategories();
}
let labelQuickActions=()=>{};
function setupQuickActions(){
  let quick;labelQuickActions=()=>{
  const en=lang==='en',icon=name=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENU_ICONS[name]}"/></svg>`;
  const item=(id,label,subtitle,name,onSelect)=>({id,label,subtitle,icon:icon(name),onSelect});
  const props={
    title:en?'Quick actions':'Tindakan Pantas',closeLabel:en?'Close':'Tutup',
    onOpenChange:open=>quick.update({open}),
    items:[
      item('expense',en?'Add expense':'Tambah perbelanjaan',en?'Record money spent':'Rekod wang dibelanjakan','card',()=>startEntry('out')),
      item('income',en?'Add income':'Tambah pendapatan',en?'Record money received':'Rekod wang diterima','wallet',()=>startEntry('in')),
      item('transfer',en?'Transfer':'Pindahan',en?'Move between accounts':'Antara akaun','repeat',()=>startEntry('transfer')),
      item('receipt',en?'Add receipt':'Tambah resit',en?'Attach a photo':'Lampirkan gambar','plus',()=>{startEntry('out');$('receipt').click()}),
      item('templates',en?'Quick templates':'Templat pantas',en?'Reuse a saved entry':'Guna entri tersimpan','list',()=>show('templates'))
    ]
  };
  if(quick)quick.update(props);else quick=createLiftDrawer(props);
  const add=document.querySelector('.nav-add');
  add.setAttribute('aria-label',props.title);add.onclick=()=>quick.update({open:true});
  };
  labelQuickActions();
}

async function start(){
  setSkeleton('recent',2);setSkeleton('cashflowChart',2);setSkeleton('list',3);
  await openDB();await loadCollections();await recoverPendingDeletes();
  applyTheme();
  $('date').value=today();$('monthFilter').value=monthNow();
  fillCategories();applyProfile();applyLanguage();watchLanguage();renderDrawer();loadVersion();setupQuickActions();
  const {tab='home',jump=''}=history.state||{};
  history.replaceState({tab,jump},'');
  if(tab!=='home'){show(tab,jump,false);scrollToCard(jump)}
  await render();
  $('splash').classList.add('done');$('app').setAttribute('aria-hidden','false');
  setTimeout(()=>{$('splash').remove();showPendingDeleteUndo()},600);
  if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
start().catch(error=>alert('Unable to open local storage: '+error.message));
