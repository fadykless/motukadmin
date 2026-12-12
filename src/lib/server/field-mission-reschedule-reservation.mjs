import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {AGENT_SCHEDULES} from './field-agent-reservation.mjs';
import {FIELD_AGENTS,eligibleFieldAgent} from './field-agent-policy.mjs';
// Internal transactional helper. Caller must authorize Operations and validate proposal.
// The proposal ID is a temporary reservation identity, not a new field mission.
export async function prepareRescheduleReservation({db,tx,mission,proposal,agentKey,now,env=process.env}){
 assertQueueEnvironment(env);
 if(!validKey(agentKey)||!validKey(mission?.missionId)||!validKey(mission.assignedAgentKey)||!validKey(proposal?.proposalId)||proposal.proposalId===mission.missionId||proposal.fixtureOnly!==true||proposal.state!=='pending_review'||proposal.missionId!==mission.missionId||proposal.caseId!==mission.caseId||proposal.requestId!==mission.requestId||proposal.revision!==mission.visitRevision||mission.status!=='agent_accepted'||!Number.isSafeInteger(mission.assignmentVersion)||mission.assignmentVersion<1||!Number.isSafeInteger(mission.assignmentVersion+1)||!Number.isSafeInteger(now)||!Number.isSafeInteger(proposal.expiresAtMs)||proposal.expiresAtMs<=now)throw new QueueError(409,'RESCHEDULE_CHANGED');
 const startsAtMs=proposal.slot?.startsAtMs,end=startsAtMs+3600000;
 if(!Number.isSafeInteger(startsAtMs)||startsAtMs<=now||!Number.isSafeInteger(end))throw new QueueError(400,'INVALID_RESERVATION');
 const get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const agent=await get(FIELD_AGENTS,agentKey);
 if(typeof agent?.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(agent.uid))throw new QueueError(409,'AGENT_UNAVAILABLE');
 const user=await get('users',agent.uid);
 if(!eligibleFieldAgent({agent,agentKey,user,city:proposal.slot.city,startsAtMs,now})||agent.availableUntilMs<end)throw new QueueError(409,'AGENT_UNAVAILABLE');
 const ref=db.collection(AGENT_SCHEDULES).doc(agentKey),old=(await tx.get(ref)).data();
 const original=agentKey===mission.assignedAgentKey?old:await get(AGENT_SCHEDULES,mission.assignedAgentKey);
 const valid=(s,k)=>s?.schema==='motuka.field-agent-schedule.v1'&&s.agentKey===k&&Array.isArray(s.slots)&&s.slots.length<=500&&s.slots.every(x=>validKey(x?.missionId)&&Number.isSafeInteger(x.assignmentVersion)&&x.assignmentVersion>=1&&Number.isSafeInteger(x.startsAtMs)&&Number.isSafeInteger(x.endsAtMs)&&x.endsAtMs>x.startsAtMs);
 if(!valid(original,mission.assignedAgentKey)||(old&&!valid(old,agentKey)))throw new QueueError(409,'INVALID_AGENT_SCHEDULE');
 const initial=original.slots.filter(x=>x.missionId===mission.missionId);
 if(initial.length!==1||initial[0].assignmentVersion!==mission.assignmentVersion||initial[0].startsAtMs<=now)throw new QueueError(409,'MISSION_RESERVATION_CONFLICT');
 const slots=old?.slots||[],version=mission.assignmentVersion+1;
 if(slots.some(x=>x.missionId===proposal.proposalId))throw new QueueError(409,'RESCHEDULE_RESERVATION_CONFLICT');
 const active=slots.filter(x=>x.endsAtMs>now);
 if(active.some(x=>x.startsAtMs<end&&startsAtMs<x.endsAtMs))throw new QueueError(409,'AGENT_SLOT_CONFLICT');
 if(active.length>=500)throw new QueueError(409,'AGENT_SCHEDULE_FULL');
 const next={schema:'motuka.field-agent-schedule.v1',agentKey,slots:[...active,{missionId:proposal.proposalId,assignmentVersion:version,startsAtMs,endsAtMs:end}],updatedAtMs:now};
 return {agentKey,reservationId:proposal.proposalId,assignmentVersion:version,startsAtMs,endsAtMs:end,persist:()=>tx.set(ref,next)};
}
