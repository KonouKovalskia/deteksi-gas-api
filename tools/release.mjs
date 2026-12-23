import {createHash,createPublicKey,generateKeyPairSync,sign} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {inspect} from '../backend/src/update.js';
const folder=join(homedir(),'.lpg-guard');
const secret=join(folder,'signing.pem');
const header='firmware/deteksi_gas_web/release.h';
const [cmd,version,input]=process.argv.slice(2);
const build=Number(version);
if(!Number.isSafeInteger(build)||build<2400||build>2147483647)throw Error('Build harus bilangan bulat 2400–2147483647');
if(cmd==='init'&&!existsSync(secret)){
 mkdirSync(folder,{recursive:true,mode:0o700});
 const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 writeFileSync(secret,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});
}
const privateKey=readFileSync(secret);
const pub=createPublicKey(privateKey);
const pem=pub.export({format:'pem',type:'spki'});
const jwk=pub.export({format:'jwk'});
const point=Buffer.concat([Buffer.from([4]),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]);
const source='#pragma once\n#define GUARD_BUILD '+build+'\nstatic const uint8_t GUARD_KEY[65]={'+[...point].join(',')+'};\n';
if(cmd==='init'){
 writeFileSync(header,source);writeFileSync('ota-public.pem',pem);
 console.log('Gunakan isi ota-public.pem di Render sebagai OTA_PUBLIC_KEY. Simpan cadangan kunci privat secara terpisah.');
}else if(cmd==='sign'){
 if(readFileSync(header,'utf8').replace(/\r\n/g,'\n')!==source)throw Error('Versi atau kunci berbeda. Jalankan init dan kompilasi ulang.');
 const image=readFileSync(input);
 if(image.length>0x140000||image[0]!==233||!image.includes(point)||!image.includes(Buffer.from('GUARD-BUILD-'+build+'\0')))throw Error('Gunakan .ino.bin hasil build dan kunci ini.');
 const h=Buffer.alloc(40);h.write('LPG1');h.writeUInt32BE(build,4);
 createHash('sha256').update(image).digest().copy(h,8);
 const packet=Buffer.concat([h,sign('sha256',h,{key:privateKey,dsaEncoding:'ieee-p1363'}),image]);
 inspect(packet,pem);writeFileSync('guard-'+build+'.lpg',packet);
}else throw Error('Gunakan init atau sign');
