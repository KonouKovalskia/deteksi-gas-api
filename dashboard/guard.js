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
export function check(c,b){
 if(!Array.isArray(c)||c.length!==fields.length)return 'Paket pengaturan tidak lengkap.';
 for(const [i,[label,min,max]] of fields.entries())
  if(!Number.isInteger(c[i])||c[i]<min||c[i]>max)return label+' harus '+min+'–'+max+'.';
 const limit=c[1]+(c[0]?0:b);
 if(!Number.isInteger(b)||b<30||limit>4094||limit-b<=c[2])return 'Batas gas harus melebihi baseline + histeresis dan maksimal 4094.';
 if(c[4]+c[5]>4094)return 'Batas pemulihan api terlalu tinggi.';
 return '';
}
