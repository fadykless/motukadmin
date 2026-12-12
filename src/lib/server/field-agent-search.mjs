import {assertQueueEnvironment,QueueError,validKey} from './whatsapp-queue-policy.mjs';
import {FIELD_AGENTS,eligibleFieldAgent,fieldAgentDto} from './field-agent-policy.mjs';
export function createFieldAgentSearch({db,reader,env=process.env,clock=Date.now}){
 return async function search({actor,missionId,after=null,limit=20}){
 assertQueueEnvironment(env);
 if(!actor||!reader)throw new QueueError(403,'MISSION_ACCESS_DENIED');
 if(!validKey(missionId)||(after!==null&&!validKey(after))||!Number.isInteger(limit)||limit<1||limit>50)throw new QueueError(400,'INVALID_AGENT_QUERY');
 const mission=await reader.read({actor,missionId});
 if(!['awaiting_assignment','refused'].includes(mission.status)||!mission.appointment)throw new QueueError(409,'MISSION_NOT_ASSIGNABLE');
 const current=(await db.collection('motukaFieldMissionsV1').doc(missionId).get()).data();
 if(!current||current.version!==mission.version||current.assignmentVersion!==mission.assignmentVersion||current.status!==mission.status)throw new QueueError(409,'MISSION_CHANGED');
 const excluded=mission.status==='refused'?current.assignedAgentKey:null;
 if(mission.status==='refused'&&!validKey(excluded))throw new QueueError(409,'MISSION_CHANGED');
 const {city,startsAtMs}=mission.appointment;
 const now=clock();
 if(startsAtMs<=now)throw new QueueError(409,'MISSION_EXPIRED');
 let query=db.collection(FIELD_AGENTS).where('cities','array-contains',city).orderBy('__name__');
 if(after!==null)query=query.startAfter(after);
 const snapshot=await query.limit(limit+1).get();
 const page=snapshot.docs.slice(0,limit),items=[];
 for(const doc of page){
 const agent=doc.data();
 if(doc.id===excluded||!validKey(doc.id)||typeof agent.uid!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(agent.uid))continue;
 const user=(await db.collection('users').doc(agent.uid).get()).data();
 if(!eligibleFieldAgent({agent,agentKey:doc.id,user,city,startsAtMs,now}))continue;
 try{items.push(fieldAgentDto(agent));}catch(error){if(!(error instanceof QueueError))throw error;}
 }
 // Recheck scope and revision before returning candidates. No reservation is implied.
 const latest=await reader.read({actor,missionId});
 if(latest.version!==mission.version||latest.assignmentVersion!==mission.assignmentVersion||latest.status!==mission.status||latest.appointment?.startsAtMs!==startsAtMs||latest.appointment?.city!==city)throw new QueueError(409,'MISSION_CHANGED');
 return {items,nextScanCursor:snapshot.docs.length>limit?page[page.length-1].id:null,missionVersion:mission.version,assignmentVersion:mission.assignmentVersion,availability:'declared_only'};
 };
}
