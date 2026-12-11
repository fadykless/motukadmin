import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
export function createFieldMissionAccess({db,requireStaff,env=process.env}){
 const validUid=uid=>typeof uid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(uid);
 const allowed=grant=>grant?.schema==='motuka.field-mission-access.v1'&&grant.fixtureOnly===true&&grant.enabled===true&&grant.read===true;
 return {
 async authenticate(request){
 assertQueueEnvironment(env);
 let staff;
 try{staff=await requireStaff(request,['admin','manager']);}
 catch(error){if([401,403].includes(error.status))throw new QueueError(error.status,'MISSION_ACCESS_DENIED');throw error;}
 if(!validUid(staff?.uid)||!['admin','manager'].includes(staff.role))throw new QueueError(403,'MISSION_ACCESS_DENIED');
 const grant=(await db.collection('motukaFieldMissionAccessV1').doc(staff.uid).get()).data();
 if(!allowed(grant)||grant.uid!==staff.uid)throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return {uid:staff.uid,role:staff.role};
 },
 async authorizeScope({actor,mission,tx}){
 assertQueueEnvironment(env);
 if(!validUid(actor?.uid)||!['admin','manager'].includes(actor.role)||!validKey(mission?.missionId))return false;
 const user=(await tx.get(db.collection('users').doc(actor.uid))).data();
 const grant=(await tx.get(db.collection('motukaFieldMissionAccessV1').doc(actor.uid))).data();
 if(!user||user.role!==actor.role||['disabled','blocked'].includes(user.status)||!allowed(grant)||grant.uid!==actor.uid)return false;
 return Array.isArray(grant.missionIds)&&grant.missionIds.length<=500&&grant.missionIds.includes(mission.missionId);
 }
 };
}
