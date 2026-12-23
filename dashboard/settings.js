import {fields,check,defaults} from './guard.js';

export function mount(root,api){
 const el=(tag,text='',parent=root)=>{
  const x=document.createElement(tag);x.textContent=text;parent.append(x);return x;
 };
 const button=(text,fn,parent=root)=>{
  const b=el('button',text,parent);b.type='button';b.className='btn btn-ghost btn-sm';b.onclick=fn;return b;
 };
 const group=(title,open=false)=>{
  const d=el('details');d.open=open;el('summary',title,d);return d;
 };
 el('h2','Pengaturan perangkat').className='card-title';
 const status=el('p'),readout=el('p'),summary=el('p');
 const gas=group('Gas · MQ-2',true),fire=group('Api · KY-026'),sound=group('Buzzer'),net=group('Pengiriman data');
 const inputs=fields.map(([name,min,max],i)=>{
  const label=el('label',name,i<4?gas:i<7?fire:i===13?net:sound);
  const input=el(i?'input':'select','',label);
  if(i){input.type='number';input.min=min;input.max=max;input.step=1;input.inputMode='numeric';}
  else {input.add(new Option('Relatif (+)','0'));input.add(new Option('Absolut','1'));}
  input.oninput=()=>{dirty=true;preview();};return input;
 });
 el('small','Relatif menambahkan margin ke baseline. Absolut memakai angka ADC langsung. Kalibrasi udara bersih tersedia di bagian Uji buzzer & kalibrasi.',gas);
 el('small','Nilai 4095 juga dapat muncul saat sensor lepas. Periksa sambungan jika nilainya tetap.',fire);
 el('small','Nada hanya berlaku pada buzzer pasif.',sound);
 const manual=el('input','',el('label','Baseline manual (ADC)',gas));
 manual.type='number';manual.min=30;manual.max=3944;
 const saveBase=button('Simpan baseline manual',async()=>{
   const value=manual.valueAsNumber;
   if(!manual.value||!manual.checkValidity()){note.textContent='Isi angka 30–3944.';return;}
   if(block||!confirm('Udara bersih dan tanpa LPG? Simpan baseline '+value+' ADC?'))return;
   await submit(()=>api('/api/command',{method:'POST',body:{cmd:'calibrate',manual:value}}));
 },gas);
 el('small','Harus dalam ±15 ADC dari rerata stabil 30 detik. Simpan terpisah dari perubahan ambang.',gas);
 const note=el('p');note.role='status';
 const row=el('div');row.className='guard-actions';
 const reload=button('Muat dari alat',()=>load(t.cfg),row);
 const reset=button('Pratinjau bawaan',()=>load(defaults,true),row);
 const apply=button('Terapkan',async()=>{
  const cfg=values();
  if(block||check(cfg,baseline)||!confirm(summary.textContent+'\nSimpan ke ESP32? Pastikan pengujian tanpa LPG.'))return;
  await submit(async()=>api('/api/command',{method:'POST',body:{cmd:'configure',cfg,previous,baseline}}));
 },row);
 apply.className='btn btn-primary btn-sm';
 const ota=group('Pembaruan firmware');
 const version=el('p','',ota);
 el('small','Pilih paket .lpg yang sudah ditandatangani. Gunakan daya stabil dan pengujian tanpa LPG. Perangkat akan restart dengan katup terkunci tertutup.',ota);
 const file=el('input','',ota);file.type='file';file.accept='.lpg';file.setAttribute('aria-label','Paket firmware');
 const update=button('Instal pembaruan',async()=>{
  const f=file.files[0];
  if(!f||!f.name.endsWith('.lpg')||f.size>3145728){note.textContent='Pilih paket .lpg hingga 3 MB.';return;}
  if(!confirm('Pasang '+f.name+' dan restart ESP32?'))return;
  await submit(async()=>{
   const r=await fetch('/api/firmware',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f});
   const result=await r.json();if(!r.ok)throw Error(result.error);return result;
  });
 },ota);
 let t,dirty=false,previous,baseline,block=true,busy=false,id,target;
 function values(){return inputs.map(x=>x.value===''?NaN:Number(x.value));}
 function load(cfg,edited=false){
  previous=t.cfg.slice();baseline=t.gasBaseline;
  inputs.forEach((input,i)=>input.value=cfg[i]);dirty=edited;note.textContent='';preview();
 }
 function preview(){
  const c=values(),err=check(c,baseline),limit=c[1]+(c[0]?0:baseline);
  summary.textContent=err||('Pratinjau · Gas > '+limit+' ADC, pulih ≤ '+(limit-c[2])+' selama '+c[3]/1000+' dtk. Api < '+c[4]+', pulih ≥ '+(c[4]+c[5])+' selama '+c[6]/1000+' dtk.');
  apply.disabled=block||!!err||!dirty||busy;
 }
 async function submit(fn){
  busy=true;apply.disabled=update.disabled=true;
  try{const r=await fn();id=r.command.id;target=r.build;note.textContent='Menunggu jawaban ESP32…';}
  catch(e){note.textContent=e.message;}finally{busy=false;}
 }
 return (state,operator)=>{
  t=state.telemetry;
  const present=!!t?.cfg;
  const reason=!state.device?.online?'Perangkat terputus':!present?'Perlu instalasi USB firmware 2.4':t.fault?'Sinyal gas bermasalah':t.bahaya?'Alarm aktif':t.pendingAlarm?'Akui alarm di Monitor':t.warmup?'Pemanasan':t.progress>0?'Pembaruan berlangsung':!t.stable?'Menunggu sinyal stabil 30 detik':!t.valveManual||!t.valveTutup?'Tutup katup secara manual sebelum mengubah pengaturan':!operator?'Hanya lihat':state.command?.pending?'Menunggu perangkat':'';
  block=!!reason||state.demo;
  status.textContent=reason||'Siap dikonfigurasi';
  readout.textContent=present?'Gas '+t.gas+' ADC · Tren '+t.filtered+' · Baseline '+t.gasBaseline+' · Alarm aktif di atas '+(t.gasBaseline+t.gasMargin):'';
  version.textContent='Firmware '+(t?.fw||'—')+(present?' · Build '+t.build+(t.progress>0?' · '+t.progress+'%':t.progress<0?' · Instalasi gagal':t.otaReady?' · OTA siap':' · OTA belum aktif'):'');
  saveBase.disabled=manual.disabled=block||busy||dirty;
  file.disabled=update.disabled=block||!t?.otaReady||busy;
  inputs.forEach(x=>x.disabled=!present||!operator);
  reset.disabled=reload.disabled=!present||!operator;
  if(!present){apply.disabled=true;summary.textContent='';return;}
  if(id&&state.command?.last?.id===id){
   const ok=state.command.last.ok;id=null;
   if(ok&&!target)load(t.cfg);
   note.textContent=!ok?'Perintah gagal. Periksa nilai alat.':target?'Periksa build '+target+' setelah restart.':'Tersimpan di ESP32.';
  }
  if(!dirty&&(!previous||String(previous)!==String(t.cfg)||baseline!==t.gasBaseline))load(t.cfg);
  preview();
 };
}
