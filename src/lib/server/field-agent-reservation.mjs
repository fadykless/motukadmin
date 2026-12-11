import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
export const AGENT_SCHEDULES='motukaFieldAgentSchedulesV1';
// Provisional 60-minute appointment window; product approval required.
// All assignment and release writers must use this same per-agent document.
export async function prepareAgentReservation({db,tx,agentKey,missionId,assignmentVersion,startsAtMs,now,env=process.env}){
 assertQueueEnvironment(env);
 if(!validKey(agentKey)||!validKey(missionId)||!Number.isSafeInteger(assignmentVersion)||assignmentVersion<1||!Number.isSafeInteger(now)||!Number.isSafeInteger(startsAtMs)||startsAtMs<=now||!Number.isSafeInteger(startsAtMs+3600000))throw new QueueError(400,'INVALID_RESERVATION');
 const ref=db.collection(AGENT_SCHEDULES).doc(agentKey);
 const old=(await tx.get(ref)).data();
 if(old&&(old.schema!=='motuka.field-agent-schedule.v1'||old.agentKey!==agentKey||!Array.isArray(old.slots)||old.slots.length>500))throw new QueueError(409,'INVALID_AGENT_SCHEDULE');
 const slots=old?.slots||[];
 if(slots.some(s=>!validKey(s?.missionId)||!Number.isSafeInteger(s.assignmentVersion)||s.assignmentVersion<1||!Number.isSafeInteger(s.startsAtMs)||!Number.isSafeInteger(s.endsAtMs)||s.endsAtMs<=s.startsAtMs))throw new QueueError(409,'INVALID_AGENT_SCHEDULE');
 const end=startsAtMs+3600000;
 const existing=slots.filter(s=>s.missionId===missionId);
 if(existing.length){
 if(existing.length===1&&existing[0].assignmentVersion===assignmentVersion&&existing[0].startsAtMs===startsAtMs&&existing[0].endsAtMs===end)return {persist:()=>false};
 throw new QueueError(409,'MISSION_RESERVATION_CONFLICT');
 }
 const active=slots.filter(s=>s.endsAtMs>now);
 if(active.some(s=>s.startsAtMs<end&&startsAtMs<s.endsAtMs))throw new QueueError(409,'AGENT_SLOT_CONFLICT');
 if(active.length>=500)throw new QueueError(409,'AGENT_SCHEDULE_FULL');
 const next={schema:'motuka.field-agent-schedule.v1',agentKey,slots:[...active,{missionId,assignmentVersion,startsAtMs,endsAtMs:end}],updatedAtMs:now};
 return {persist:()=>{tx.set(ref,next);return true;}};
}

export async function prepareAgentRelease({db,tx,agentKey,missionId,assignmentVersion,now,env=process.env}){
 assertQueueEnvironment(env);
 if(!validKey(agentKey)||!validKey(missionId)||!Number.isSafeInteger(assignmentVersion)||assignmentVersion<1||!Number.isSafeInteger(now)||now<=0)throw new QueueError(400,'INVALID_RELEASE');
 const ref=db.collection(AGENT_SCHEDULES).doc(agentKey);
 const old=(await tx.get(ref)).data();
 if(!old)return {persist:()=>false};
 if(old.schema!=='motuka.field-agent-schedule.v1'||old.agentKey!==agentKey||!Array.isArray(old.slots)||old.slots.length>500||old.slots.some(s=>!validKey(s?.missionId)||!Number.isSafeInteger(s.assignmentVersion)||s.assignmentVersion<1||!Number.isSafeInteger(s.startsAtMs)||!Number.isSafeInteger(s.endsAtMs)||s.endsAtMs<=s.startsAtMs))throw new QueueError(409,'INVALID_AGENT_SCHEDULE');
 const matches=old.slots.filter(s=>s.missionId===missionId);
 if(!matches.length)return {persist:()=>false};
 if(matches.length!==1||matches[0].assignmentVersion!==assignmentVersion)throw new QueueError(409,'STALE_AGENT_RELEASE');
 const next={...old,slots:old.slots.filter(s=>s.missionId!==missionId),updatedAtMs:now};
 return {persist:()=>{tx.set(ref,next);return true;}};
}
