import {verify,createHash} from 'node:crypto';
import {fail} from './errors.js';
// LPG1 | monotonic build (BE) | SHA-256 | P-256 P1363 signature | ESP app
export function inspect(buf,pem){
 if(!pem)fail(409,'Kunci publik OTA belum dipasang di server.');
 if(buf.length<105||buf.toString('ascii',0,4)!=='LPG1'||buf[104]!==0xe9||
 !createHash('sha256').update(buf.subarray(104)).digest().equals(buf.subarray(8,40))||
 !verify('sha256',buf.subarray(0,40),{key:pem.replaceAll('\\n','\n'),dsaEncoding:'ieee-p1363'},buf.subarray(40,104)))
 fail(400,'Paket atau tanda tangan firmware tidak valid.');
 return buf.readUInt32BE(4);
}
