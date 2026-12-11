import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
export function createFieldMissionCursor({secret,env=process.env,clock=Date.now}){
 const getKey=()=>{
 assertQueueEnvironment(env);
 if(typeof secret!=='string'||!/^[a-f0-9]{64}$/i.test(secret))throw new QueueError(503,'MISSION_CURSOR_DISABLED');
 return Buffer.from(secret,'hex');
 };
 const aad=(actor,status)=>Buffer.from(JSON.stringify(['mission-cursor-v1',actor.uid,actor.role,status]));
 return {
 async encodeCursor({after,actor,status}){
 const key=getKey();
 if(!validKey(after)||!actor?.uid)throw new QueueError(400,'INVALID_CURSOR');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(aad(actor,status));
 const body=Buffer.concat([cipher.update(JSON.stringify({after,expiresAt:clock()+900000}),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');
 },
 async decodeCursor({cursor,actor,status}){
 const key=getKey();
 if(typeof cursor!=='string'||cursor.length>2048||!/^[A-Za-z0-9_-]+$/.test(cursor)||!actor?.uid)return null;
 try{
 const raw=Buffer.from(cursor,'base64url');
 if(raw.length<=28||raw.toString('base64url')!==cursor)return null;
 const decipher=createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));
 decipher.setAAD(aad(actor,status));decipher.setAuthTag(raw.subarray(12,28));
 const data=JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
 const now=clock();
 return validKey(data.after)&&Number.isSafeInteger(data.expiresAt)&&data.expiresAt>now&&data.expiresAt<=now+900000?data.after:null;
 }catch{return null;}
 }
 };
}
