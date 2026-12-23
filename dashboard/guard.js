// Wire order is shared with guard.h. Changing it requires a new protocol version.
export const fields = [
 ['Mode gas',0,1,0],['Ambang atau margin gas (ADC)',1,4094,150],
 ['Histeresis gas (ADC)',1,500,30],['Pemulihan gas (ms)',3000,60000,3000],
 ['Ambang api (ADC)',100,4000,1500],['Histeresis api (ADC)',1,500,150],
 ['Pemulihan api (ms)',1000,60000,1000],['Nada gas (Hz)',500,4000,2200],
 ['Bunyi gas (ms)',50,2000,80],['Jeda gas (ms)',30,1000,80],
 ['Nada api (Hz)',500,4000,3200],['Bunyi api (ms)',50,2000,650],
 ['Jeda api (ms)',30,1000,350],['Kirim data (ms)',750,2500,1000],
 ['Tes buzzer (ms)',500,5000,1500]
];
export const defaults=fields.map(f=>f[3]);

// Shared by the panel and the command queue. The ESP32 still checks readyGuard().
export function valveOpenBlock(t) {
  if (!t) return 'Menunggu data ESP32.';
  if (t.fault) return 'Sinyal sensor gas bermasalah. Periksa sensor.';
  if (t.bahaya || t.adaGas || t.adaApi) return 'Katup tidak bisa dibuka selama alarm gas atau api aktif.';
  if (t.pendingAlarm) return 'Periksa lokasi lalu akui alarm di Monitor.';
  if (t.progress > 0) return 'Tunggu pembaruan firmware selesai.';
  if (!t.gasEnabled) return 'Sensor gas tidak aktif.';
  if (t.warmup) return 'Tunggu pemanasan sensor gas selesai.';
  if (t.gas > t.gasBaseline + t.gasMargin || (t.flameEnabled && t.api < t.flameThreshold))
    return 'Pembacaan sensor melewati ambang. Periksa lokasi.';
  if (t.cfg && !t.stable) return 'Tunggu sinyal gas stabil selama 30 detik.';
  if (!t.valveTutup) return 'Perintah buka sudah aktif.';
  if (t.relayNyala) return 'Data relay tidak konsisten. Periksa perangkat.';
  return '';
}

export function check(c,b){
 if(!Array.isArray(c)||c.length!==fields.length)return 'Paket pengaturan tidak lengkap.';
 for(const [i,[label,min,max]] of fields.entries())
  if(!Number.isInteger(c[i])||c[i]<min||c[i]>max)return label+' harus '+min+'–'+max+'.';
 const limit=c[1]+(c[0]?0:b);
 if(!Number.isInteger(b)||b<30||limit>4094||limit-b<=c[2])return 'Batas gas harus melebihi baseline + histeresis dan maksimal 4094.';
 if(c[4]+c[5]>4094)return 'Batas pemulihan api terlalu tinggi.';
 return '';
}
