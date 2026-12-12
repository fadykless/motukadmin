import {assertQueueEnvironment,QueueError} from '@/lib/server/whatsapp-queue-policy.mjs';
import {createFieldMissionAgentResponse} from '@/lib/server/field-mission-agent-response.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request,context){
 try{
 assertQueueEnvironment();
 if(process.env.FIELD_MISSION_AGENT_RESPONSE_ENABLED!=='true')throw new QueueError(503,'MISSION_API_DISABLED');
 const {adminDb,adminAuth}=await import('@/lib/server/admin.js');
 const db=adminDb();
 if(db.projectId!=='demo-motuka-c2')throw new QueueError(503,'MISSION_API_DISABLED');
 const authenticate=async req=>{
 const header=req.headers.get('authorization')||'';
 if(!header.startsWith('Bearer '))throw new QueueError(401,'UNAUTHENTICATED');
 let decoded,account;
 try{decoded=await adminAuth().verifyIdToken(header.slice(7),true);account=await adminAuth().getUser(decoded.uid);}catch{throw new QueueError(401,'UNAUTHENTICATED');}
 if(account.disabled)throw new QueueError(403,'AGENT_ACCESS_DENIED');
 return {uid:decoded.uid};
 };
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new QueueError(400,'INVALID_AGENT_RESPONSE');
 const raw=await request.text();
 if(raw.length>2048)throw new QueueError(400,'INVALID_AGENT_RESPONSE');
 let body;try{body=JSON.parse(raw);}catch{throw new QueueError(400,'INVALID_AGENT_RESPONSE');}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='decision,expectedAssignmentVersion,expectedVersion')throw new QueueError(400,'INVALID_AGENT_RESPONSE');
 const {id}=await context.params;
 const respond=createFieldMissionAgentResponse({db,authenticate});
 return json(await respond({request,missionId:id,decision:body.decision,expectedVersion:body.expectedVersion,expectedAssignmentVersion:body.expectedAssignmentVersion}));
 }catch(error){
 const status=error instanceof QueueError&&[400,401,403,404,409,503].includes(error.status)?error.status:500;
 return json({error:status===500?'INTERNAL_ERROR':[403,404].includes(status)?'MISSION_NOT_ACCESSIBLE':error.message},status===403?404:status);
 }
}
