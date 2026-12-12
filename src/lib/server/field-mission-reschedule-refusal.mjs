import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
export function createFieldMissionRescheduleRefusal({db,authorizeScope,env=process.env,clock=Date.now}){
 return async function refuse({actor,missionId,proposalId,expectedVersion,expectedAssignmentVersion}){
 assertQueueEnvironment(env);
 if(!validKey(missionId)||!validKey(proposalId)||!Number.isSafeInteger(expectedVersion)||!Number.isSafeInteger(expectedAssignmentVersion))throw new QueueError(400,'INVALID_RESCHEDULE');
 if(!actor||typeof authorizeScope!=='function'||typeof actor.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(actor.uid))throw new QueueError(403,'MISSION_ACCESS_DENIED');
 return db.runTransaction(async tx=>{
 const now=clock(),get=async(c,id)=>(await tx.get(db.collection(c).doc(id))).data();
 const m=await get('motukaFieldMissionsV1',missionId);
 if(m?.schema!=='motuka.field-mission.v1'||m.missionId!==missionId||!validKey(m.caseId)||!validKey(m.requestId))throw new QueueError(404,'MISSION_NOT_FOUND');
 if(await authorizeScope({actor,mission:m,tx})!==true||(await get('motukaFieldMissionAccessV1',actor.uid))?.assign!==true)throw new QueueError(403,'MISSION_ASSIGN_DENIED');
 if(m.status!=='agent_accepted'||m.version!==expectedVersion||m.assignmentVersion!==expectedAssignmentVersion)throw new QueueError(409,'MISSION_CHANGED');
 const v=await get('waCommerceVisitsV1',m.caseId),p=await get('waVisitRescheduleOperationsV1',proposalId),q=await get('waVisitRescheduleProposalsV1',proposalId);
 if(v?.status!=='confirmed'||v.missionId!==missionId||v.requestId!==m.requestId||v.revision!==m.visitRevision||!Number.isSafeInteger(v.slot?.startsAtMs)||v.slot.startsAtMs<=now)throw new QueueError(409,'MISSION_VISIT_INVALID');
 if(p?.schema!=='motuka.whatsapp.visit-reschedule-operations.v1'||q?.schema!=='motuka.whatsapp.visit-reschedule-proposal.v1'||[p,q].some(x=>x.fixtureOnly!==true||x.proposalId!==proposalId||x.missionId!==missionId||x.caseId!==m.caseId||x.requestId!==m.requestId||x.revision!==m.visitRevision)||p.state!=='pending_review'||q.state!=='awaiting_operations'||!Number.isSafeInteger(p.expiresAtMs)||p.expiresAtMs<=now||!validKey(p.buyerDecisionKey)||p.buyerDecisionKey!==q.buyerDecisionKey||!validKey(p.sellerVenueConfirmationKey)||p.sellerVenueConfirmationKey!==q.sellerVenueConfirmationKey)throw new QueueError(409,'RESCHEDULE_CHANGED');
 const audit=db.collection('motukaFieldRescheduleAuditV1').doc(proposalId);
 if((await tx.get(audit)).exists)throw new QueueError(409,'RESCHEDULE_CHANGED');
 tx.update(db.collection('waVisitRescheduleOperationsV1').doc(proposalId),{state:'refused',decidedAtMs:now});
 tx.update(db.collection('waVisitRescheduleProposalsV1').doc(proposalId),{state:'operations_refused',operationsDecidedAtMs:now});
 tx.create(audit,{schema:'motuka.field-reschedule-audit.v1',fixtureOnly:true,proposalId,missionId,revision:m.visitRevision,actorUid:actor.uid,decision:'refused',occurredAtMs:now});
 return {proposalId,missionId,state:'refused',appointmentUnchanged:true};
 });
 };
}
