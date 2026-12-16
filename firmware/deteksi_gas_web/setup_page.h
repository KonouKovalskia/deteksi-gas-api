const char HALAMAN_SETUP[] PROGMEM = R"HTML(<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LPG Guard Â· Atur Wi-Fi</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#f3f5f4;background:radial-gradient(90% 55% at 0% 0%,#8deab455,transparent 70%),radial-gradient(70% 55% at 100% 100%,#0065ff66,transparent 70%),#141719;padding:22px 14px 40px}
.wrap{max-width:460px;margin:0 auto}.brand{display:flex;align-items:center;gap:10px;justify-content:center;margin:8px 0 16px;font-weight:800;letter-spacing:.04em}
.mark{width:42px;height:42px;border-radius:50%;background:linear-gradient(145deg,#8deab4,#0065ff);display:grid;place-items:center;color:#0b1418;font-size:20px}
h1{font-size:28px;line-height:1.1;text-align:center;margin:0 0 8px}p.lead{text-align:center;color:#c9d2cf;margin:0 0 18px;font-size:14px;line-height:1.5}
.card{background:#202427;border:1px solid #ffffff1a;border-radius:28px;padding:18px;box-shadow:0 20px 50px #0005;margin-bottom:14px}
label{display:block;font-size:12.5px;font-weight:700;color:#c9d2cf;margin:0 0 6px}
input{width:100%;border:0;border-radius:999px;background:#fff;color:#111518;font-size:15px;padding:14px 18px;outline:none;margin-bottom:12px}
input:focus{box-shadow:0 0 0 3px #8deab488}
.btn{width:100%;border:0;border-radius:999px;background:#8deab4;color:#0b1418;font-size:15px;font-weight:800;padding:14px 18px;cursor:pointer}
.btn.blue{background:#0065ff;color:#fff;margin-bottom:12px}.btn:active{transform:scale(.99)}
.nets{display:grid;gap:8px;margin-bottom:12px;max-height:240px;overflow:auto}
.net{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;border:1px solid #ffffff1a;background:#ffffff0a;color:#f3f5f4;border-radius:16px;padding:12px 14px;font-size:14px;font-weight:650;text-align:left;cursor:pointer}
.net small{color:#9ba5a9;font-weight:500}.net.on{border-color:#8deab4;background:#8deab424}
.hint{font-size:12px;color:#9ba5a9;line-height:1.5;margin:-4px 0 12px}
.section{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9ba5a9;margin:2px 0 8px;font-weight:700}
.badge{display:inline-block;background:#ffcb5224;color:#ffcb52;border:1px solid #ffcb5240;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;margin-bottom:12px}
.center{text-align:center}.big{font-size:44px;margin:6px 0 2px}
</style></head><body><div class="wrap">
<div class="brand"><span class="mark">&#128293;</span> LPG GUARD</div>
<h1>Atur Wi-Fi ESP32</h1>
<p class="lead">Pilih jaringan Wi-Fi rumah, masukkan sandi, lalu simpan. ESP32 akan menyambung sendiri tanpa perlu laptop.</p>
<div class="card">
<div class="section">Jaringan Wi-Fi</div>
<button type="button" class="btn blue" onclick="scan()">Pindai Wi-Fi sekitar</button>
<div class="nets" id="nets"><p class="hint">Tekan tombol di atas untuk melihat daftar Wi-Fi.</p></div>
<label for="ssid">Nama Wi-Fi (2,4 GHz)</label>
<input id="ssid" name="ssid" form="form" value="{{SSID}}" placeholder="Nama Wi-Fi" maxlength="32" required autocomplete="off">
<label for="pass">Sandi Wi-Fi</label>
<input id="pass" name="pass" type="password" form="form" placeholder="Kosongkan jika Wi-Fi tanpa sandi" maxlength="64" autocomplete="off">
</div>
<div class="card">
<div class="section">Koneksi ke server</div>
<label for="server">Alamat server</label>
<input id="server" name="server" form="form" value="{{SERVER}}" placeholder="https://lpg-guard.onrender.com" maxlength="120" autocomplete="off">
<label for="kunci">Kunci alat (KUNCI_ALAT)</label>
<input id="kunci" name="kunci" form="form" placeholder="Tempel KUNCI_ALAT dari Render" maxlength="90" autocomplete="off">
<p class="hint">{{KEYNOTE}}</p>
<form id="form" method="POST" action="/save"><button class="btn" type="submit">Simpan &amp; sambungkan</button></form>
</div>
<p class="hint center">Hotspot ini hanya aktif saat pengaturan. Setelah tersimpan, ESP32 restart otomatis.</p>
</div>
<script>
const nets=document.getElementById('nets');
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
async function scan(){nets.innerHTML='<p class="hint">Memindai Wi-Fi sekitar...</p>';try{const r=await fetch('/scan');const data=await r.json();if(!data.length){nets.innerHTML='<p class="hint">Tidak ada Wi-Fi terdeteksi. Isi nama Wi-Fi manual di bawah.</p>';return;}nets.innerHTML=data.map(n=>'<button type="button" class="net" data-s="'+encodeURIComponent(n.s)+'"><span>'+esc(n.s)+'</span><small>'+n.r+' dBm &middot; '+(n.e?'terkunci':'terbuka')+'</small></button>').join('');}catch(e){nets.innerHTML='<p class="hint">Gagal memindai. Coba lagi.</p>';}}
nets.addEventListener('click',e=>{const b=e.target.closest('.net');if(!b)return;document.getElementById('ssid').value=decodeURIComponent(b.dataset.s);document.querySelectorAll('.net').forEach(x=>x.classList.toggle('on',x===b));document.getElementById('pass').focus();});
</script></body></html>)HTML";
