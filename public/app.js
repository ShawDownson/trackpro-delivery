const $ = id => document.getElementById(id);
const statuses = ["Order Created","Picked Up","In Transit","Out for Delivery","Delivered","Delivery Exception"];
$("year").textContent = new Date().getFullYear();

$("trackForm").addEventListener("submit", async e => {
  e.preventDefault();
  const code = $("trackCode").value.trim().toUpperCase();
  const box = $("trackingResult");
  box.innerHTML = '<p>Looking up your shipment…</p>';
  try {
    const r = await fetch("/api/track/" + encodeURIComponent(code));
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "Tracking lookup failed.");
    renderTracking(data.shipment);
  } catch (err) {
    box.innerHTML = `<div class="empty"><div class="bigicon">⌕</div><h2>We couldn't find that shipment</h2><p>${escapeHtml(err.message)}</p></div>`;
  }
});
function escapeHtml(v=""){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function date(v){if(!v)return "Not provided";const d=new Date(v);return isNaN(d)?"Not provided":d.toLocaleString();}
function renderTracking(s){
 const idx=statuses.indexOf(s.status);
 $("trackingResult").className="result";
 $("trackingResult").innerHTML=`<div class="track-head"><div><small>TRACKING NUMBER</small><h2>${escapeHtml(s.tracking_number)}</h2></div><span class="pill">${escapeHtml(s.status)}</span></div>
 <div class="track-grid"><div><h3>Shipment progress</h3><div class="timeline">${statuses.filter(x=>x!=="Delivery Exception").map((st,i)=>{const ev=s.events.find(e=>e.status===st);const done=idx>=0&&i<=idx;return `<div class="event ${done?"done":""}"><div class="dot">${done?"✓":i+1}</div><div><h4>${st}</h4><p>${ev?date(ev.created_at)+" · "+escapeHtml(ev.note||"Status updated"): "Awaiting update"}</p>${ev&&ev.location?`<p>Location: ${escapeHtml(ev.location)}</p>`:""}</div></div>`}).join("")}${s.status==="Delivery Exception"?`<p><b>Delivery exception:</b> ${escapeHtml(s.latest_note)}</p>`:""}</div></div>
 <aside class="details"><h3>Delivery details</h3>${detail("Customer",s.customer_name)}${detail("Courier",s.courier)}${detail("Estimated delivery",date(s.eta))}${detail("Delivery address",s.address)}${detail("Last updated",date(s.updated_at))}</aside></div>`;
}
function detail(k,v){return `<div class="detail"><span>${k}</span><strong>${escapeHtml(v||"Not provided")}</strong></div>`;}

$("adminOpen").onclick=()=>{$("adminModal").classList.add("open");checkAdmin();};
$("closeModal").onclick=()=>$("adminModal").classList.remove("open");
$("adminModal").addEventListener("click",e=>{if(e.target===$("adminModal"))$("adminModal").classList.remove("open")});
async function checkAdmin(){try{const r=await fetch("/api/admin/me");if(r.ok){$("loginPane").hidden=true;$("adminPane").hidden=false;loadShipments()}else{$("loginPane").hidden=false;$("adminPane").hidden=true}}catch{}}
$("loginForm").onsubmit=async e=>{e.preventDefault();$("loginMessage").textContent="Signing in…";try{const r=await fetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("adminEmail").value,password:$("adminPassword").value})});const d=await r.json();if(!r.ok)throw Error(d.error);$("loginPane").hidden=true;$("adminPane").hidden=false;$("loginMessage").textContent="";loadShipments()}catch(err){$("loginMessage").textContent=err.message}};
$("logout").onclick=async()=>{await fetch("/api/admin/logout",{method:"POST"});$("adminPane").hidden=true;$("loginPane").hidden=false};
$("createForm").onsubmit=async e=>{e.preventDefault();$("createMessage").textContent="Creating shipment…";const body={customer_name:$("cName").value,email:$("cEmail").value,phone:$("cPhone").value,whatsapp:$("cWhatsapp").value,courier:$("cCourier").value,eta:$("cEta").value||null,address:$("cAddress").value,latest_note:$("cNote").value,status:"Order Created"};try{const r=await fetch("/api/admin/shipments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);$("createMessage").textContent="Created: "+d.shipment.tracking_number+" — share this number with the customer."; $("createForm").reset();$("cCourier").value="TrackPro Express";loadShipments()}catch(err){$("createMessage").textContent=err.message}};
async function loadShipments(){const r=await fetch("/api/admin/shipments");if(!r.ok)return;const d=await r.json();$("shipmentList").innerHTML=d.shipments.length?d.shipments.map(s=>`<div class="shipment-card" data-id="${s.id}"><div class="shipment-card-head"><div><code>${escapeHtml(s.tracking_number)}</code><p>${escapeHtml(s.customer_name||"Customer")} · Updated ${date(s.updated_at)}</p></div><b>${escapeHtml(s.status)}</b></div><div class="edit-row"><select class="new-status">${statuses.map(st=>`<option ${st===s.status?"selected":""}>${st}</option>`).join("")}</select><input class="new-eta" type="datetime-local" aria-label="Estimated delivery"></div><input class="new-address" placeholder="Delivery address"><input class="new-note" placeholder="Update note / location"><button class="save-update">Save status update & notify</button><button class="danger delete-shipment">Delete</button></div>`).join(""):'<p class="muted">No shipments created yet.</p>';
 document.querySelectorAll(".save-update").forEach(b=>b.onclick=updateShipment);document.querySelectorAll(".delete-shipment").forEach(b=>b.onclick=deleteShipment);}
async function updateShipment(e){const card=e.target.closest(".shipment-card");const id=card.dataset.id;const body={status:card.querySelector(".new-status").value,eta:card.querySelector(".new-eta").value||null,address:card.querySelector(".new-address").value,latest_note:card.querySelector(".new-note").value,location:card.querySelector(".new-address").value};try{const r=await fetch("/api/admin/shipments/"+id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error);alert("Shipment updated. Notification channels sent: "+(d.notifications_sent.join(", ")||"none configured / no contact details"));loadShipments()}catch(err){alert(err.message)}}
async function deleteShipment(e){if(!confirm("Delete this shipment and its history?"))return;const id=e.target.closest(".shipment-card").dataset.id;const r=await fetch("/api/admin/shipments/"+id,{method:"DELETE"});if(r.ok)loadShipments();else alert("Could not delete shipment.");}
