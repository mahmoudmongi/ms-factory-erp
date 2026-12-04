  const qty=Number(quantity);
  if(mode==="oneStep"){
   const received=Number(oneStepDraft.quantity),accepted=Number(oneStepDraft.accepted),rejected=Number(oneStepDraft.rejected),price=Number(oneStepDraft.price),discount=Number(oneStepDraft.discount);
   if(!oneStepDraft.party_id||!oneStepDraft.warehouse_id||!oneStepDraft.product_id||!Number.isFinite(received)||received<=0||accepted<0||rejected<0||accepted+rejected!==received||price<0||discount<0||discount>received*price){setError(t.required);return;}
   setSaving(true);setError("");setNotice("");
   try{
    const scope=await getErpScope();
    const number="PI-"+new Date().toISOString().slice(0,10).replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
    const {error}=await supabase.rpc("create_purchase_invoice_one_step",{p_organization_id:scope.organizationId,p_branch_id:scope.branchId,p_party_id:oneStepDraft.party_id,p_warehouse_id:oneStepDraft.warehouse_id,p_invoice_number:number,p_invoice_date:new Date().toISOString().slice(0,10),p_currency_code:"EGP",p_exchange_rate:1,p_lines:[{product_id:oneStepDraft.product_id,quantity:received,unit_price:price,discount_amount:discount,received_quantity:received,accepted_quantity:accepted,rejected_quantity:rejected}] as Json});
    if(error)throw error;setShow(false);setNotice(t.oneStepPosted);setMode("receipt");await load();
   }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
   return;
  }
  if(!selectedLine||!Number.isFinite(qty)||qty<=0||qty>selectedLine.remaining){setError(t.required);return;}
  setSaving(true);setError("");setNotice("");
  try{
   const number="PI-"+new Date().toISOString().slice(0,10).replaceAll("-","")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
   const {error}=await supabase.rpc("create_purchase_invoice_draft",{p_purchase_order_id:selectedLine.order,p_invoice_number:number,p_invoice_date:new Date().toISOString().slice(0,10),p_allocations:[{receipt_line_id:selected,quantity:qty}] as Json});
   if(error)throw error;setShow(false);setNotice(t.saved);setSelected("");setQuantity("1");await load();
  }catch(e){setError(getDatabaseError(e,language));}finally{setSaving(false);}
 }
 async function post(id:string){
  if(!supabase)return;setPosting(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("post_purchase_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.postedMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setPosting("");}
 }
 async function cancel(id:string){
  if(!supabase)return;setCancelling(id);setError("");setNotice("");
  try{const {error}=await supabase.rpc("cancel_purchase_invoice",{p_invoice_id:id});if(error)throw error;setNotice(t.cancelledMsg);await load();}
  catch(e){setError(getDatabaseError(e,language));}finally{setCancelling("");}
 }
 return <section>
  <div className="module-toolbar"><div><h2>{t.title}</h2><p>{t.subtitle}</p></div><div className="catalog-actions"><button className="catalog-button" onClick={()=>void load()}><RefreshCw size={15}/>{t.refresh}</button><button className="catalog-button primary" onClick={()=>{setError("");setNotice("");setShow(true);}} disabled={!receiptOptions.length&&(!parties.some(p=>p.party_kind==="supplier"||p.party_kind==="both")||!warehouses.length)}><Plus size={15}/>{t.new}</button></div></div>
  {notice&&<div className="auth-message success">{notice}</div>}{error&&<div className="auth-message error" role="alert">{error}</div>}
  <div className="panel catalog-table-panel"><div className="table-wrap"><table><thead><tr><th>{t.number}</th><th>{t.date}</th><th>{t.supplier}</th><th>{t.order}</th><th>{t.total}</th><th>{t.status}</th><th>{t.journal}</th><th>{t.actions}</th></tr></thead><tbody>{invoices.map(i=><tr key={i.id}><td className="document-number">{i.document_number}</td><td>{i.document_date}</td><td>{partyName(i.party_id)}</td><td>{metaByInvoice.get(i.id)?.purchase_order_id.slice(0,8)||"—"}</td><td>{invoiceTotal(i.id).toLocaleString(ar?"ar-EG":"en-US",{maximumFractionDigits:2})}</td><td><span className={"status "+(i.status==="posted"?"status-completed":"status-open")}>{i.status==="posted"?t.posted:i.status==="cancelled"?t.cancelled:t.draft}</span></td><td>{metaByInvoice.get(i.id)?.journal_id?.slice(0,8)||"—"}</td><td>{i.status==="draft"?<div className="catalog-actions"><button className="catalog-button primary" disabled={posting===i.id||cancelling===i.id} onClick={()=>void post(i.id)}><CheckCircle2 size={14}/>{posting===i.id?t.posting:t.post}</button><button className="catalog-button" disabled={posting===i.id||cancelling===i.id} onClick={()=>void cancel(i.id)}><XCircle size={14}/>{cancelling===i.id?t.cancelling:t.cancel}</button></div>:"—"}</td></tr>)}</tbody></table>{loading&&<div className="empty-state">{t.loading}</div>}{!loading&&!invoices.length&&<div className="empty-state">{t.empty}</div>}</div></div>
  {setupMissing&&<div className="notice"><span className="notice-dot"/>{t.setup}</div>}
  <div className="notice"><span className="notice-dot"/>{t.variance}</div>
  {show&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShow(false);}}><div className="catalog-modal" role="dialog" aria-modal="true"><div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><h2><ReceiptText size={18} style={{verticalAlign:"middle",marginInlineEnd:8}}/>{t.new}</h2><button type="button" className="catalog-button" onClick={()=>setShow(false)}>×</button></div><form onSubmit={create}>
  <div className="inventory-tabs"><button type="button" className={mode==="receipt"?"selected":""} onClick={()=>setMode("receipt")}>{t.existingMode}</button><button type="button" className={mode==="oneStep"?"selected":""} onClick={()=>setMode("oneStep")}>{t.oneStepMode}</button></div>
  {mode==="oneStep"?<div className="catalog-form">
   <label>{t.supplier}<select value={oneStepDraft.party_id} onChange={e=>setOneStepDraft(v=>({...v,party_id:e.target.value}))} required><option value="">—</option>{parties.filter(p=>p.party_kind==="supplier"||p.party_kind==="both").map(p=><option key={p.id} value={p.id}>{p.party_code} · {ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label>
   <label>{t.warehouse}<select value={oneStepDraft.warehouse_id} onChange={e=>setOneStepDraft(v=>({...v,warehouse_id:e.target.value}))} required><option value="">—</option>{warehouses.map(w=><option key={w.id} value={w.id}>{w.code} · {ar?w.name_ar:(w.name_en||w.name_ar)}</option>)}</select></label>
   <label className="full">{t.product}<select value={oneStepDraft.product_id} onChange={e=>setOneStepDraft(v=>({...v,product_id:e.target.value}))} required><option value="">—</option>{products.map(p=><option key={p.id} value={p.id}>{p.sku} · {ar?p.name_ar:(p.name_en||p.name_ar)}</option>)}</select></label>
   <label>{t.received}<input type="number" min="0.0001" step="0.0001" value={oneStepDraft.quantity} onChange={e=>setOneStepDraft(v=>({...v,quantity:e.target.value,accepted:e.target.value,rejected:"0"}))} required/></label>
   <label>{t.accepted}<input type="number" min="0" step="0.0001" value={oneStepDraft.accepted} onChange={e=>setOneStepDraft(v=>({...v,accepted:e.target.value,rejected:String(Math.max(0,Number(v.quantity)-Number(e.target.value)))}))} required/></label>
   <label>{t.rejected}<input type="number" min="0" step="0.0001" value={oneStepDraft.rejected} onChange={e=>setOneStepDraft(v=>({...v,rejected:e.target.value}))}/></label>
   <label>{t.price}<input type="number" min="0" step="0.01" value={oneStepDraft.price} onChange={e=>setOneStepDraft(v=>({...v,price:e.target.value}))} required/></label>
   <label>{t.discount}<input type="number" min="0" step="0.01" value={oneStepDraft.discount} onChange={e=>setOneStepDraft(v=>({...v,discount:e.target.value}))}/></label>
  </div>:<div className="catalog-form"><label className="full">{t.receipt}<select value={selected} onChange={e=>setSelected(e.target.value)} required><option value="">{t.choose}</option>{receiptOptions.map(x=><option key={x.id} value={x.id}>{x.receipt} · {x.item} · {x.remaining}</option>)}</select></label><label>{t.qty}<input type="number" min="0.0001" max={selectedLine?.remaining} step="0.0001" value={quantity} onChange={e=>setQuantity(e.target.value)} required/></label><label>{t.remaining}<input readOnly value={selectedLine?.remaining??"—"}/></label></div>{!receiptOptions.length&&<div className="auth-message error">{t.noReceipts}</div>}</div>}<div className="catalog-form-actions"><button type="button" className="catalog-button" onClick={()=>setShow(false)}>{t.cancel}</button><button type="submit" className="catalog-button primary" disabled={saving||(mode==="receipt"?!selectedLine:(!oneStepDraft.party_id||!oneStepDraft.product_id||!oneStepDraft.warehouse_id))}>{saving?"…":t.create}</button></div></form></div></div>}
 </section>;
}
