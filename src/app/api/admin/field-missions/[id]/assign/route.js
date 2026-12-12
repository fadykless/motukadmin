import {assertQueueEnvironment,QueueError} from '@/lib/server/whatsapp-queue-policy.mjs';
import {createFieldMissionAccess} from '@/lib/server/field-mission-access.mjs';
import {createFieldMissionAssignment} from '@/lib/server/field-mission-assignment.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request,context){
 try{
 assertQueueEnvironment();
 if(process.env.FIELD_MISSION_ASSIGNMENT_ENABLED!=='true')throw new QueueError(503,'MISSION_API_DISABLED');
 const {adminDb,requireStaff}=await import('@/lib/server/admin.js');
 const db=adminDb();
 if(db.projectId!=='demo-motuka-c2')throw new QueueError(503,'MISSION_API_DISABLED');
 const access=createFieldMissionAccess({db,requireStaff});
 const actor=await access.authenticate(request);
 if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new QueueError(400,'INVALID_ASSIGNMENT');
 const raw=await request.text();
 if(raw.length>2048)throw new QueueError(400,'INVALID_ASSIGNMENT');
 let body;try{body=JSON.parse(raw);}catch{throw new QueueError(400,'INVALID_ASSIGNMENT');}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='agentKey,expectedAssignmentVersion,expectedVersion')throw new QueueError(400,'INVALID_ASSIGNMENT');
 const {id}=await context.params;
 const assign=createFieldMissionAssignment({db,authorizeScope:access.authorizeScope});
 return json(await assign({actor,missionId:id,agentKey:body.agentKey,expectedVersion:body.expectedVersion,expectedAssignmentVersion:body.expectedAssignmentVersion}));
 }catch(error){
 const status=error instanceof QueueError&&[400,401,403,404,409,503].includes(error.status)?error.status:500;
 return json({error:status===500?'INTERNAL_ERROR':[403,404].includes(status)?'MISSION_NOT_ACCESSIBLE':error.message},status===403?404:status);
 }
}
